import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { lightingPolicy, normalizeCardLighting } from '../benchmarks/crop-local/card-lighting.mjs';
import { sha256 } from '../benchmarks/crop-local/evidence.mjs';
import { readReprints, summarizeQueries } from '../benchmarks/crop-local/mtg-reprints.mjs';
import { checkMarkedPairs, detectReprintMark, markPolicy, preferMarkedPrinting } from '../benchmarks/crop-local/reprint-mark.mjs';

const card = () => {
  const width = 488, height = 680;
  const data = new Uint8Array(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { data, width, height, format: 'rgba8' };
};

const archive = async (name: string) => gunzipSync(await readFile('benchmarks/crop-local/' + name + '.json.gz'));

const paint = (pixels: ReturnType<typeof card>, x: number, y: number, v: number) => {
  const i = (y * pixels.width + x) * 4;
  pixels.data.fill(v, i, i + 3);
};

describe('Camera lighting', () => {
  it('brightens dim paper and reduces a color cast without modifying the source or crushing black', () => {
    const image = card();
    for (let y = 0; y < 400; y += 1) {
      for (let x = 0; x < image.width; x += 1) {
        image.data.set([170, 160, 150], (y * image.width + x) * 4);
      }
    }
    const pristine = image.data.slice();
    const { pixels, correction } = normalizeCardLighting(image);
    expect(correction.applied).toBe(true);
    expect(pixels.data.slice(0, 4)).toEqual(new Uint8Array([248, 248, 248, 255]));
    expect(pixels.data.slice(-4)).toEqual(new Uint8Array([0, 0, 0, 255]));
    expect(image.data.every((v, i) => v === pristine[i])).toBe(true);
    expect(normalizeCardLighting(image).correction).toEqual(correction);
  });

  it('limits channel gains and shadow correction, and skips flat, bright or transparent captures', () => {
    const image = card();
    expect(normalizeCardLighting(image).pixels).toBe(image);
    for (let i = 0; i < image.data.length; i += 4) {
      image.data.set(i < image.data.length / 2 ? [60, 60, 60] : [220, 150, 70], i);
    }
    const { correction } = normalizeCardLighting(image);
    expect(correction.gamma).toBe(lightingPolicy.maximumGamma);
    expect(Math.max(...correction.balance)).toBe(lightingPolicy.maximumBalance);
    expect(Math.min(...correction.balance)).toBe(1 / lightingPolicy.maximumBalance);
    image.data[3] = 0;
    expect(normalizeCardLighting(image).pixels).toBe(image);
    image.data.fill(255, 0, image.data.length / 2);
    expect(normalizeCardLighting(image).correction.reason).toBe('already-bright');
  });
});

const withCollector = () => {
  const image = card();
  for (let y = 637; y < 656; y += 1) {
    for (let x = 34; x < 80; x += 4) paint(image, x, y, 145);
  }
  return image;
};

describe('Lower-left reprint marks', () => {
  it('recognizes a displaced tapered stamp next to visible type', () => {
    for (const [cx, cy] of [[16, 640], [22, 650]]) {
      const image = withCollector();
      for (let y = -8; y <= 8; y += 1) {
        for (let x = -6; x <= 6; x += 1) {
          const stem = Math.abs(x) <= 1;
          const base = Math.abs(x) + Math.abs(y + 1) <= 6;
          if (stem || base || (y < 0 && y > -5 && x % 3 === 0)) paint(image, cx + x, cy + y, 175);
        }
      }
      expect(detectReprintMark(image).status).toBe('present');
    }
  });

  it('distinguishes blank space from missing text, glare, stripes and unsupported geometry', () => {
    const image = withCollector();
    expect(detectReprintMark(image).status).toBe('absent');
    expect(detectReprintMark(card()).status).toBe('unknown');
    expect(detectReprintMark({ ...image, width: 320 }).status).toBe('unknown');
    image.data[(642 * image.width + 20) * 4 + 3] = 0;
    expect(detectReprintMark(image).status).toBe('unknown');
    image.data[(642 * image.width + 20) * 4 + 3] = 255;
    for (const spacing of [3, 1]) {
      for (let y = 628; y < 665; y += 1) {
        for (let x = 9; x < 26; x += spacing) paint(image, x, y, 225);
      }
      expect(detectReprintMark(image).status).toBe('unknown');
    }
  });

  it('only reorders a documented sibling pair, preserving abstentions and unrelated candidates', () => {
    const original = { set: 'abc', collector: '023', name: 'Example', illustration_id: 'art', frame: '2015' };
    const list = { ...original, set: 'plst', collector: 'ABC-023' };
    const present = { status: 'present' };
    expect(preferMarkedPrinting(original, list, present)).toBe(list);
    expect(preferMarkedPrinting(list, original, { status: 'absent' })).toBe(original);
    expect(preferMarkedPrinting(original, list, { status: 'unknown' })).toBe(original);
    expect(preferMarkedPrinting(undefined, list, present)).toBeUndefined();
    expect(preferMarkedPrinting(original, undefined, present)).toBe(original);
    for (const change of [{ collector: 'ABC-23' }, { illustration_id: 'other' }, { frame: '2003' },
      { set: 'def' }, { name: 'Other' }]) {
      expect(preferMarkedPrinting(original, { ...list, ...change }, present)).toBe(original);
    }
  });

  it('can veto a checked pair without promoting the sibling, and abstains on a hidden mark', () => {
    const original = { id: '1', set: 'abc', collector: '2', name: 'Example', illustration_id: 'a', frame: '2015' };
    const copy = { ...original, id: '2', set: 'plst', collector: 'ABC-2' };
    const cards = [original, copy, { ...original, id: '3', set: 'xyz' }];
    const scores = cards.map(c => ({
      id: c.id, checked: 'match', detail: { status: c === original ? 'no-match' : 'match' },
    }));
    const rows = ['absent', 'present', 'unknown'].map(status => ({ ranks: { mark: { status } }, scores }));
    const results = checkMarkedPairs(rows, cards);
    expect(results.map(row => row.scores.map(s => s.marked))).toEqual([
      ['no-match', 'no-match', 'match'],
      ['no-match', 'match', 'match'],
      ['no-match', 'insufficient-evidence', 'match'],
    ]);
    expect(scores[1].detail.status).toBe('match');
  });
});

describe('Recorded lighting and mark studies', () => {
  it('checks the scan pairs and every extra negative against their manifests', async () => {
    const manifest = await archive('mark-pairs');
    const { cards } = JSON.parse(manifest.toString());
    const extra = await readReprints();
    const report = JSON.parse((await archive('mark-study-node22')).toString());
    expect(report.pairsSha256).toBe(sha256(manifest));
    expect(report.reprintsSha256).toBe(extra.manifestSha256);
    expect(report.markPolicy).toEqual(markPolicy);
    expect(cards).toHaveLength(48);
    for (let i = 0; i < cards.length; i += 2) {
      expect(preferMarkedPrinting(cards[i + 1], cards[i], { status: 'present' })).toBe(cards[i]);
    }
    const scans = [...cards, ...extra.cards.filter((c: { frame: string; border_color: string; set: string }) =>
      c.frame === '2015' && c.border_color === 'black' && c.set !== 'plst')];
    expect(new Set(scans.map(c => c.id)).size).toBe(261);
    expect(report.rows).toHaveLength(scans.length);
    for (const [i, c] of scans.entries()) {
      const row = report.rows[i];
      expect(row.id).toBe(c.id);
      expect(row.marked).toBe(c.set === 'plst');
      for (const mode of ['original', 'dimmed']) {
        expect(row[mode].status).toBe(row.marked ? 'present' : 'absent');
      }
    }
  });

  it('replays the same camera controls, preserving all negatives and the original ranks', async () => {
    const { cards } = JSON.parse(await readFile('benchmarks/crop-local/solring-references.json', 'utf8'));
    const old = JSON.parse((await archive('solring-camera-node22')).toString());
    const ranks = JSON.parse((await archive('solring-ranking-node22')).toString());
    const report = JSON.parse((await archive('solring-lighting-node22')).toString());
    expect(report.manifestSha256).toBe(old.manifestSha256);
    expect(report.referencesSha256).toBe(old.referencesSha256);
    expect(report.markPolicy).toEqual(markPolicy);
    expect(report.lightingPolicy).toEqual(lightingPolicy);
    expect(report.candidatePolicy).toEqual(old.candidatePolicy);
    expect(report.printingPolicy).toEqual(old.printingPolicy);
    expect(report.frames).toMatchObject(old.frames);
    for (const frame of report.frames) {
      if (frame.corners) expect(typeof frame.correction.applied).toBe('boolean');
      else expect(frame.correction).toBeUndefined();
    }
    for (const mode of ['corrected', 'normalized']) {
      const rows = report.queries[mode];
      const summary = report.summary[mode];
      expect(rows).toHaveLength(old.queries.corrected.length);
      expect(summarizeQueries(rows, 'checked')).toEqual(summary.interior);
      expect(summarizeQueries(rows, 'printing')).toEqual(summary.printing);
      expect(summarizeQueries(checkMarkedPairs(rows, cards), 'marked')).toEqual(summary.marked);
      let first = 0, withMark = 0, topThree = 0;
      for (const [i, { id, frame, scores, ranks: rank }] of rows.entries()) {
        const baseline = old.queries.corrected[i];
        expect([id, frame]).toEqual([baseline.id, baseline.frame]);
        if (mode === 'corrected') {
          expect(scores).toEqual(baseline.scores);
          expect(rank.first).toBe(ranks.queries.corrected[i].first);
          expect(rank.topThree).toEqual(ranks.queries.corrected[i].topThree);
        } else {
          const pair = (s: { id: string; kind: string }) => [s.id, s.kind];
          expect(scores.map(pair)).toEqual(baseline.scores.map(pair));
        }
        if (rank.first === id) first += 1;
        if (rank.withMark === id) withMark += 1;
        if (rank.topThree.includes(id)) topThree += 1;
        if (rank.withMark !== rank.first) expect(rank.withMark).toBe(rank.topThree[1]);
      }
      expect(summary.ranks).toMatchObject({ first, withMark, topThree });
    }
  });
});
