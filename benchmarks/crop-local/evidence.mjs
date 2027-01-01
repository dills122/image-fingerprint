import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { reviewSources } from './source-review.mjs';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const directory = new URL('./evidence/', import.meta.url);
const checksums = JSON.parse(readFileSync(new URL('sha256.json', directory), 'utf8'));

export const readEvidence = name => {
  const file = `production-${name}-node22-2026-08-11.json.gz`;
  if (!Object.hasOwn(checksums, file)) throw new Error(`Unknown study: ${name}`);
  const bytes = gunzipSync(readFileSync(new URL(file, directory)));
  if (sha256(bytes) !== checksums[file]) throw new Error(`Checksum mismatch: ${file}`);
  return JSON.parse(bytes);
};

export const readHoldouts = () => ({
  5: readEvidence('holdout'),
  6: readEvidence('holdout-v2'),
});

// These checks describe the original studies only. Replays cannot authorize promotion.
export const historicalGates = report => {
  const { aggregate, byDomain, byTransform, byDomainPair } = report.quality;
  const { generationMilliseconds, packedGenerationMilliseconds, comparisonMilliseconds, packedBytes } = report.resources;
  const checks = {
    aggregateRecall: aggregate.recall >= 0.60,
    everyDomainRecall: ['photograph', 'portrait', 'document', 'screenshot', 'card-layout']
      .every(domain => byDomain[domain].recall >= 0.30),
    everyTransformRecall: byTransform.center.recall >= 0.55
      && byTransform.asymmetric.recall >= 0.60 && byTransform.severe.recall >= 0.25,
    precision: aggregate.precision >= 0.99,
    falsePositiveRate: aggregate.falsePositiveRate <= 0.0001,
    screenshotTemplateFalsePositiveRate: byDomainPair['screenshot::screenshot'].falsePositiveRate <= 0.0001,
    cardTemplateFalsePositiveRate: byDomainPair['card-layout::card-layout'].falsePositiveRate <= 0.0001,
  };
  const resources = {
    generationP50: generationMilliseconds.p50 <= 150,
    generationP95: generationMilliseconds.p95 <= 400,
    packedGenerationP50: packedGenerationMilliseconds.p50 <= 150,
    packedGenerationP95: packedGenerationMilliseconds.p95 <= 400,
    comparisonP50: comparisonMilliseconds.p50 <= 5,
    comparisonP95: comparisonMilliseconds.p95 <= 15,
    packedBytesP50: packedBytes.p50 <= 30 * 1024,
    packedBytesP95: packedBytes.p95 <= 36 * 1024,
  };
  return {
    quality: { ...checks, pass: Object.values(checks).every(Boolean) },
    resources: { ...resources, pass: Object.values(resources).every(Boolean) },
  };
};

const summarize = report => {
  const { aggregate, byDomain } = report.quality;
  const { repeatedFamilies, possibleCopies } = reviewSources(report.sourceProvenance);
  const titles = new Map(report.sourceProvenance.map(image => [image.id, image.title]));
  const title = key => titles.get(key.split(':')[0]);
  return {
    candidate: report.candidateIdentifier,
    manifestSha256: report.manifestSha256,
    decision: report.decision.stablePromotion,
    recall: aggregate.recall,
    precision: aggregate.precision,
    falsePositives: aggregate.falsePositive,
    misses: Object.fromEntries(Object.entries(byDomain).map(([domain, counts]) => [
      domain, {
        total: counts.falseNegative,
        saved: report.representativeFalseNegatives.filter(pair => pair.domain === domain).length,
      },
    ])),
    largestFamilies: repeatedFamilies.slice(0, 5),
    possibleCopies,
    commonsMatchesToReview: report.falsePositiveEvidence
      .filter(pair => pair.left.includes('-commons-') && pair.right.includes('-commons-'))
      .map(({ left, right }) => [title(left), title(right)]),
    gates: historicalGates(report),
  };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const archive = Object.keys(checksums).map(file => {
    const name = file.slice('production-'.length, -'-node22-2026-08-11.json.gz'.length);
    const report = readEvidence(name);
    return report.sourceProvenance ? summarize(report) : report.study;
  });
  console.log(JSON.stringify(archive, null, 2));
}
