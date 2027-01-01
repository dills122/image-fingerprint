import { checkDetail, existingGrid } from './fine-detail.mjs';
import { compareWithPolicy, reason } from './pairwise-diagnostics.mjs';
import { replayVariants } from './replay.mjs';
import { verificationVariants } from './verification-study.mjs';

// The existing-grid arm of the fine-detail study. Use the accepted alignment
// exactly once, including when a fallback promoted the primary decision.
export const scoreCandidate = (source, crop, policy, compare) => {
  const result = compareWithPolicy(compare, source.filtered, crop.filtered, policy);
  return candidateDecision(source, crop, result);
};

export const candidateDecision = (source, crop, result) => {
  const last = result.fallback ?? result.primary;
  if (result.status !== 'match') return { status: result.status, lastReason: reason(last) };
  const { worst, veto } = checkDetail(source.grid, crop.grid, last.local.transform);
  return {
    status: veto ? 'no-match' : 'match', lastReason: veto ? 'localized-contradiction' : reason(last),
    path: result.fallback ? 'fallback' : 'primary', inliers: last.local.geometricInliers, worst,
  };
};

// Retain only the views used by negative pairs. Source pixels and the original
// candidate 2 sketches are no longer needed after the four positive comparisons.
export const prepareSource = async (entry, bytes, profile, policy, runtime) => {
  const views = {};
  const positives = {};
  let original;
  for (const [name, pixels] of await replayVariants(await runtime.decodeImage(bytes))) {
    const baseline = runtime.fingerprintCropLocalItem(pixels, profile);
    const { both: filtered } = await verificationVariants(pixels, baseline, runtime);
    const view = { filtered, grid: existingGrid(filtered) };
    if (name === 'original') {
      original = baseline;
      views.original = view;
      continue;
    }
    const compare = runtime.compareCropLocalSourceToCrop;
    positives[name] = {
      baseline: compareWithPolicy(compare, original, baseline, policy).status,
      ...scoreCandidate(views.original, view, policy, compare),
    };
    if (name === 'asymmetric' && entry.sourceType === 'deterministic-generated') views.asymmetric = view;
  }
  return { views, positives };
};

const pairKey = ({ left, right }) => `${left}/${right}`;

// The archive retained every candidate 2 false positive. Restrict that control
// to the exact pairs we actually replay, including the two asymmetric views.
export const negativeContext = (previous, review, manifestSha256) => {
  const baseline = new Set(previous.falsePositiveEvidence.map(pairKey));
  if (previous.manifestSha256 !== manifestSha256
    || previous.candidatePolicy.candidateProfile !== 'crop-local-v1-candidate-2'
    || baseline.size !== previous.quality.aggregate.falsePositive) {
    throw new Error('Expected complete candidate 2 evidence for this manifest');
  }
  return {
    baseline,
    pending: new Set(review.possibleCopies.map(([a, b]) => `${a}:original/${b}:original`)),
  };
};

const counts = () => ({
  total: 0, baseline: 0, filtered: 0, match: 0, 'no-match': 0, 'insufficient-evidence': 0,
  gained: 0, lost: 0, vetoed: 0,
});

const count = (cell, result) => {
  const positive = result.status === 'match';
  const veto = result.lastReason === 'localized-contradiction';
  const baseline = result.baseline === 'match';
  cell.total += 1;
  cell[result.status] += 1;
  if (baseline) cell.baseline += 1;
  if (positive || veto) cell.filtered += 1;
  if (veto) cell.vetoed += 1;
  if (positive && !baseline) cell.gained += 1;
  if (!positive && baseline) cell.lost += 1;
};

export const negativeBatch = () => ({ panels: {}, events: [] });

export const recordNegative = (batch, context, pair, result) => {
  const key = pairKey(pair);
  const baseline = context.baseline.has(key) ? 'match' : 'unmatched';
  const pending = context.pending.has(key);
  count(batch.panels[pair.domainPair] ??= counts(), { ...result, baseline });
  if (baseline === 'match' || pending || result.status === 'match' || result.lastReason === 'localized-contradiction') {
    batch.events.push({ ...pair, baseline, pending, ...result });
  }
};

export const combineNegatives = batches => {
  const { panels, events } = negativeBatch();
  for (const batch of batches) {
    for (const [name, values] of Object.entries(batch.panels)) {
      const panel = panels[name] ??= counts();
      for (const key of Object.keys(panel)) panel[key] += values[key];
    }
    events.push(...batch.events);
  }
  events.sort((a, b) => pairKey(a).localeCompare(pairKey(b), 'en'));
  return { panels, events };
};

const summarize = (group, key, result) => count(group[key] ??= counts(), result);

export const summarizePositives = (sources, positives) => {
  const byDomain = {};
  const byTransform = {};
  const byDomainTransform = {};
  const resizeOnly = {};
  for (const { id, domain } of sources) {
    for (const [name, result] of Object.entries(positives[id])) {
      if (name === 'asymmetric-resized') {
        summarize(resizeOnly, domain, result);
        continue;
      }
      summarize(byDomain, domain, result);
      summarize(byTransform, name, result);
      summarize(byDomainTransform, `${domain}::${name}`, result);
    }
  }
  return { byDomain, byTransform, byDomainTransform, resizeOnly };
};

// Every pair of sources contributes an original-original negative. The two
// template domains each add two asymmetric comparisons per source pair.
export const checkPanels = (sources, panels) => {
  const sizes = new Map();
  for (const { domain } of sources) sizes.set(domain, (sizes.get(domain) ?? 0) + 1);
  const expected = {};
  for (const [a, n] of sizes) {
    for (const [b, m] of sizes) {
      if (a > b) continue;
      const variants = ['screenshot', 'card-layout'].includes(a) ? 3 : 1;
      const total = a === b ? n * (n - 1) / 2 * variants : n * m;
      if (total) expected[`${a}::${b}`] = total;
    }
  }
  for (const key of new Set([...Object.keys(expected), ...Object.keys(panels)])) {
    if (panels[key]?.total !== expected[key]) throw new Error(`Incomplete negative panel: ${key}`);
  }
};
