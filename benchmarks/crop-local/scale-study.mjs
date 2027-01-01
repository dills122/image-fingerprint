import { existsSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { iterateCropLocalPairs, summarizeCropLocalMeasurements } from './calibration-corpus.mjs';
import { checkPanels } from './candidate3.mjs';
import { fineDimension, prepareScales, scoreScales } from './document-scales.mjs';
import { readHoldouts, sha256 } from './evidence.mjs';
import { loadSource, verifySource } from './replay.mjs';
import { supportPolicy, verifyAlignment } from './weak-alignment.mjs';

const controlBytes = gunzipSync(readFileSync(new URL('./candidate3-evaluation-node24.json.gz', import.meta.url)));
const controls = JSON.parse(controlBytes);

// Keep the control, a veto on two-inlier matches, and a veto on every match
// separate. A flat or unsupported interior is an abstention, never a match.
export const recordScores = (cell, scores) => {
  cell.total = (cell.total ?? 0) + 1;
  for (const [arm, result] of Object.entries(scores)) {
    const row = cell[arm] ??= {
      match: 0, weakOnly: 0, all: 0, insufficient: 0, weakInsufficient: 0, allInsufficient: 0, retries: 0,
    };
    if (result.retried) row.retries += 1;
    const all = result.support?.status ?? result.status;
    const weak = result.inliers === supportPolicy.weakInliers ? all : result.status;
    if (result.status === 'match') row.match += 1;
    if (weak === 'match') row.weakOnly += 1;
    if (all === 'match') row.all += 1;
    if (result.status === 'insufficient-evidence') row.insufficient += 1;
    if (weak === 'insufficient-evidence') row.weakInsufficient += 1;
    if (all === 'insufficient-evidence') row.allInsufficient += 1;
  }
};

export const scoreCrops = (entry, views, policy, compare) => {
  const scores = {};
  for (const [name, crop] of Object.entries(views)) {
    if (name === 'original') continue;
    scores[name] = entry.domain === 'document'
      ? scoreScales(views.original, crop, policy, compare)
      : { base: verifyAlignment(views.original.base, crop.base, policy, compare) };
  }
  return scores;
};

const pairKey = pair => `${pair.left}/${pair.right}`;

export const scaleReport = (style, archive, entries, positives, timings, compareNegative) => {
  const prior = controls[style];
  if (archive.manifestSha256 !== prior.archiveManifestSha256) throw new Error('Wrong control manifest');
  const byDomain = {};
  const resizeOnly = {};
  const byTransform = {};
  const panels = {};
  const events = [];
  const baseline = new Set(prior.negatives.events.filter(p => p.status === 'match').map(pairKey));
  const priorCount = Object.values(prior.negatives.panels).reduce((sum, p) => sum + p.match, 0);
  if (baseline.size !== priorCount) throw new Error('Incomplete control match list');
  for (const { id, domain } of entries) {
    const reference = prior.positives[id];
    for (const [name, expected] of Object.entries(reference)) {
      const scores = positives[id][name];
      if (scores.base.status !== expected.status || scores.base.inliers !== expected.inliers) {
        throw new Error(`Candidate 3 drift on ${id}:${name}`);
      }
      if (name === 'asymmetric-resized') {
        recordScores(resizeOnly[domain] ??= {}, scores);
      } else {
        recordScores(byDomain[domain] ??= {}, scores);
        recordScores(byTransform[`${domain}::${name}`] ??= {}, scores);
      }
    }
  }
  for (const pair of iterateCropLocalPairs(entries)) {
    if (pair.positive) continue;
    const document = pair.domainPair.split('::').includes('document');
    const accepted = baseline.has(pairKey(pair));
    const panel = panels[pair.domainPair] ??= { rescored: 0 };
    // No feature changes outside the document panels. A terminal veto can
    // only change an existing match, so the other control decisions stand.
    if (!document && !accepted) {
      if (prior.negatives.panels[pair.domainPair]['insufficient-evidence']) {
        throw new Error('Cannot infer individual control abstentions');
      }
      recordScores(panel, { base: { status: 'no-match' } });
      continue;
    }
    const scores = compareNegative(pair, document);
    if ((scores.base.status === 'match') !== accepted) throw new Error(`Control drift on ${pairKey(pair)}`);
    panel.rescored += 1;
    recordScores(panel, scores);
    if (Object.values(scores).some(r => r.status === 'match')) events.push({ ...pair, scores });
  }
  checkPanels(entries, panels);
  return {
    study: 'crop-local-document-scales', stablePromotion: 'blocked', style,
    environment: { node: process.version, sharp: sharp.versions.sharp, vips: sharp.versions.vips },
    controlSha256: sha256(controlBytes), archiveManifestSha256: archive.manifestSha256,
    sourceIds: entries.map(e => e.id), profile: archive.fingerprintProfile, fineDimension, supportPolicy,
    byDomain, byTransform, resizeOnly, negatives: { panels, events }, positives,
    documentGenerationMs: Object.fromEntries(Object.entries(timings)
      .map(([arm, values]) => [arm, summarizeCropLocalMeasurements(values)])),
  };
};

export const measureDocuments = (timings, views) => {
  for (const view of Object.values(views)) {
    timings.base.push(view.base.milliseconds);
    timings.fine.push(view.fine.milliseconds);
    timings.split.push(view.splitMs);
  }
};

export const runScaleStudy = async ({ style, sources, documents }, runtime) => {
  const archives = readHoldouts();
  const archive = archives[style];
  const prior = controls[style];
  const entries = archive.sourceProvenance.filter(e => prior.positives[e.id]
    && (!documents || (e.domain === 'document' && existsSync(join(documents, e.id)))));
  if (!entries.length) throw new Error('No verified document IDs from the previous evaluation');
  const policy = archives[6].candidatePolicy;
  const compare = runtime.compareCropLocalSourceToCrop;
  const originals = new Map();
  const positives = {};
  const timings = { base: [], fine: [], split: [] };
  for (const entry of entries) {
    const bytes = entry.sourceType === 'deterministic-generated'
      ? await loadSource(entry)
      : verifySource(entry, await readFile(join(sources ?? documents, entry.id)));
    const views = await prepareScales(entry, bytes, archive.fingerprintProfile, runtime);
    if (entry.domain === 'document') measureDocuments(timings, views);
    originals.set(`${entry.id}:original`, views.original);
    positives[entry.id] = scoreCrops(entry, views, policy, compare);
  }
  return scaleReport(style, archive, entries, positives, timings, (pair, document) => {
    const source = originals.get(pair.left);
    const crop = originals.get(pair.right);
    return document ? scoreScales(source, crop, policy, compare)
      : { base: verifyAlignment(source.base, crop.base, policy, compare) };
  });
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      style: { type: 'string' }, sources: { type: 'string' },
      documents: { type: 'string' }, output: { type: 'string' },
    },
  });
  if (!['5', '6'].includes(values.style) || Boolean(values.sources) === Boolean(values.documents) || !values.output) {
    throw new Error('Expected --style 5|6 (--sources DIR | --documents DIR) --output NEW_FILE');
  }
  if (existsSync(values.output)) throw new Error(`Refusing to replace ${values.output}`);
  const require = createRequire(import.meta.url);
  const report = await runScaleStudy(values, {
    ...require('../../lib/experimental/crop-local.js'),
    ...require('../../lib/core/algorithms/crop-local/fingerprint.js'),
    decodeImage: require('../../lib/node.js').decodeImage,
  });
  await writeFile(values.output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(`Wrote scale study for ${report.sourceIds.length} sources to ${values.output}`);
}
