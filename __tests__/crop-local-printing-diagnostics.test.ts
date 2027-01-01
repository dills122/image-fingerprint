import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { checkDetail, detailPolicy } from '../benchmarks/crop-local/fine-detail.mjs';
import { printingPolicy } from '../benchmarks/crop-local/printing-detail.mjs';
import { printingReason, smoothPlane, summarizeDiagnostics } from '../benchmarks/crop-local/printing-diagnostics.mjs';

const archive = async (name: string) => JSON.parse(gunzipSync(
  await readFile('benchmarks/crop-local/' + name + '-node22.json.gz'),
).toString());

describe('Camera printing diagnostics', () => {
  it('traces the direction of local differences without changing the veto', () => {
    const grid = { width: 40, height: 40, sourceWidth: 40, sourceHeight: 40, stride: 1 };
    const pose = { scale: 1, translationX: 0, translationY: 0 };
    const query = { ...grid, data: new Uint8Array(1600).fill(100) };
    const source = { ...grid, data: query.data.slice() };
    source.data.fill(148, 410, 413);
    source.data.fill(52, 413, 415);
    source.data[415] = 53;
    const { zones, ...result } = checkDetail(source, query, pose, true);
    expect(result).toEqual(checkDetail(source, query, pose));
    expect(result).toEqual({ worst: 0.05, veto: true });
    expect(zones[5]).toEqual({ samples: 100, darker: 3, brighter: 2 });
    expect(() => checkDetail(source, { ...query, stride: 4 }, pose, true)).toThrow('grayscale');
  });

  it('distinguishes unavailable identifiers, weak strokes and contradictory print', () => {
    const scores = { status: 'insufficient-evidence', symbol: 0.8, collector: 0.8, year: 0.8 };
    expect(printingReason(scores)).toBe('mean');
    expect(printingReason({ ...scores, year: 0.6 })).toBe('region-and-mean');
    expect(printingReason({ ...scores, year: 0.6, symbol: 1, collector: 1 })).toBe('region');
    expect(printingReason({ ...scores, year: null, collector: null })).toBe('mean');
    expect(printingReason({ ...scores, collector: null, symbol: null })).toBe('missing-identifier');
    expect(printingReason({ ...scores, status: 'no-match', year: 0.2 })).toBe('contradictory-print');
    expect(printingReason({ ...scores, status: 'match', symbol: 1 })).toBe('verified');
  });

  it('filters luminance once without mutating the baseline or smoothing borders', () => {
    const data = new Uint8Array(25);
    data[12] = 90;
    const result = smoothPlane({ width: 5, height: 5, data });
    expect(data[12]).toBe(90);
    expect(result.data[12]).toBe(10);
    expect(result.data[6]).toBe(10);
    expect(result.data[5]).toBe(0);
    expect(result.data.reduce((a: number, b: number) => a + b, 0)).toBe(90);
  });

  it.each([
    ['photos', 'real-camera-sleeves', 15, 7, 60],
    ['solring', 'solring-lighting', 301, 6, 21],
  ] as const)('reconciles every automatic %s baseline and counts wrong pairs separately', async (name, source, n, missed, size) => {
    const report = await archive('printing-diagnostics-' + name);
    const original = await archive(source);
    expect(report).toMatchObject({
      baseline: original.study, gallerySize: size, manifestSha256: original.manifestSha256, detailPolicy, printingPolicy,
    });
    expect(report.missed).toHaveLength(missed);
    expect(report.rows).toHaveLength(n);
    expect(new Set([...report.rows, ...report.missed].map(r => r.file)).size).toBe(original.frames.length);
    expect(summarizeDiagnostics(report.rows)).toEqual(report.summary.all);
    for (const group of Object.keys(report.summary).filter(key => key !== 'all')) {
      const rows = report.rows.filter((r: { group: string }) => r.group === group);
      expect(summarizeDiagnostics(rows)).toEqual(report.summary[group]);
    }
    for (const row of report.rows) {
      const frame = original.frames.find((f: { file: string }) => f.file === row.file);
      const q = original.queries.normalized.find((v: { file: string, frame: string }) =>
        name === 'photos' ? v.file === row.file : v.frame === frame.id);
      expect(q.id).toBe(row.id);
      expect(q.scores).toHaveLength(size);
      const accepted = q.scores.filter((s: { detail?: { status: string } }) => s.detail?.status === 'match');
      expect(row.matches.baseline).toEqual(accepted.map((s: { id: string }) => s.id));
      expect(row.truth.scores.baseline).toEqual(q.scores.find((s: { id: string }) => s.id === row.id).detail);
      for (const [arm, ids] of Object.entries<string[]>(row.afterMark)) {
        expect(row.matches[arm]).toEqual(expect.arrayContaining(ids));
      }
    }
    if (name === 'photos') {
      const clear = report.summary.noLabeledGlare;
      expect(clear.stages).toEqual({ verified: 4, 'localized-contradiction': 5 });
      expect(clear.probes.skipLocalized.correct).toBe(5);
      expect(clear.probes.smoothReference.correct).toBe(1);
      expect(report.summary.all.probes.skipAndSmoothBoth).toMatchObject({ correct: 15, wrong: 0 });
      for (const { truth, group } of report.rows) {
        if (group !== 'noLabeledGlare' || truth.stage === 'verified') continue;
        expect(truth.scores.baseline).toBeUndefined();
        expect(truth.scores.skipAndSmoothBoth.status).toBe('match');
        expect(truth.worstZone.brighter).toBe(0);
        expect(truth.worstZone.darker / truth.worstZone.samples).toBe(truth.worst);
        expect(truth.rawWorst).toBeGreaterThan(detailPolicy.maximumContradiction);
        expect(truth.identityWorst).toBeGreaterThan(detailPolicy.maximumContradiction);
      }
    } else {
      expect(report.summary.higherContrast.stages).toEqual({
        'item-color-disagrees': 3, 'localized-contradiction': 2, mean: 8, 'region-and-mean': 7, verified: 1,
      });
      expect(report.summary.all.probes).toMatchObject({
        baseline: { correct: 17, wrong: 5, ambiguous: 4, wrongOnly: 1 },
        smoothReference: { correct: 117, wrong: 42, ambiguous: 39, wrongOnly: 3, afterMark: { correct: 117, wrong: 0 } },
        smoothQuery: { correct: 0 },
        smoothBoth: { correct: 128, wrong: 46, afterMark: { correct: 128, wrong: 0 } },
        skipAndSmoothBoth: {
          correct: 249, wrong: 56, ambiguous: 52, wrongOnly: 4, afterMark: { correct: 249, wrong: 0 },
        },
      });
      let recovered = 0;
      for (const { truth } of report.rows) {
        if (!truth.scores.baseline) continue;
        expect(truth.transform.scale).toBeLessThanOrEqual(printingPolicy.blurAboveScale);
        if (truth.scores.baseline.status === 'insufficient-evidence'
          && truth.scores.smoothReference.status === 'match') recovered++;
      }
      expect(recovered).toBe(101);
    }
  });
});
