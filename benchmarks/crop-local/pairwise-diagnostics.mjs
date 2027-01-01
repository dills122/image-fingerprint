// The historical fallback can promote a match. A miss preserves the primary status.
export const compareWithPolicy = (compare, source, crop, policy) => {
  const primary = compare(source, crop, policy?.primary);
  const fallback = policy?.fallback && primary.status !== 'match'
    ? compare(source, crop, policy.fallback) : null;
  return {
    status: fallback?.status === 'match' ? 'match' : primary.status,
    primary,
    fallback,
  };
};

const counts = () => ({ match: 0, 'no-match': 0, 'insufficient-evidence': 0 });
const total = cell => cell.match + cell['no-match'] + cell['insufficient-evidence'];
const rate = (matches, size) => size ? matches / size : null;

// Same descriptive Wilson bounds as the frozen studies. Pairs share source images.
const wilson95 = (matches, size) => {
  if (!size) return null;
  const z = 1.959963984540054;
  const p = matches / size;
  const denominator = 1 + z ** 2 / size;
  const center = (p + z ** 2 / (2 * size)) / denominator;
  const margin = z * Math.sqrt((p * (1 - p) + z ** 2 / (4 * size)) / size) / denominator;
  return {
    lower: matches === 0 ? 0 : Math.max(0, center - margin),
    upper: matches === size ? 1 : Math.min(1, center + margin),
  };
};

const describe = evidence => ({
  status: evidence.status,
  reason: evidence.reasons[0],
  localReason: evidence.local.reasons[0],
  sourceFeatures: evidence.local.sourceFeatures,
  cropFeatures: evidence.local.cropFeatures,
  tentativeMatches: evidence.local.candidateMatches,
  inliers: evidence.local.geometricInliers,
  coverage: evidence.local.verification.informativeCoverage,
  colorContradiction: evidence.color.contradictionScore,
});

export const reason = evidence => evidence.reasons[0] === 'local-evidence-did-not-match'
  ? evidence.local.reasons[0] : evidence.reasons[0];

export const createDiagnostics = () => {
  const positives = counts();
  const negatives = counts();
  const pendingNegatives = [];
  const byDomain = {};
  const byTransform = {};
  const byDomainPair = {};
  const cells = {};
  const falsePositives = [];
  const insufficientReasons = {};

  const record = (pair, result, pendingReview = false) => {
    const { status, primary, fallback } = result;
    if (status === 'insufficient-evidence') {
      const key = reason(primary);
      insufficientReasons[key] = (insufficientReasons[key] ?? 0) + 1;
    }
    if (!pair.positive) {
      negatives[status] += 1;
      if (pendingReview) pendingNegatives.push({ left: pair.left, right: pair.right, status });
      (byDomainPair[pair.domainPair] ??= counts())[status] += 1;
      if (status === 'match') {
        falsePositives.push({
          left: pair.left, right: pair.right, domainPair: pair.domainPair,
          primary: describe(primary), fallback: fallback && describe(fallback),
        });
      }
      return;
    }
    const transform = pair.right.split(':')[1];
    positives[status] += 1;
    (byDomain[pair.domain] ??= counts())[status] += 1;
    (byTransform[transform] ??= counts())[status] += 1;
    const cell = cells[`${pair.domain}::${transform}`] ??= { outcomes: counts(), failures: {} };
    cell.outcomes[status] += 1;
    if (status === 'match') return;

    // Keep every missed ID and a full example for every distinct rejection path.
    const key = [status, reason(primary), fallback && reason(fallback)].filter(Boolean).join('/');
    const group = cell.failures[key] ??= {
      sourceIds: [],
      example: { primary: describe(primary), fallback: fallback && describe(fallback) },
    };
    group.sourceIds.push(pair.left.split(':')[0]);
  };

  const finish = () => ({
    positives, negatives,
    recall: rate(positives.match, total(positives)),
    recallWilson95: wilson95(positives.match, total(positives)),
    precision: total(negatives) ? rate(positives.match, positives.match + negatives.match) : null,
    falsePositiveRate: rate(negatives.match, total(negatives)),
    falsePositiveRateWilson95: wilson95(negatives.match, total(negatives)),
    pendingNegatives,
    falsePositiveRateExcludingPending: rate(
      negatives.match - pendingNegatives.filter(pair => pair.status === 'match').length,
      total(negatives) - pendingNegatives.length,
    ),
    byDomain, byTransform, byDomainPair, cells, falsePositives, insufficientReasons,
  });
  return { record, finish };
};
