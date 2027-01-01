import { existingGrid } from './fine-detail.mjs';
import { replayVariants } from './replay.mjs';
import { verificationVariants } from './verification-study.mjs';
import { verifyAlignment } from './weak-alignment.mjs';

// Development only. Each view keeps the coordinate system of its own pyramid.
// Never combine feature coordinates or serialize these as preview fingerprints.
export const fineDimension = 1536;

const generate = async (pixels, profile, runtime) => {
  const start = performance.now();
  const original = runtime.fingerprintCropLocalItem(pixels, profile);
  const { both: filtered } = await verificationVariants(pixels, original, runtime);
  const grid = existingGrid(filtered);
  return { filtered, grid, milliseconds: performance.now() - start };
};

// The extractor selects in response order and then sorts spatially. Restore
// its tie breaks for the quota, preserving spatial order for matching.
export const reserve = (view, quota) => {
  const { filtered, grid } = view;
  const local = filtered.local;
  const ranked = [...local.features].sort((a, b) =>
    b.response - a.response || a.pyramidLevel - b.pyramidLevel || a.y - b.y || a.x - b.x);
  const keep = new Set(ranked.slice(0, quota));
  const features = local.features.filter(feature => keep.has(feature));
  return { grid, filtered: { ...filtered, local: { ...local, maximumFeatures: quota, features } } };
};

export const scaleViews = async (pixels, profile, runtime, includeFine = true) => {
  const base = await generate(pixels, profile, runtime);
  if (!includeFine || Math.max(pixels.width, pixels.height) <= profile.maximumDimension) {
    // No second extraction or duplicate descriptors for small originals or crops.
    return { base, fine: base, splitBase: base, splitFine: base, splitMs: base.milliseconds };
  }
  const fine = await generate(pixels, { ...profile, maximumDimension: fineDimension }, runtime);
  const start = performance.now();
  const quota = Math.floor(profile.maximumFeatures / 2);
  const splitBase = reserve(base, quota);
  const splitFine = reserve(fine, profile.maximumFeatures - quota);
  const splitMs = base.milliseconds + fine.milliseconds + (performance.now() - start);
  return { base, fine, splitBase, splitFine, splitMs };
};

export const prepareScales = async (entry, bytes, profile, runtime) => {
  const image = await runtime.decodeImage(bytes);
  const document = entry.domain === 'document';
  const views = {};
  for (const [name, variant] of await replayVariants(image)) {
    // All originals participate in the document cross-domain panels.
    views[name] = await scaleViews(variant, profile, runtime, document || name === 'original');
  }
  return views;
};

// Only a geometry failure can trigger an additional attempt. A detail veto,
// weak support, or an abstention can never be promoted by changing the scale.
const missingGeometry = decision => decision.status === 'no-match'
  && ['too-few-candidate-matches', 'no-consistent-crop-transform'].includes(decision.lastReason);

export const scoreScales = (source, crop, policy, compare) => {
  const score = name => verifyAlignment(source[name], crop[name], policy, compare);
  const base = score('base');
  if (source.base === source.fine && crop.base === crop.fine) {
    return { base, fine: base, split: base, retry: base };
  }
  const fine = score('fine');
  const first = score('splitBase');
  return {
    base, fine,
    split: missingGeometry(first) ? { ...score('splitFine'), retried: true } : first,
    retry: missingGeometry(base) ? { ...fine, retried: true } : base,
  };
};
