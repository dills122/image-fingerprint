import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { summarizeCropLocalMeasurements } from './calibration-corpus.mjs';
import { fineDimension } from './document-scales.mjs';
import { readHoldouts } from './evidence.mjs';
import { existingGrid } from './fine-detail.mjs';
import { replayVariants, verifySource } from './replay.mjs';
import { verificationVariants } from './verification-study.mjs';

const { values } = parseArgs({
  args: process.argv.slice(2).filter(arg => arg !== '--'),
  options: { documents: { type: 'string' }, output: { type: 'string' }, baseline: { type: 'string' } },
});
if (!values.documents || !values.output) throw new Error('Expected --documents DIR [--baseline FILE] --output NEW_FILE');
if (existsSync(values.output)) throw new Error(`Refusing to replace ${values.output}`);

const require = createRequire(import.meta.url);
const { decodeImage } = require('../../lib/node.js');
const { fingerprintCropLocalItem, packCropLocalItemFingerprint } = require('../../lib/experimental/crop-local.js');
const planes = require('../../lib/core/algorithms/crop-local/fingerprint.js');
const archives = readHoldouts();
const control = JSON.parse(gunzipSync(await readFile(new URL('./scale-study-node22.json.gz', import.meta.url))));
const entries = Object.entries(archives).flatMap(([style, archive]) => archive.sourceProvenance
  .filter(e => e.domain === 'document' && control[style].positives[e.id] && existsSync(join(values.documents, e.id))));
if (!entries.length) throw new Error('No documents from the scale study');
const profile = archives[6].fingerprintProfile;
const sourceIds = entries.map(e => e.id);
const baseline = values.baseline && JSON.parse(await readFile(values.baseline, 'utf8'));
if (values.baseline && (baseline?.study !== 'crop-local-extraction'
  || JSON.stringify(baseline.profile) !== JSON.stringify(profile)
  || JSON.stringify(baseline.sourceIds) !== JSON.stringify(sourceIds))) {
  throw new Error('Expected an extraction report with the same profile and document subset');
}
const measurements = [profile.maximumDimension, fineDimension].map(maximumDimension => ({
  maximumDimension, extraction: [], filtered: [], digest: createHash('sha256'),
}));
for (const entry of entries) {
  const bytes = verifySource(entry, await readFile(join(values.documents, entry.id)));
  for (const [name, pixels] of await replayVariants(await decodeImage(bytes))) {
    // Time each cap independently, even for crops that fit under both caps.
    for (const { maximumDimension, extraction, filtered, digest } of measurements) {
      const start = performance.now();
      const item = fingerprintCropLocalItem(pixels, { ...profile, maximumDimension });
      const middle = performance.now();
      const { both } = await verificationVariants(pixels, item, planes);
      existingGrid(both);
      const end = performance.now();
      extraction.push(middle - start);
      filtered.push(end - start);
      digest.update(JSON.stringify([entry.id, name, item, packCropLocalItemFingerprint(item), both]));
    }
  }
}
const results = measurements.map(({ maximumDimension, extraction, filtered, digest }, index) => {
  const sha256 = digest.digest('hex');
  if (baseline && (baseline.results[index]?.maximumDimension !== maximumDimension
    || baseline.results[index].sha256 !== sha256)) {
    throw new Error(`Fingerprint mismatch at ${maximumDimension}px`);
  }
  return {
    maximumDimension, sha256,
    extractionMs: summarizeCropLocalMeasurements(extraction),
    filteredGenerationMs: summarizeCropLocalMeasurements(filtered),
  };
});
const report = {
  study: 'crop-local-extraction', sourceIds, profile, results,
  environment: { node: process.version, arch: process.arch, platform: process.platform, sharp: sharp.versions.sharp },
  ...(baseline && { baseline: { results: baseline.results, environment: baseline.environment } }),
};
await writeFile(values.output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify(results));
