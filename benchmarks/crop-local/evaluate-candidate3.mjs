import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import sharp from 'sharp';
import { iterateCropLocalPairs } from './calibration-corpus.mjs';
import {
  checkPanels, combineNegatives, negativeBatch, negativeContext, prepareSource,
  recordNegative, scoreCandidate, summarizePositives,
} from './candidate3.mjs';
import { readEvidence, readHoldouts } from './evidence.mjs';
import { detailPolicy } from './fine-detail.mjs';
import { loadSource, selectSources, verifySource } from './replay.mjs';
import { reviewSources } from './source-review.mjs';

const require = createRequire(import.meta.url);
const negativeControl = style => style === '5' ? 'candidate2-development-cached' : 'holdout-v2';

export const selectEvaluationSources = async (archive, { smoke, synthetic, sources }) => {
  if (smoke || synthetic) return selectSources(archive, { smoke });
  const selected = archive.sourceProvenance.filter(entry =>
    entry.sourceType === 'deterministic-generated' || existsSync(join(sources, entry.id)));
  if (!selected.some(entry => entry.sourceType === 'wikimedia-commons')) {
    throw new Error('No archived Commons sources found');
  }
  return selected;
};

const prepare = async ({ entries, directory, profile, policy }) => {
  const runtime = {
    ...require('../../lib/experimental/crop-local.js'),
    ...require('../../lib/core/algorithms/crop-local/fingerprint.js'),
    decodeImage: require('../../lib/node.js').decodeImage,
  };
  const rows = [];
  for (const entry of entries) {
    const bytes = entry.sourceType === 'deterministic-generated'
      ? await loadSource(entry)
      : verifySource(entry, await readFile(join(directory, entry.id)));
    rows.push({ id: entry.id, ...await prepareSource(entry, bytes, profile, policy, runtime) });
  }
  return rows;
};

const comparePairs = ({ entries, views, policy, context, index, workers }) => {
  const compare = require('../../lib/experimental/crop-local.js').compareCropLocalSourceToCrop;
  const batch = negativeBatch();
  let ordinal = 0;
  for (const pair of iterateCropLocalPairs(entries)) {
    if (pair.positive || ordinal++ % workers !== index) continue;
    const result = scoreCandidate(views.get(pair.left), views.get(pair.right), policy, compare);
    recordNegative(batch, context, pair, result);
  }
  return batch;
};

const runJob = job => job.phase === 'prepare' ? prepare(job) : comparePairs(job);

// Pass only decoded sketches and descriptors to the comparison workers.
// The original source order determines direction, even with multiple workers.
const dispatch = async job => {
  if (job.workers === 1) return runJob(job);
  const worker = new Worker(new URL(import.meta.url), { workerData: { candidate3: job } });
  return new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code) reject(new Error(`Evaluation worker exited with code ${code}`));
    });
  });
};

export const evaluationReport = (style, archive, entries, positives, negatives) => {
  checkPanels(entries, negatives.panels);
  return {
    study: 'crop-local-candidate-3-development', stablePromotion: 'blocked',
    style, archiveManifestSha256: archive.manifestSha256,
    environment: { node: process.version, sharp: sharp.versions.sharp, vips: sharp.versions.vips },
    fingerprintProfile: archive.fingerprintProfile,
    detailPolicy: { ...detailPolicy, maximumDimension: archive.fingerprintProfile.verificationMaximumDimension },
    negativeControl: negativeControl(style), negativeSelection: 'all-within-selected-sources',
    sourceIds: entries.map(e => e.id), sourceReview: reviewSources(entries),
    ...summarizePositives(entries, positives), negatives, positives,
  };
};

const run = async options => {
  const { style, workers } = options;
  const archives = readHoldouts();
  const archive = archives[style];
  const entries = await selectEvaluationSources(archive, options);
  const previous = style === '5' ? readEvidence(negativeControl(style)) : archive;
  const context = negativeContext(previous, reviewSources(entries), archive.manifestSha256);
  const policy = previous.candidatePolicy;
  const indices = Array.from({ length: workers }, (_, index) => index);
  const chunks = await Promise.all(indices.map(index => dispatch({
    phase: 'prepare', workers, directory: options.sources, policy, profile: archive.fingerprintProfile,
    entries: entries.filter((_, i) => i % workers === index),
  })));
  const prepared = new Map(chunks.flat().map(row => [row.id, row]));
  const positives = {};
  const views = new Map();
  for (const { id } of entries) {
    const row = prepared.get(id);
    positives[id] = row.positives;
    for (const [name, view] of Object.entries(row.views)) views.set(`${id}:${name}`, view);
  }
  const batches = await Promise.all(indices.map(index => dispatch({
    phase: 'compare', entries, context, policy, views, workers, index,
  })));
  return evaluationReport(style, archive, entries, positives, combineNegatives(batches));
};

if (!isMainThread && workerData?.candidate3) {
  parentPort.postMessage(await runJob(workerData.candidate3));
} else if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      style: { type: 'string' }, sources: { type: 'string' }, output: { type: 'string' },
      smoke: { type: 'boolean' }, synthetic: { type: 'boolean' },
      workers: { type: 'string', default: '1' },
    },
  });
  const workers = Number(values.workers);
  const modes = [values.sources, values.smoke, values.synthetic].filter(Boolean);
  if (!['5', '6'].includes(values.style) || !values.output || modes.length !== 1
    || !Number.isInteger(workers) || workers < 1 || workers > 8) {
    throw new Error('Expected --style 5|6 (--sources DIR | --synthetic | --smoke) [--workers 1-8] --output NEW_FILE');
  }
  if (existsSync(values.output)) throw new Error(`Refusing to replace ${values.output}`);
  const report = await run({ ...values, workers });
  await writeFile(values.output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(`Wrote development evaluation for ${report.sourceIds.length} sources to ${values.output}`);
}
