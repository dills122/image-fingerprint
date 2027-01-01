import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as planes from '../src/core/algorithms/crop-local/fingerprint';
import * as preview from '../src/experimental/crop-local';
import { decodeImage } from '../src/node';
import { readEvidence, readHoldouts } from '../benchmarks/crop-local/evidence.mjs';
import {
  recordPair, runStudy, studyPairs, verificationVariants,
} from '../benchmarks/crop-local/verification-study.mjs';

describe('Crop-Local verification study', () => {
  it('replays the style 5 card regression seeds against candidate 2 and the probes', async () => {
    const report = await runStudy(
      { style: '5', domain: 'card-layout', smoke: true }, { ...preview, ...planes, decodeImage },
    );
    expect(report).toMatchObject({
      stablePromotion: 'blocked', mode: 'smoke', policy: 'crop-local-v1-candidate-2',
      cells: {
        asymmetric: { total: 2, baseline: { match: 1 }, both: { match: 2, gained: 1 } },
        'asymmetric-resized': { total: 2 },
        regressions: { total: 2, baseline: { match: 0 } },
        'challenge-original-resized': { total: 1, both: { match: 0 } },
      },
    });
  }, 90_000);

  it('isolates each sketch without changing the feature set, grid sizes or baseline', async () => {
    const data = new Uint8Array(32 * 32 * 4);
    // A two-pixel black stripe at the sampling center, with transparent black elsewhere.
    for (let i = 0; i < 32 * 32; i += 1) {
      if ([15, 16].includes(i % 32)) data[i * 4 + 3] = 255;
    }
    const pixels = { width: 32, height: 32, data, format: 'rgba8' };
    const baseline = {
      local: { features: [{}], verification: { width: 1, height: 1, luminance: '00' } },
      colorVerification: { width: 2, height: 1, blueDifference: '0000', redDifference: '0000' },
    };
    const before = structuredClone(baseline);
    const variants = await verificationVariants(pixels, baseline, planes);
    expect(baseline).toEqual(before);
    expect(variants.baseline).toBe(baseline);
    expect(variants.color.local).toBe(baseline.local);
    expect(variants.luminance.colorVerification).toBe(baseline.colorVerification);
    expect(variants.both.local).toBe(variants.luminance.local);
    expect(variants.both.colorVerification).toBe(variants.color.colorVerification);
    expect(variants.both.local.features).toBe(baseline.local.features);
    expect(variants.both.local.verification).toMatchObject({ width: 1, height: 1 });
    expect(Number.parseInt(variants.both.local.verification.luminance, 16)).toBeGreaterThan(200);
    expect(variants.both.colorVerification).toEqual({
      width: 2, height: 1, blueDifference: '8080', redDifference: '8080',
    });
  });

  it('keeps historical, resized, sampled and known-error pairs separate and source-first', () => {
    const archive = readHoldouts()[5];
    const cards = archive.sourceProvenance.filter((entry: { domain: string }) => entry.domain === 'card-layout');
    const regressions = new Set<string>();
    for (const report of [archive, readEvidence('candidate2-development-cached')]) {
      for (const pair of report.falsePositiveEvidence) {
        if (pair.left.startsWith('card-layout-')) regressions.add(`${pair.left}/${pair.right}`);
      }
    }
    const counts: Record<string, number> = {};
    const replayed = new Set<string>();
    for (const [name, pair] of studyPairs(cards, regressions)) {
      counts[name] = (counts[name] ?? 0) + 1;
      if (name === 'regressions') replayed.add(`${pair.left}/${pair.right}`);
      if (pair.positive) expect(pair.right).toBe(pair.left.replace(':original', `:${name}`));
      if (name.startsWith('challenge-')) {
        expect(pair.left).toMatch(/:original$/);
        expect(pair.right.split(':')[1]).toBe(name.slice('challenge-'.length));
        expect(pair.positive).toBe(false);
      }
    }
    expect(replayed).toEqual(regressions);
    expect(counts).toEqual({
      center: 200, asymmetric: 200, severe: 200, 'asymmetric-resized': 200,
      negatives: 1913, regressions: 1007,
      'challenge-original': 521, 'challenge-original-resized': 521,
      'challenge-center': 521, 'challenge-asymmetric': 521,
      'challenge-asymmetric-resized': 521, 'challenge-severe': 521,
    });
  });

  it('requires at least one archived document and checks its bytes before decoding', async () => {
    const documents = await mkdtemp(join(tmpdir(), 'crop-local-study-'));
    const options = { style: '6', domain: 'document', documents };
    try {
      await expect(runStudy(options, {})).rejects.toThrow('No archived sources');
      await writeFile(join(documents, 'document-commons-89314907'), 'different pixels');
      await expect(runStudy(options, {})).rejects.toThrow('Checksum mismatch');
    } finally {
      await rm(documents, { recursive: true });
    }
  }, 20_000);

  it('separates the last attempted reason from the status and counts paired gains and losses', () => {
    const miss = {
      status: 'insufficient-evidence',
      primary: { reasons: ['local-evidence-did-not-match'], local: { reasons: ['sparse'] } },
      fallback: { reasons: ['item-color-disagrees'] },
    };
    const hit = { status: 'match', primary: { local: { geometricInliers: 7 } } };
    const pair = { positive: true, left: 'a:original' };
    const cell = {};
    recordPair(cell, pair, { baseline: miss, both: hit });
    recordPair(cell, { ...pair, left: 'b:original' }, { baseline: hit, both: miss });
    expect(cell).toMatchObject({
      total: 2,
      primaryMiss: { sparse: 1 }, lastMiss: { 'item-color-disagrees': 1 },
      missedSources: { 'item-color-disagrees': ['a:original'] },
      baseline: { match: 1, 'insufficient-evidence': 1 },
      both: { match: 1, gained: 1, lost: 1, 'insufficient-evidence': 1 },
    });
    const negatives = {};
    recordPair(negatives, { positive: false, left: 'a:original', right: 'b:asymmetric' },
      { baseline: miss, color: hit });
    expect(negatives).toMatchObject({ color: {
      gained: 1, falsePositives: [{ pair: 'a:original/b:asymmetric', path: 'primary', inliers: 7 }],
    } });
    expect(negatives).not.toHaveProperty('lastMiss');
  });
});
