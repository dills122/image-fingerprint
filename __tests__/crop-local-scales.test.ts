import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as planes from '../src/core/algorithms/crop-local/fingerprint';
import * as preview from '../src/experimental/crop-local';
import { decodeImage } from '../src/node';
import { scaleViews, scoreScales } from '../benchmarks/crop-local/document-scales.mjs';
import { checkPanels } from '../benchmarks/crop-local/candidate3.mjs';
import { readHoldouts, sha256 } from '../benchmarks/crop-local/evidence.mjs';
import { loadSource } from '../benchmarks/crop-local/replay.mjs';
import { recordScores, scaleReport } from '../benchmarks/crop-local/scale-study.mjs';
import { interiorSupport, verifyAlignment } from '../benchmarks/crop-local/weak-alignment.mjs';

const grid = (size: number, pixel: (x: number, y: number) => number) => ({
  width: size, height: size, sourceWidth: size, sourceHeight: size, stride: 1,
  data: Uint8Array.from({ length: size * size }, (_, i) => pixel(i % size, Math.floor(i / size))),
});
const pattern = (x: number, y: number) => 100 + (x * 5 + y * 9) % 40;
const identity = { scale: 1, translationX: 0, translationY: 0 };
const aligned = {
  status: 'match', reasons: ['accepted'], local: { transform: identity, geometricInliers: 2 },
};
const policy = { primary: {}, fallback: {} };

// Repeat the same high-contrast border around different simulated lines of
// print. A shared baseline makes the second panel harder than shifted lines.
const framedPage = (seed: number, fixedRows: boolean) => {
  const width = 480;
  const height = 640;
  const data = new Uint8Array(width * height * 4).fill(255);
  const box = (x: number, y: number, w: number, h: number, gray: number) => {
    for (let j = y; j < y + h; j += 1) {
      for (let i = x; i < x + w; i += 1) {
        const index = 4 * (j * width + i);
        data.fill(gray, index, index + 3);
      }
    }
  };
  let state = 73;
  const random = (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(limit * state / 4294967296);
  };
  for (let i = 0; i < 200; i += 1) {
    box((i % 2 ? width - 50 : 24) + random(17), 25 + random(height - 60),
      4 + random(6), 4 + random(6), random(48));
  }
  state = seed + 1;
  for (let row = 0; row < 24; row += 1) {
    const y = 80 + 20 * row + (fixedRows ? 0 : random(11));
    for (let x = 82; x < 393; x += 4 + random(5)) {
      box(x, y + random(4), 1 + random(4), 3 + random(7), 100 + random(60));
    }
  }
  return { format: 'rgba8', width, height, data };
};

describe('Crop-Local document scales and independent alignment support', () => {
  it('aligns grid centers across a translated crop at a different scale', () => {
    const source = { ...grid(64, pattern), sourceWidth: 128, sourceHeight: 128 };
    const crop = grid(40, (x, y) => 25 + pattern(x + 8, y + 6));
    const result = interiorSupport(source, crop, { scale: 2, translationX: 16, translationY: 12 });
    expect(result).toEqual({ status: 'match', correlations: [1, 1, 1, 1] });
  });

  it('requires interior evidence beyond shared borders and abstains without texture or overlap', () => {
    const frame = (x: number, y: number) => x < 5 || x > 34 || y < 5 || y > 34;
    const source = grid(40, (x, y) => frame(x, y) ? 0 : pattern(x, y));
    const other = grid(40, (x, y) => frame(x, y) ? 0 : 240 - pattern(x, y));
    const blank = grid(40, (x, y) => frame(x, y) ? 0 : 128);
    expect(interiorSupport(source, other, identity).status).toBe('no-match');
    expect(interiorSupport(source, blank, identity).status).toBe('insufficient-evidence');
    expect(interiorSupport(source, source, { ...identity, translationX: 100 }).status)
      .toBe('insufficient-evidence');
    const oneZone = grid(40, (x, y) => x < 17 && y < 17 ? pattern(x, y) : 128);
    expect(interiorSupport(oneZone, oneZone, identity).status).toBe('insufficient-evidence');
  });

  it('keeps the two-inlier and all-match controls distinct, including abstentions', () => {
    const view = { filtered: {}, grid: grid(40, () => 127) };
    const result = verifyAlignment(view, view, policy, () => aligned);
    expect(result).toMatchObject({ status: 'match', support: { status: 'insufficient-evidence' } });
    const cell = {};
    recordScores(cell, { base: result, fine: { ...result, inliers: 5 } });
    expect(cell).toMatchObject({
      base: { match: 1, weakOnly: 0, all: 0, weakInsufficient: 1, allInsufficient: 1 },
      fine: { match: 1, weakOnly: 1, all: 0, weakInsufficient: 0, allInsufficient: 1 },
    });
  });

  it.each([false, true])('rejects pages with a common frame, fixed rows = %s', async fixed => {
    const { fingerprintProfile, candidatePolicy } = readHoldouts()[6];
    const views = [];
    for (let seed = 0; seed < 6; seed += 1) {
      const { base } = await scaleViews(framedPage(seed, fixed), fingerprintProfile, { ...preview, ...planes });
      views.push(base);
    }
    for (const [i, source] of views.entries()) {
      for (const [j, crop] of views.entries()) {
        if (j < i) continue;
        const result = verifyAlignment(source, crop, candidatePolicy, preview.compareCropLocalSourceToCrop);
        expect(result.status).toBe('match');
        expect(result.inliers).toBeGreaterThan(2);
        expect(result.support.status).toBe(i === j ? 'match' : 'no-match');
      }
    }
  }, 30_000);

  it('retries only geometry failures and never lets a second scale overturn a veto', () => {
    const view = (name: string, value: number) => ({ filtered: name, grid: grid(40, () => value) });
    const source = {
      base: view('base', 0), fine: view('fine', 127),
      splitBase: view('splitBase', 0), splitFine: view('splitFine', 127),
    };
    const crop = { ...source, base: view('crop', 127), splitBase: view('crop', 127) };
    for (const [status, reason, retry] of [
      ['no-match', 'too-few-candidate-matches', true],
      ['no-match', 'no-consistent-crop-transform', true],
      ['no-match', 'aligned-content-disagrees', false],
      ['insufficient-evidence', 'insufficient-distinctive-overlap', false],
      ['match', 'accepted', false],
    ] as const) {
      const calls: string[] = [];
      const results = scoreScales(source, crop, policy, (left: string) => {
        calls.push(left);
        if (status === 'match' || left === 'fine' || left === 'splitFine') return aligned;
        return { status, reasons: [reason] };
      });
      expect(calls.includes('splitFine')).toBe(retry);
      for (const result of [results.split, results.retry]) {
        expect(Boolean(result.retried)).toBe(retry);
        if (status === 'match') expect(result.lastReason).toBe('localized-contradiction');
        else expect(result.status).toBe(retry ? 'match' : status);
      }
    }
  });

  it('keeps both native coordinate systems and the same 128-feature budget', async () => {
    const archive = readHoldouts()[5];
    const entry = archive.sourceProvenance.find((e: { domain: string }) => e.domain === 'card-layout');
    const pixels = await decodeImage(await loadSource(entry));
    const profile = archive.fingerprintProfile;
    const runtime = { ...preview, ...planes };
    const { base, fine, splitBase, splitFine } = await scaleViews(pixels, profile, runtime);
    expect(base.filtered.local.sourceWidth).not.toBe(fine.filtered.local.sourceWidth);
    for (const [split, cap] of [[splitBase, 768], [splitFine, 1536]]) {
      const expected = preview.fingerprintCropLocalItem(pixels, {
        ...profile, maximumDimension: cap, maximumFeatures: 64,
      });
      expect(split.filtered.local.features).toEqual(expected.local.features);
      expect(split.grid.sourceWidth).toBe(expected.local.sourceWidth);
    }
    const small = await scaleViews({
      format: 'rgba8', width: 80, height: 80, data: new Uint8Array(80 * 80 * 4),
    }, profile, runtime);
    expect(small.splitBase).toBe(small.splitFine);
    expect(small.fine).toBe(small.base);
  }, 30_000);

  it('ties saved decisions to the control and replays the manuscript error at both scales', async () => {
    const load = async (name: string) =>
      gunzipSync(await readFile(`benchmarks/crop-local/${name}.json.gz`));
    const controls = await load('candidate3-evaluation-node24');
    const reports = JSON.parse((await load('scale-study-node22')).toString());
    const archives = readHoldouts();
    for (const style of ['5', '6']) {
      const report = reports[style];
      const prior = JSON.parse(controls.toString())[style];
      expect(report.controlSha256).toBe(sha256(controls));
      expect(report.sourceIds).toEqual(prior.sourceIds);
      expect(report.stablePromotion).toBe('blocked');
      const entries = archives[style].sourceProvenance.filter(({ id }: { id: string }) => prior.positives[id]);
      checkPanels(entries, report.negatives.panels);
      expect(report.byDomain.document.base.match).toBe(prior.byDomain.document.match);
      expect(report.documentGenerationMs.split.count).toBe(report.resizeOnly.document.total * 5);
    }
    const ids = ['document-commons-7981592', 'document-commons-7981872'];
    const entries = archives[5].sourceProvenance.filter(({ id }: { id: string }) => ids.includes(id));
    const event = reports[5].negatives.events.find(({ left }: { left: string }) => left === ids[0] + ':original');
    const replay = () => scaleReport('5', archives[5], entries, reports[5].positives, {}, () => event.scores);
    expect(replay().negatives.panels['document::document']).toMatchObject({
      total: 1, rescored: 1, base: { match: 1, weakOnly: 0, all: 0 }, fine: { match: 1, weakOnly: 1, all: 0 },
    });
    reports[5].positives[ids[0]].center.base.status = 'invalid';
    expect(replay).toThrow('Candidate 3 drift');
  });
});
