import { candidateDecision } from './candidate3.mjs';
import { compareWithPolicy } from './pairwise-diagnostics.mjs';

export const supportPolicy = Object.freeze({
  signal: 'mixed-luminance-difference',
  weakInliers: 2, margin: 1 / 8, minimumSamples: 16, minimumRms: 4,
  minimumCorrelation: 0.35, minimumQuadrants: 2,
});

const sample = ({ width, data }, x, y) => {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const dx = x - i;
  const dy = y - j;
  const offset = j * width + i;
  return (1 - dy) * ((1 - dx) * data[offset] + dx * data[offset + 1])
    + dy * ((1 - dx) * data[offset + width] + dx * data[offset + width + 1]);
};

// Compare the change in horizontal contrast between two rows. The mixed
// difference cancels patterns that depend on only x or only y, such as
// shared text baselines. Ignore the page frame and use each grid's own scale.
export const interiorSupport = (source, crop, transform) => {
  const { margin, minimumSamples, minimumRms, minimumCorrelation, minimumQuadrants } = supportPolicy;
  const zones = Array.from({ length: 4 }, () => ({ count: 0, dot: 0, left: 0, right: 0 }));
  const stepX = source.sourceWidth / source.width / transform.scale * crop.width / crop.sourceWidth;
  const stepY = source.sourceHeight / source.height / transform.scale * crop.height / crop.sourceHeight;
  const offsetX = transform.translationX / transform.scale * crop.width / crop.sourceWidth;
  const offsetY = transform.translationY / transform.scale * crop.height / crop.sourceHeight;
  const { width, height, data } = source;
  for (let y = 1; y < height - 1; y += 1) {
    const cy = (y + 0.5) * stepY - offsetY - 0.5;
    if (cy - stepY < margin * crop.height || cy + stepY >= (1 - margin) * crop.height - 1) continue;
    for (let x = 1; x < width - 1; x += 1) {
      const cx = (x + 0.5) * stepX - offsetX - 0.5;
      if (cx - stepX < margin * crop.width || cx + stepX >= (1 - margin) * crop.width - 1) continue;
      const zone = zones[Number(cx + 0.5 >= crop.width / 2) + 2 * Number(cy + 0.5 >= crop.height / 2)];
      const i = y * width + x;
      const a = data[i - width - 1] - data[i - width + 1]
        - data[i + width - 1] + data[i + width + 1];
      const b = sample(crop, cx - stepX, cy - stepY) - sample(crop, cx + stepX, cy - stepY)
        - sample(crop, cx - stepX, cy + stepY) + sample(crop, cx + stepX, cy + stepY);
      zone.count += 1;
      zone.dot += a * b;
      zone.left += a * a;
      zone.right += b * b;
    }
  }
  const correlations = zones.map(({ count, dot, left, right }) =>
    count >= minimumSamples && Math.min(left, right) >= count * minimumRms ** 2
      ? dot / Math.sqrt(left * right) : null);
  const measured = correlations.filter(value => value !== null);
  const supported = measured.filter(value => value >= minimumCorrelation).length;
  if (measured.length < minimumQuadrants) return { status: 'insufficient-evidence', correlations };
  return { status: supported >= minimumQuadrants ? 'match' : 'no-match', correlations };
};

// Keep the unguarded decision for paired analysis. A failed verification is
// terminal, including when the fallback supplied the accepted transform.
export const verifyAlignedPair = (source, crop, policy, compare) => {
  const comparison = compareWithPolicy(compare, source.filtered, crop.filtered, policy);
  const decision = candidateDecision(source, crop, comparison);
  if (decision.status !== 'match') return { decision, transform: null };
  const accepted = comparison.fallback ?? comparison.primary;
  const { transform } = accepted.local;
  const support = interiorSupport(source.grid, crop.grid, transform);
  return { decision: { ...decision, support }, transform: support.status === 'match' ? transform : null };
};

export const verifyAlignment = (source, crop, policy, compare) =>
  verifyAlignedPair(source, crop, policy, compare).decision;
