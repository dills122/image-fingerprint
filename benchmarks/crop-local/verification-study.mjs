import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { iterateCropLocalPairs, summarizeCropLocalMeasurements } from './calibration-corpus.mjs';
import { readEvidence, readHoldouts, sha256 } from './evidence.mjs';
import { applyDetail, detailGrids, detailPolicy } from './fine-detail.mjs';
import { compareWithPolicy, reason } from './pairwise-diagnostics.mjs';
import { loadSource, replayVariants, resizeCrop, selectSources, verifySource } from './replay.mjs';
import { reviewSources } from './source-review.mjs';

// Diagnostic only. Preserve descriptors, geometry and grid sizes. Never serialize
// modified sketches as preview fingerprints or mix the two encodings in a pair.
export const downsample = async (pixels, { width, height }) => {
  const data = await sharp(pixels.data, {
    raw: { width: pixels.width, height: pixels.height, channels: 4 },
  }).flatten({ background: '#fff' }).resize(width, height, { fit: 'fill', kernel: 'cubic' })
    .ensureAlpha().raw().toBuffer();
  return { format: 'rgba8', width, height, data };
};

export const verificationVariants = async (pixels, baseline, planes) => {
  const gray = await downsample(pixels, baseline.local.verification);
  const { luminance } = planes.createCropLocalPlanes(gray);
  const verification = { ...baseline.local.verification, luminance: planes.cropLocalBytesToHex(luminance) };
  const local = { ...baseline.local, verification };

  const rgb = await downsample(pixels, baseline.colorVerification);
  const color = planes.resizeCropLocalColorPlanes(rgb, rgb.width, rgb.height);
  const colorVerification = {
    width: rgb.width, height: rgb.height,
    blueDifference: planes.cropLocalBytesToHex(color.blueDifference),
    redDifference: planes.cropLocalBytesToHex(color.redDifference),
  };
  return {
    baseline,
    color: { ...baseline, colorVerification },
    luminance: { ...baseline, local },
    both: { ...baseline, local, colorVerification },
  };
};

const pairId = pair => `${pair.left}/${pair.right}`;
const challengeViews = ['original', 'original-resized', 'center', 'asymmetric', 'asymmetric-resized', 'severe'];

// Default to a 1/32 sample of generated negatives by pair ID, independent of past decisions.
// A sampled regression is counted once in each panel. Never pool the two panels.
export function* studyPairs(sources, regressions, allNegatives = false) {
  const challenged = new Set();
  for (const pair of iterateCropLocalPairs(sources)) {
    if (pair.positive) {
      yield [pair.right.split(':')[1], pair];
      if (pair.right.endsWith(':asymmetric')) {
        yield ['asymmetric-resized', { ...pair, right: `${pair.right}-resized` }];
      }
      continue;
    }
    const key = pairId(pair);
    if (allNegatives || pair.domainPair === 'document::document'
      || Number.parseInt(sha256(key).slice(0, 2), 16) < 8) {
      yield ['negatives', pair];
    }
    if (!regressions.has(key)) continue;
    yield ['regressions', pair];
    // Challenge each previously confused card identity pair once per view.
    // An equal-size guard could hide errors on the archived pairs.
    if (pair.domainPair !== 'card-layout::card-layout') continue;
    const left = pair.left.split(':')[0];
    const right = pair.right.split(':')[0];
    const identities = `${left}/${right}`;
    if (challenged.has(identities)) continue;
    challenged.add(identities);
    for (const variant of challengeViews) {
      yield [`challenge-${variant}`, { ...pair, left: `${left}:original`, right: `${right}:${variant}` }];
    }
  }
}

const tally = (values, key) => {
  values[key] = (values[key] ?? 0) + 1;
};

export const recordPair = (cell, pair, results) => {
  const baseline = results.baseline;
  const matched = baseline.status === 'match';
  cell.total = (cell.total ?? 0) + 1;
  if (pair.positive && !matched) {
    tally(cell.primaryMiss ??= {}, reason(baseline.primary));
    const last = reason(baseline.fallback ?? baseline.primary);
    tally(cell.lastMiss ??= {}, last);
    ((cell.missedSources ??= {})[last] ??= []).push(pair.left);
  }
  for (const [name, result] of Object.entries(results)) {
    const counts = cell[name] ??= { match: 0, 'no-match': 0, 'insufficient-evidence': 0, gained: 0, lost: 0 };
    counts[result.status] += 1;
    if (result.status === 'match') {
      if (!matched) counts.gained += 1;
      if (!pair.positive) {
        const accepted = result.fallback ?? result.primary;
        (counts.falsePositives ??= []).push({
          pair: pairId(pair), path: result.fallback ? 'fallback' : 'primary',
          inliers: accepted.local.geometricInliers,
        });
      }
    } else if (matched) counts.lost += 1;
  }
};

export const evaluatePair = (cell, pair, left, right, policy, compare, challenge = false) => {
  const results = {};
  const keys = left.grids || challenge ? ['baseline', 'both'] : Object.keys(left);
  for (const key of keys) {
    results[key] = compareWithPolicy(compare, left[key], right[key], policy);
  }
  if (left.grids) Object.assign(results, applyDetail(left.grids, right.grids, results.both, pair, cell));
  recordPair(cell, pair, results);
};

export const runStudy = async ({ style, domain, documents, smoke, detail, allNegatives }, runtime) => {
  const archives = readHoldouts();
  const archive = archives[style];
  const policy = archives[6].candidatePolicy;
  const sources = documents
    ? archive.sourceProvenance.filter(entry => entry.domain === domain && existsSync(join(documents, entry.id)))
    : (await selectSources(archive, { smoke })).filter(entry => entry.domain === domain);
  if (!sources.length) throw new Error('No archived sources available');
  const regressions = new Set(archive.falsePositiveEvidence.map(pairId));
  if (Number(style) === 5) {
    for (const pair of readEvidence('candidate2-development-cached').falsePositiveEvidence) {
      regressions.add(pairId(pair));
    }
  }

  const fingerprints = new Map();
  const packedBytes = { existing: [], fineGray: [], fineRgb: [] };
  // A document-only probe isolates the feature extraction resolution. Time
  // the ordinary fingerprint at each cap, excluding decode and sketch replacement.
  const generation = { baseline: [], highResolution: [] };
  const generate = (pixels, name, profile) => {
    const start = performance.now();
    const fingerprint = runtime.fingerprintCropLocalItem(pixels, profile);
    generation[name].push(performance.now() - start);
    return fingerprint;
  };
  for (const entry of sources) {
    const bytes = documents
      ? verifySource(entry, await readFile(join(documents, entry.id)))
      : await loadSource(entry);
    const views = await replayVariants(await runtime.decodeImage(bytes));
    if (domain === 'card-layout' && Number(style) === 5) {
      views.set('original-resized', await resizeCrop(views.get('original')));
    }
    for (const [variant, pixels] of views) {
      const baseline = generate(pixels, 'baseline', archive.fingerprintProfile);
      const variants = await verificationVariants(pixels, baseline, runtime);
      const key = `${entry.id}:${variant}`;
      if (detail) {
        variants.grids = await detailGrids(pixels, variants.both, downsample, runtime);
        // Filtering preserves plane lengths. Count the extra base64url data only,
        // without proposing a header, codec or compatibility identifier.
        const baseBytes = Buffer.byteLength(JSON.stringify(runtime.packCropLocalItemFingerprint(baseline)));
        const samples = variants.grids.fineGray.data.length;
        packedBytes.existing.push(baseBytes);
        packedBytes.fineGray.push(baseBytes + Math.ceil(Math.ceil(samples / 2) * 4 / 3));
        packedBytes.fineRgb.push(baseBytes + samples * 4);
      } else if (documents) {
        const high = generate(pixels, 'highResolution', { ...archive.fingerprintProfile, maximumDimension: 2048 });
        variants.highResolution = high;
        variants.highResolutionBoth = (await verificationVariants(pixels, high, runtime)).both;
      }
      fingerprints.set(key, variants);
    }
  }

  const cells = {};
  for (const [name, pair] of studyPairs(sources, regressions, allNegatives)) {
    evaluatePair(cells[name] ??= {}, pair, fingerprints.get(pair.left), fingerprints.get(pair.right),
      policy, runtime.compareCropLocalSourceToCrop, name.startsWith('challenge-'));
  }
  return {
    study: detail ? 'crop-local-fine-detail' : 'crop-local-verification-downsampling', stablePromotion: 'blocked',
    ...(detail && {
      detailPolicy, estimatedPackedBytes: Object.fromEntries(Object.entries(packedBytes)
        .map(([key, samples]) => [key, summarizeCropLocalMeasurements(samples)])),
    }),
    style, domain, mode: documents ? 'documents' : smoke ? 'smoke' : 'synthetic',
    negativeSelection: documents || allNegatives ? 'all' : 'sample',
    policy: policy.candidateProfile, archiveManifestSha256: archive.manifestSha256,
    environment: { node: process.version, sharp: sharp.versions.sharp, vips: sharp.versions.vips },
    sourceIds: sources.map(entry => entry.id), sourceReview: reviewSources(sources),
    generationMilliseconds: Object.fromEntries(Object.entries(generation)
      .filter(([, samples]) => samples.length)
      .map(([key, samples]) => [key, summarizeCropLocalMeasurements(samples)])),
    cells,
  };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      style: { type: 'string' }, domain: { type: 'string' },
      documents: { type: 'string' }, smoke: { type: 'boolean' }, detail: { type: 'boolean' },
      'all-negatives': { type: 'boolean' }, output: { type: 'string' },
    },
  });
  if (!['5', '6'].includes(values.style) || !values.output
    || !['screenshot', 'card-layout', 'document'].includes(values.domain)
    || (values.domain === 'document') !== Boolean(values.documents) || (values.documents && values.smoke)) {
    throw new Error('Expected --style 5|6 (--domain screenshot|card-layout [--smoke] | --domain document --documents DIR) [--detail] [--all-negatives] --output NEW_FILE');
  }
  if (existsSync(values.output)) throw new Error(`Refusing to replace ${values.output}`);
  const require = createRequire(import.meta.url);
  const report = await runStudy({ ...values, allNegatives: values['all-negatives'] }, {
    ...require('../../lib/experimental/crop-local.js'),
    ...require('../../lib/core/algorithms/crop-local/fingerprint.js'),
    decodeImage: require('../../lib/node.js').decodeImage,
  });
  await writeFile(values.output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(`Wrote verification study for ${report.sourceIds.length} sources to ${values.output}`);
}
