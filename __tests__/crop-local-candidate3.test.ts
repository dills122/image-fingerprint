import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { iterateCropLocalPairs } from '../benchmarks/crop-local/calibration-corpus.mjs';
import {
  checkPanels, combineNegatives, negativeBatch, negativeContext, recordNegative,
  scoreCandidate, summarizePositives,
} from '../benchmarks/crop-local/candidate3.mjs';
import { selectEvaluationSources } from '../benchmarks/crop-local/evaluate-candidate3.mjs';
import { readHoldouts } from '../benchmarks/crop-local/evidence.mjs';

const match = {
  status: 'match', reasons: ['accepted'],
  local: { transform: { scale: 1, translationX: 0, translationY: 0 }, geometricInliers: 5 },
};
const miss = { status: 'insufficient-evidence', reasons: ['inconclusive'] };
const grid = (value: number) => ({
  width: 40, height: 40, sourceWidth: 40, sourceHeight: 40, stride: 1,
  data: new Uint8Array(1600).fill(value),
});

describe('Candidate 3 expanded development evaluation', () => {
  it('checks the accepted transform once, preserves abstentions and never retries a veto', () => {
    const left = { filtered: 'source', grid: grid(0) };
    const right = { filtered: 'crop', grid: grid(128) };
    const calls: string[] = [];
    const compare = (source: string, crop: string, decision: typeof match | typeof miss) => {
      calls.push(`${source}/${crop}`);
      return decision;
    };
    expect(scoreCandidate(left, right, { primary: match, fallback: match }, compare)).toMatchObject({
      status: 'no-match', lastReason: 'localized-contradiction', path: 'primary', worst: 1,
    });
    expect(calls).toEqual(['source/crop']);
    expect(scoreCandidate(left, right, { primary: miss, fallback: miss }, compare))
      .toEqual({ status: 'insufficient-evidence', lastReason: 'inconclusive' });
    expect(scoreCandidate(left, left, { primary: miss, fallback: match }, compare))
      .toMatchObject({ status: 'match', path: 'fallback', worst: 0 });
  });

  it('preserves archived ordering, skips missing files and refuses an empty real-image set', async () => {
    const sources = await mkdtemp(join(tmpdir(), 'candidate3-'));
    const archive = { sourceProvenance: [
      { id: 'photo-b', sourceType: 'wikimedia-commons' },
      { id: 'missing', sourceType: 'wikimedia-commons' },
      { id: 'photo-a', sourceType: 'wikimedia-commons' },
      { id: 'card', sourceType: 'deterministic-generated' },
    ] };
    try {
      await expect(selectEvaluationSources(archive, { sources })).rejects.toThrow('No archived Commons');
      for (const name of ['photo-a', 'extra', 'photo-b']) await writeFile(join(sources, name), '');
      expect(await selectEvaluationSources(archive, { sources })).toEqual([
        archive.sourceProvenance[0], archive.sourceProvenance[2], archive.sourceProvenance[3],
      ]);
    } finally {
      await rm(sources, { recursive: true });
    }
  });

  it('checks all 15 panels and produces the same events across partitions', () => {
    const entries = ['photograph', 'portrait', 'document', 'card-layout', 'screenshot']
      .flatMap(domain => [1, 2].map(i => ({ id: domain + i, domain })));
    const previous = {
      candidatePolicy: { candidateProfile: 'crop-local-v1-candidate-2' },
      manifestSha256: 'archive',
      quality: { aggregate: { falsePositive: 2 } },
      falsePositiveEvidence: [
        { left: 'card-layout1:original', right: 'card-layout2:asymmetric' },
        { left: 'absent:original', right: 'missing:original' },
      ],
    };
    const review = { possibleCopies: [['portrait1', 'portrait2']] };
    const context = negativeContext(previous, review, 'archive');
    expect(() => negativeContext(previous, review, 'different')).toThrow('complete candidate 2');
    expect(() => negativeContext({ ...previous, falsePositiveEvidence: [] }, review, 'archive'))
      .toThrow('complete candidate 2');
    const single = negativeBatch();
    const batches = [negativeBatch(), negativeBatch(), negativeBatch()];
    let total = 0;
    for (const pair of iterateCropLocalPairs(entries)) {
      if (pair.positive) continue;
      const result = pair.domainPair === 'photograph::portrait' ? match : miss;
      recordNegative(single, context, pair, result);
      recordNegative(batches[total++ % batches.length], context, pair, result);
    }
    expect(total).toBe(49);
    const report = combineNegatives(batches);
    expect(report).toEqual(combineNegatives([single]));
    expect(Object.keys(report.panels)).toHaveLength(15);
    expect(report.panels['card-layout::card-layout']).toMatchObject({ total: 3, baseline: 1, lost: 1 });
    expect(report.panels['photograph::portrait']).toMatchObject({ total: 4, match: 4, gained: 4 });
    expect(report.events).toHaveLength(6);
    expect(report.events).toContainEqual(expect.objectContaining({ pending: true, status: 'insufficient-evidence' }));
    checkPanels(entries, report.panels);
    delete report.panels['document::portrait'];
    expect(() => checkPanels(entries, report.panels)).toThrow('Incomplete negative panel');
  });

  it('counts both kinds of misses and keeps resized crops outside the original totals', () => {
    const summary = summarizePositives([{ id: 'a', domain: 'document' }], { a: {
      center: { ...miss, baseline: 'match' },
      asymmetric: { ...match, baseline: 'no-match' },
      severe: { baseline: 'no-match', status: 'no-match', lastReason: 'localized-contradiction' },
      'asymmetric-resized': { ...match, baseline: 'match' },
    } });
    expect(summary.byDomain.document).toEqual({
      total: 3, baseline: 1, filtered: 2, match: 1, 'no-match': 1, 'insufficient-evidence': 1,
      gained: 1, lost: 1, vetoed: 1,
    });
    expect(summary.resizeOnly.document).toMatchObject({ total: 1, match: 1 });
    expect(summary.byTransform).not.toHaveProperty('asymmetric-resized');
  });

  it('reconciles the saved results with the exact archive subsets and complete template panels', async () => {
    const bytes = await readFile('benchmarks/crop-local/candidate3-evaluation-node24.json.gz');
    const reports = JSON.parse(gunzipSync(bytes).toString());
    const archives = readHoldouts();
    for (const style of ['5', '6']) {
      const report = reports[style];
      const archive = archives[style];
      const selected = new Set(report.sourceIds);
      const entries = archive.sourceProvenance.filter(({ id }: { id: string }) => selected.has(id));
      expect(report.archiveManifestSha256).toBe(archive.manifestSha256);
      expect(entries.map(({ id }: { id: string }) => id)).toEqual(report.sourceIds);
      expect(Object.keys(report.positives)).toEqual(report.sourceIds);
      expect(report).toMatchObject({
        stablePromotion: 'blocked', ...summarizePositives(entries, report.positives),
      });
      const generated = await selectEvaluationSources(archive, { synthetic: true });
      expect(generated).toHaveLength(400);
      expect(generated.every(({ id }: { id: string }) => selected.has(id))).toBe(true);
      expect(Object.keys(report.negatives.panels)).toHaveLength(15);
      checkPanels(entries, report.negatives.panels);
    }
  });
});
