import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { fullCardCapture, transformMtgCardHoldout } from '../benchmarks/crop-local/mtg-card-holdout-corpus.mjs';
import { summarizeQueries } from '../benchmarks/crop-local/mtg-reprints.mjs';
import { printingPolicy, verifyPrintingDetail } from '../benchmarks/crop-local/printing-detail.mjs';
import { verifyAlignedPair } from '../benchmarks/crop-local/weak-alignment.mjs';

const identity = { scale: 1, translationX: 0, translationY: 0 };
const card = (symbol = 1, collector = 2, year = 3) => {
  const data = new Uint8Array(488 * 680).fill(128);
  // Three independent stroke patterns on an otherwise identical card.
  const draw = (left: number, top: number, width: number, height: number, seed: number) => {
    if (!seed) return;
    let state = seed;
    for (let y = top; y < top + height; y += 2) {
      for (let x = left; x < left + width; x += 2) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        for (const row of [y, y + 1]) data.fill((state >>> 31) * 220 + 15, row * 488 + x, row * 488 + x + 2);
      }
    }
  };
  draw(420, 392, 26, 20, symbol);
  draw(34, 638, 46, 20, collector);
  draw(315, 640, 38, 16, year);
  return { width: 488, height: 680, data };
};

describe('Printing-specific verification', () => {
  const source = card();

  it('rejects a changed set symbol, collector number or year even with two matching regions', () => {
    for (const query of [card(11), card(1, 12), card(1, 2, 13)]) {
      expect(verifyPrintingDetail(source, query, identity, '2015').status).toBe('no-match');
    }
  });

  it('requires identifying detail even when the copyright agrees', () => {
    for (const query of [card(0, 0), card(0, 0, 0)]) {
      expect(verifyPrintingDetail(source, query, identity, '2015').status).toBe('insufficient-evidence');
    }
    expect(verifyPrintingDetail(source, source, identity, 'unknown').status).toBe('insufficient-evidence');
  });

  it('uses the source-from-query transform and tolerates a small alignment error and gain change', () => {
    const width = 440;
    const height = 460;
    const data = Uint8Array.from({ length: width * height }, (_, i) =>
      Math.round(0.8 * source.data[(Math.floor(i / width) + 86) * 488 + i % width + 26] + 10));
    const aligned = verifyPrintingDetail(source, { width, height, data },
      { scale: 1, translationX: 28, translationY: 85 }, '2015');
    expect(aligned.status).toBe('match');
    expect(aligned.symbol).toBeCloseTo(1);
    expect(aligned.collector).toBeNull();
    expect(verifyPrintingDetail(source, { width, height, data }, identity, '2015').status)
      .toBe('insufficient-evidence');
  });

  it('handles fractional scale and abstains when the only symbol is clipped', () => {
    const wave = (width: number, height: number, scale: number, left: number, top: number) => ({
      width, height,
      data: Uint8Array.from({ length: width * height }, (_, i) => {
        const x = left + (i % width + 0.5) * scale;
        const y = top + (Math.floor(i / width) + 0.5) * scale;
        return 128 + 95 * Math.sin(x / 3 + y / 6);
      }),
    });
    const ref = wave(488, 680, 1, 0, 0);
    const transform = { scale: 1.25, translationX: 30, translationY: 35 };
    const visible = wave(350, 420, 1.25, 30, 35);
    const clipped = wave(310, 420, 1.25, 30, 35);
    expect(verifyPrintingDetail(ref, visible, transform, '2003').status).toBe('match');
    expect(verifyPrintingDetail(ref, clipped, transform, '2003').status).toBe('insufficient-evidence');
  });

  it('withholds the transform if interior verification abstains', () => {
    const view = { filtered: {}, grid: { ...card(0, 0, 0), sourceWidth: 488, sourceHeight: 680 } };
    const result = verifyAlignedPair(view, view, {}, () => ({
      status: 'match', reasons: ['accepted'], local: { transform: identity, geometricInliers: 5 },
    }));
    expect(result.decision.support.status).toBe('insufficient-evidence');
    expect(result.transform).toBeNull();
  });

  it('never promotes an earlier veto or accepts an unverified printing', () => {
    const scores = [
      { kind: 'truePrint', checked: 'match' },
      { kind: 'sameArt', checked: 'no-match', detail: { status: 'match' } },
      { kind: 'otherArt', checked: 'insufficient-evidence', detail: { status: 'match' } },
    ];
    const result = summarizeQueries([{ scores }], 'printing');
    expect(result.outcomes.noMatch).toBe(1);
    expect(result.pairs.truePrint['insufficient-evidence']).toBe(1);
    expect(result.pairs.sameArt['no-match']).toBe(1);
    expect(result.pairs.otherArt['insufficient-evidence']).toBe(1);
  });

  it('keeps the same capture degradation on a larger field of view', () => {
    const pixels = { width: 488, height: 680, format: 'rgba8', data: new Uint8Array(488 * 680 * 4).fill(128) };
    const clipped = transformMtgCardHoldout(pixels, 'normalized-capture', 'fixture');
    const intact = fullCardCapture(pixels, 'fixture');
    expect(intact.width).toBeGreaterThan(clipped.width);
    expect(intact.height).toBeGreaterThan(clipped.height);
    expect(intact.data.slice(0, 4)).toEqual(clipped.data.slice(0, 4));
    expect(intact.data[0]).not.toBe(128);
  });

  it('replays every archived pair and checks detail only after an interior match', async () => {
    const read = async (name: string) => JSON.parse(gunzipSync(
      await readFile(`benchmarks/crop-local/${name}-node22.json.gz`),
    ).toString());
    const control = await read('mtg-reprints');
    const report = await read('mtg-printing');
    expect(report.manifestSha256).toBe(control.manifestSha256);
    expect(report.printingPolicy).toEqual(printingPolicy);
    expect(new Set(report.developmentOracleIds).size).toBe(20);
    type Row = { id: string; scores: { id: string; checked: string; detail?: object }[] };
    for (const mode of ['original', 'jpeg', 'capture', 'intact']) {
      const queries: Row[] = report.queries[mode];
      expect(summarizeQueries(queries, 'checked')).toEqual(report.summary[mode].interior);
      expect(summarizeQueries(queries, 'printing')).toEqual(report.summary[mode].printing);
      const baseline = queries.map(({ id, scores }) => ({
        id,
        scores: scores.map(({ detail, ...score }) => {
          expect(Boolean(detail)).toBe(score.checked === 'match');
          return score;
        }),
      }));
      if (mode === 'intact') {
        const ids = (rows: Row[]) => rows.map(q => [q.id, q.scores.map(s => s.id)]);
        expect(ids(queries)).toEqual(ids(control.queries.capture));
      } else expect(baseline).toEqual(control.queries[mode]);
    }
  });
});
