import { describe, expect, it } from 'vitest';
import * as planes from '../src/core/algorithms/crop-local/fingerprint';
import * as preview from '../src/experimental/crop-local';
import { decodeImage } from '../src/node';
import { readHoldouts } from '../benchmarks/crop-local/evidence.mjs';
import { applyDetail, checkDetail, detailGrids } from '../benchmarks/crop-local/fine-detail.mjs';
import { loadSource, resizeCrop } from '../benchmarks/crop-local/replay.mjs';
import {
  downsample, evaluatePair, runStudy, verificationVariants,
} from '../benchmarks/crop-local/verification-study.mjs';

const identity = { translationX: 0, translationY: 0, scale: 1 };
const grid = (width = 40, height = 40, stride = 1) => ({
  width, height, sourceWidth: width, sourceHeight: height, stride,
  data: new Uint8Array(width * height * stride),
});

describe('Crop-Local localized detail veto', () => {
  it('counts strong differences locally and keeps the exact contradiction boundary', () => {
    const source = grid();
    const crop = grid();
    // An interior zone covers 10 x 10 samples. Four contradictions are allowed.
    source.data.fill(48, 410, 414);
    source.data[414] = 47;
    expect(checkDetail(source, crop, identity)).toEqual({ worst: 0.04, veto: false });
    source.data[414] = 48;
    expect(checkDetail(source, crop, identity)).toEqual({ worst: 0.05, veto: true });
    // A one-pixel offset is within the neighborhood envelope.
    crop.data.fill(48, 411, 416);
    expect(checkDetail(source, crop, identity)).toEqual({ worst: 0, veto: false });
  });

  it('inverts the fitted scale and translation in local coordinates and ignores non-overlap', () => {
    const source = { ...grid(40, 32), sourceWidth: 80, sourceHeight: 64 };
    const crop = { ...grid(20, 16), sourceWidth: 80, sourceHeight: 64 };
    source.data.fill(255);
    for (let y = 0; y < crop.height; y += 1) {
      const start = (y + 8) * source.width + 10;
      source.data.fill(0, start, start + crop.width);
    }
    const transform = { scale: 0.5, translationX: 20, translationY: 16 };
    expect(checkDetail(source, crop, transform)).toEqual({ worst: 0, veto: false });
    expect(checkDetail(source, crop, identity).veto).toBe(true);
    expect(checkDetail(source, crop, { ...transform, translationX: 100 })).toEqual({ worst: null, veto: false });
  });

  it('checks any RGB channel, ignores alpha and abstains on small regions', () => {
    const source = grid(40, 40, 4);
    const crop = grid(40, 40, 4);
    for (let i = 3; i < source.data.length; i += 4) source.data[i] = 255;
    expect(checkDetail(source, crop, identity).veto).toBe(false);
    for (let i = 2; i < source.data.length; i += 4) source.data[i] = 48;
    expect(checkDetail(source, crop, identity).veto).toBe(true);
    const tiny = grid(8, 8);
    const match = { status: 'match', primary: { local: { transform: identity } } };
    const cell = {};
    expect(applyDetail({ existing: tiny }, { existing: tiny }, match, {}, cell).existing).toBe(match);
    expect(cell).toMatchObject({ detail: { existing: { unsupported: 1, checked: 1 } } });
  });

  it.each(['no-match', 'insufficient-evidence'])('never retries or promotes %s', status => {
    const result = { status };
    const cell = {};
    expect(applyDetail({ fineGray: null }, {}, result, {}, cell).fineGray).toBe(result);
    expect(cell).toEqual({});
  });

  it('rejects a known template error on both the primary and resized fallback paths', async () => {
    const archives = readHoldouts();
    const card = async (seed: number, resized = false) => {
      const entry = archives[5].sourceProvenance.find((e: { seed: number, domain: string }) =>
        e.domain === 'card-layout' && e.seed === seed);
      const image = await decodeImage(await loadSource(entry));
      const pixels = resized ? await resizeCrop(image) : image;
      const baseline = preview.fingerprintCropLocalItem(pixels, archives[5].fingerprintProfile);
      const { both } = await verificationVariants(pixels, baseline, planes);
      const grids = await detailGrids(pixels, both, downsample, planes);
      expect(grids.fineGray.data.every((byte: number) => byte % 17 === 0)).toBe(true);
      return { baseline, both, grids };
    };
    const left = await card(300022);
    for (const resized of [false, true]) {
      const cell = {};
      const pair = { left: 'a:original', right: resized ? 'b:original-resized' : 'b:original', positive: false };
      evaluatePair(cell, pair, left, await card(300076, resized), archives[6].candidatePolicy,
        preview.compareCropLocalSourceToCrop);
      expect(cell).toMatchObject({
        baseline: { match: 0 }, both: { match: 1, falsePositives: [{ path: resized ? 'fallback' : 'primary' }] },
        existing: { 'no-match': 1 }, fineGray: { 'no-match': 1 }, fineRgb: { 'no-match': 1 },
        detail: { fineGray: { checked: 1, vetoes: [{ left: pair.left, right: pair.right }] } },
      });
    }
  }, 30_000);

  it('replays all three template pairings with separate treatment and size reports', async () => {
    const report = await runStudy(
      { style: '5', domain: 'card-layout', smoke: true, detail: true, allNegatives: true },
      { ...preview, ...planes, decodeImage },
    );
    expect(report).toMatchObject({
      study: 'crop-local-fine-detail', stablePromotion: 'blocked', negativeSelection: 'all',
      cells: {
        asymmetric: { total: 2, both: { match: 2 }, fineGray: { match: 2 } },
        negatives: { total: 3 }, regressions: { total: 2 }, 'challenge-original-resized': { total: 1 },
      },
    });
    const bytes = report.estimatedPackedBytes;
    expect(bytes.existing.count).toBe(12);
    expect(bytes.existing.p95).toBeLessThan(bytes.fineGray.p95);
    expect(bytes.fineGray.p95).toBeLessThan(bytes.fineRgb.p95);
  }, 30_000);
});
