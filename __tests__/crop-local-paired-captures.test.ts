import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  inspectCapture, pairVersion, pngPrefix, upperContrast, validatePair,
} from '../benchmarks/crop-local/capture-pair.mjs';
import { decodePair, pairSummary, simulateSleeve } from '../benchmarks/crop-local/paired-captures.mjs';
import { readCameraManifest } from '../benchmarks/crop-local/real-camera.mjs';
import { manifestSha256 } from '../benchmarks/crop-local/solring-dataset.mjs';

const png = async (background: string, width = 32) => {
  const data = await sharp({ create: { width, height: 64, channels: 3, background } }).png().toBuffer();
  return pngPrefix + data.toString('base64');
};
const archive = async (name: string) => JSON.parse(gunzipSync(
  await readFile('benchmarks/crop-local/' + name + '-node22.json.gz'),
).toString());

describe('Paired camera captures', () => {
  it('preserves the operator labels, including missed outlines, and rejects reused pixels', async () => {
    const pair = {
      version: pairVersion, sameCopy: true, printing: 'blb/64/de', sleeve: 'clear',
      withGlare: await png('black'), withoutGlare: await png('white'),
    };
    const seen = new Set<string>();
    const loaded = await decodePair(pair, seen);
    expect(loaded).toMatchObject({ printing: 'blb/64/de', sleeve: 'clear', correspondence: 'operator-confirmed' });
    expect(loaded.frames[0].data[0]).toBe(0);
    expect(loaded.frames[1].data[0]).toBe(255);
    expect(inspectCapture(loaded.frames[0])).toEqual({
      detection: { status: 'insufficient-evidence', reason: 'no-complete-boundary' },
    });
    await expect(decodePair(pair, seen)).rejects.toThrow('Duplicate');
    for (const changes of [
      { sameCopy: false }, { sleeve: 'unknown' }, { printing: 'blb' }, { version: 'other' },
      { withGlare: pair.withoutGlare }, { withoutGlare: null },
    ]) expect(() => validatePair({ ...pair, ...changes })).toThrow();
    await expect(decodePair({ ...pair, withGlare: await png('white', 4097) })).rejects.toThrow('4096');
  });

  it('holds the transparent film and geometry fixed while varying a hotspot', () => {
    const width = 640, height = 840;
    const data = new Uint8Array(width * height * 4).fill(255);
    for (let y = 80; y < 760; y++) {
      for (let x = 76; x < 564; x++) {
        const i = 4 * (y * width + x);
        data.fill(32, i, i + 3);
      }
    }
    const original = { data, width, height };
    const q = [{ x: 76, y: 80 }, { x: 564, y: 80 }, { x: 564, y: 760 }, { x: 76, y: 760 }];
    const withSpot = simulateSleeve(original, q, true);
    const without = simulateSleeve(original, q, false);
    expect(inspectCapture(withSpot).glare.regions).toHaveLength(1);
    expect(inspectCapture(without).glare.regions).toHaveLength(0);
    const i = 4 * (680 * width + 320);
    expect(without.data[i]).toBeGreaterThan(32);
    expect(withSpot.data[i]).toBe(without.data[i]);
    expect(data[i]).toBe(32);
    expect(upperContrast(inspectCapture(original).pixels)).toBe(0);
  });

  it('counts paired recoveries and regressions separately from missing evidence and wrong matches', () => {
    const shot = (outcome: string) => {
      const scores = { outcome, alternatives: 2, wrongMatches: outcome === 'ambiguous' ? 1 : 0 };
      return { detection: { corners: [] }, scores: { original: scores, normalized: scores } };
    };
    const hit = shot('uniqueCorrect'), miss = shot('noMatch');
    const result = pairSummary([
      { first: hit, second: hit }, { first: hit, second: miss }, { first: shot('ambiguous'), second: hit },
      { first: miss, second: miss }, { first: { detection: {} }, second: hit },
    ]);
    expect(result.normalized).toMatchObject({
      both: 1, recovered: 1, lost: 1, neither: 1, unavailable: 1, wrongMatches: 1, alternatives: 18,
    });
  });

  it('keeps the real printing comparison separate from the synthetic clear-sleeve controls', async () => {
    const run = await archive('paired-photos');
    const manifest = await readCameraManifest();
    expect(run.manifestSha256).toBe(manifest.manifestSha256);
    expect(run.conditions).toEqual(['with-glare', 'without-glare']);
    const [observed, ...simulated] = run.pairs;
    expect(observed).toMatchObject({ source: 'mtgscan', correspondence: 'same-printing', sleeve: 'colored' });
    for (const [i, file] of observed.files.entries()) {
      const photo = manifest.photos.find((p: { file: string }) => p.file === file);
      expect(photo).toMatchObject({ id: observed.id, glare: i === 0 });
    }
    expect(run.summary['mtgscan/colored']).toEqual(pairSummary([observed]));
    expect(simulated).toHaveLength(7);
    for (const pair of simulated) {
      expect(pair).toMatchObject({ source: 'simulation', sleeve: 'clear', correspondence: 'same-frame' });
      expect(pair.files).toHaveLength(1);
    }
    expect(pairSummary(simulated)).toEqual(run.summary['simulation/clear']);
    expect(run.summary['simulation/clear']).toMatchObject({
      first: { detected: 6, warnings: 6 }, second: { detected: 6, warnings: 0 },
      normalized: { recovered: 3, unavailable: 1, wrongMatches: 0 },
    });
  });

  it('pairs views from each Sol Ring video without assigning sleeve or glare labels', async () => {
    const run = await archive('paired-contrast');
    const prior = await archive('solring-lighting');
    expect(run.manifestSha256).toBe(manifestSha256);
    expect(run.referencesSha256).toBe(prior.referencesSha256);
    expect(run.conditions).toEqual(['low-contrast', 'high-contrast']);
    expect(run.pairs).toHaveLength(21);
    expect(new Set(run.pairs.map((p: { id: string }) => p.id)).size).toBe(21);
    for (const pair of run.pairs) {
      expect(pair).toMatchObject({ source: 'solring-contrast', sleeve: 'unknown', correspondence: 'same-video' });
      expect(pair.selectionContrast[0]).toBeLessThan(pair.selectionContrast[1]);
      expect(new Set(pair.files).size).toBe(2);
      for (const [i, file] of pair.files.entries()) {
        expect(file.startsWith('data/frames/' + pair.id + '_')).toBe(true);
        const frame = prior.frames.find((f: { file: string }) => f.file === file);
        const view = i === 0 ? pair.first : pair.second;
        expect(view.detection.corners).toEqual(frame.corners);
        if (frame.corners) {
          const row = prior.queries.normalized.find((q: { frame: string }) => q.frame === frame.id);
          expect(view.scores.normalized.target).toEqual(row.scores.find((s: { id: string }) => s.id === pair.id));
        } else expect(view.scores).toBeUndefined();
      }
    }
    expect(pairSummary(run.pairs)).toEqual(run.summary['solring-contrast/unknown']);
    expect(run.summary['solring-contrast/unknown'].normalized).toMatchObject({
      recovered: 1, neither: 18, unavailable: 2, wrongMatches: 0, knownName: { paired: 19, first: 17, second: 18 },
    });
  });
});
