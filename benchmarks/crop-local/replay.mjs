import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import {
  CROP_LOCAL_CALIBRATION_PROFILE,
  iterateCropLocalPairs,
  summarizeCropLocalMeasurements,
  transformCropLocalCalibration,
} from './calibration-corpus.mjs';
import { readHoldouts, sha256 } from './evidence.mjs';
import { compareWithPolicy, createDiagnostics } from './pairwise-diagnostics.mjs';
import { reviewSources } from './source-review.mjs';
import { createCropLocalSyntheticFixture } from './synthetic-fixtures.mjs';

const resized = 'asymmetric-resized';

export const resizeCrop = async ({ data, width, height }) => {
  const result = await sharp(data, { raw: { width, height, channels: 4 } })
    .resize({ width: Math.round(width * 1.25), kernel: 'cubic' })
    .raw().toBuffer({ resolveWithObject: true });
  return { format: 'rgba8', width: result.info.width, height: result.info.height, data: result.data };
};

export const replayVariants = async source => {
  const variants = new Map([['original', source]]);
  for (const name of CROP_LOCAL_CALIBRATION_PROFILE.transformations) {
    variants.set(name, transformCropLocalCalibration(source, name));
  }
  variants.set(resized, await resizeCrop(variants.get('asymmetric')));
  return variants;
};

export const selectSources = async (archive, options) => {
  if (options.manifest) {
    const bytes = await readFile(options.manifest);
    if (sha256(bytes) !== archive.manifestSha256) throw new Error('Wrong archived manifest SHA-256');
    return JSON.parse(bytes).images;
  }
  // The two style-5 card seeds reproduce a known shared-template false positive.
  return archive.sourceProvenance.filter(image => image.sourceType === 'deterministic-generated'
    && (!options.smoke || [0, 32].includes(image.seed % 100_000)));
};

export const verifySource = (entry, bytes) => {
  if (bytes.length !== entry.byteLength || sha256(bytes) !== entry.sha256) {
    throw new Error(`Checksum mismatch for ${entry.id}`);
  }
  return bytes;
};

export const loadSource = async (entry, manifest) => verifySource(entry, manifest
  ? await readFile(join(dirname(manifest), entry.file))
  : createCropLocalSyntheticFixture(entry.domain, entry.seed, entry.style));

export const runReplay = async (options, {
  decodeImage, fingerprintCropLocalItem, packCropLocalItemFingerprint, compareCropLocalSourceToCrop,
}) => {
  const archives = readHoldouts();
  const archive = archives[options.style];
  const sources = await selectSources(archive, options);
  const review = reviewSources(sources);
  const pending = new Set(review.possibleCopies.map(([a, b]) => `${a}:original/${b}:original`));
  const fingerprints = new Map();
  const generation = [];
  const packedGeneration = [];
  const packedBytes = [];
  for (const entry of sources) {
    const source = await decodeImage(await loadSource(entry, options.manifest));
    for (const [variant, pixels] of await replayVariants(source)) {
      const start = performance.now();
      const fingerprint = fingerprintCropLocalItem(pixels, archive.fingerprintProfile);
      const generated = performance.now();
      const packed = packCropLocalItemFingerprint(fingerprint);
      const finished = performance.now();
      generation.push(generated - start);
      packedGeneration.push(finished - start);
      packedBytes.push(Buffer.byteLength(JSON.stringify(packed)));
      fingerprints.set(`${entry.id}:${variant}`, fingerprint);
    }
  }

  const policies = [null, archives[5].candidatePolicy, archives[6].candidatePolicy];
  const results = {};
  for (const policy of policies) {
    const historical = createDiagnostics();
    const resizeOnly = createDiagnostics();
    const comparison = [];
    for (const pair of iterateCropLocalPairs(sources)) {
      const left = fingerprints.get(pair.left);
      const right = fingerprints.get(pair.right);
      const start = performance.now();
      const result = compareWithPolicy(compareCropLocalSourceToCrop, left, right, policy);
      comparison.push(performance.now() - start);
      historical.record(pair, result, pending.has(`${pair.left}/${pair.right}`));
    }
    // Keep the extra positives out of the original three-transform denominators.
    for (const { id, domain } of sources) {
      const left = `${id}:original`;
      const right = `${id}:${resized}`;
      resizeOnly.record({ positive: true, left, right, domain }, compareWithPolicy(
        compareCropLocalSourceToCrop, fingerprints.get(left), fingerprints.get(right), policy,
      ));
    }
    results[policy?.candidateProfile ?? 'preview'] = {
      historical: historical.finish(),
      resizeOnly: resizeOnly.finish(),
      comparisonMilliseconds: summarizeCropLocalMeasurements(comparison),
    };
  }
  return {
    study: 'crop-local-inspected-development-replay',
    stablePromotion: 'blocked',
    mode: options.manifest ? 'full' : options.smoke ? 'smoke' : 'synthetic',
    environment: { node: process.version, platform: process.platform, arch: process.arch, sharp: sharp.versions.sharp },
    archiveManifestSha256: archive.manifestSha256,
    sourceIds: sources.map(image => image.id),
    fingerprintProfile: archive.fingerprintProfile,
    sourceReview: review,
    generationMilliseconds: summarizeCropLocalMeasurements(generation),
    packedGenerationMilliseconds: summarizeCropLocalMeasurements(packedGeneration),
    packedBytes: summarizeCropLocalMeasurements(packedBytes),
    peakRssKiB: process.resourceUsage().maxRSS,
    results,
  };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      style: { type: 'string' }, manifest: { type: 'string' }, output: { type: 'string' },
      synthetic: { type: 'boolean' }, smoke: { type: 'boolean' },
    },
  });
  if (!['5', '6'].includes(values.style) || !values.output
    || [values.manifest, values.synthetic, values.smoke].filter(Boolean).length !== 1) {
    throw new Error('Expected --style 5|6 (--manifest FILE | --synthetic | --smoke) --output NEW_FILE');
  }
  if (existsSync(values.output)) throw new Error(`Refusing to replace ${values.output}`);
  const require = createRequire(import.meta.url);
  const report = await runReplay(values, {
    ...require('../../lib/experimental/crop-local.js'),
    decodeImage: require('../../lib/node.js').decodeImage,
  });
  await writeFile(values.output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(`Wrote ${report.mode} development replay for ${report.sourceIds.length} sources to ${values.output}`);
}
