// Development-only probes. Retain the exact baseline decision and never
// promote a diagnostic score to a scanner result.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { detectCard, rectifyCard } from './card-camera.mjs';
import { normalizeCardLighting } from './card-lighting.mjs';
import { detectCapture } from './card-sleeve.mjs';
import { sha256 } from './evidence.mjs';
import { checkDetail, detailPolicy } from './fine-detail.mjs';
import { compareWithPolicy, reason } from './pairwise-diagnostics.mjs';
import { printingPolicy, verifyPrintingDetail } from './printing-detail.mjs';
import { cameraGallery, decodeCameraFrame, readCameraManifest, readCameraPhoto } from './real-camera.mjs';
import { checkMarkedPairs, detectReprintMark } from './reprint-mark.mjs';
import { manifestSha256, readDataset } from './solring-dataset.mjs';
import { downsample } from './verification-study.mjs';
import { interiorSupport } from './weak-alignment.mjs';

const identity = { scale: 1, translationX: 0, translationY: 0 };
const arms = ['baseline', 'skipLocalized', 'identity', 'smoothReference', 'smoothQuery', 'smoothBoth', 'skipAndSmoothBoth'];
const readReport = async name => JSON.parse(gunzipSync(await readFile(new URL('./' + name + '-node22.json.gz', import.meta.url))));

// Apply a single box filter to the luminance plane only. Descriptors, the
// alignment, local checks, window sizes and decision thresholds stay fixed.
export const smoothPlane = ({ width, height, data }) => {
  const output = Float32Array.from(data);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      let sum = 0;
      for (let j = i - width; j <= i + width; j += width) sum += data[j - 1] + data[j] + data[j + 1];
      output[i] = sum / 9;
    }
  }
  return { width, height, data: output };
};

export const printingReason = scores => {
  if (scores.status === 'match') return 'verified';
  if (scores.status === 'no-match') return 'contradictory-print';
  if (scores.symbol === null && scores.collector === null) return 'missing-identifier';
  const values = [scores.symbol, scores.collector, scores.year].filter(v => v !== null);
  const mean = values.reduce((sum, v) => sum + v) / values.length;
  const belowMean = mean < (values.length === 1 ? printingPolicy.singleAgreement : printingPolicy.meanAgreement);
  if (Math.min(...values) < printingPolicy.minimumRegion) return belowMean ? 'region-and-mean' : 'region';
  return 'mean';
};

// Trace the first blocking stage. If only the localized veto is removed,
// still require the interior check and the unchanged printing check.
const trace = (reference, query, card, gallery, rawGrid) => {
  const result = compareWithPolicy(gallery.runtime.compareCropLocalSourceToCrop,
    reference.filtered, query.filtered, gallery.candidatePolicy);
  const last = result.fallback ?? result.primary;
  const transform = last.local.transform;
  const evidence = { stage: reason(last), transform, inliers: last.local.geometricInliers };
  const scores = {};
  if (result.status !== 'match') {
    if (last.local.status === 'match') evidence.color = last.color;
    return { evidence, scores, checked: result.status };
  }

  const local = checkDetail(reference.grid, query.grid, transform, true);
  const support = interiorSupport(reference.grid, query.grid, transform);
  evidence.worst = local.worst;
  evidence.correlations = support.correlations;
  if (local.veto) {
    evidence.stage = 'localized-contradiction';
    const zones = local.zones.map((z, index) => ({ index, ...z }));
    evidence.worstZone = zones.find(z => z.samples >= detailPolicy.minimumSamples
      && (z.brighter + z.darker) / z.samples === local.worst);
    assert.ok(evidence.worstZone);
    // Diagnostic controls on the same grid. Change only the fitted geometry
    // or only the tone treatment. Neither control feeds a later check.
    evidence.identityWorst = checkDetail(reference.grid, query.grid, identity).worst;
    evidence.rawWorst = checkDetail(reference.grid, rawGrid, transform).worst;
  } else if (support.status !== 'match') evidence.stage = 'interior';

  const checked = local.veto ? 'no-match' : support.status;
  if (support.status !== 'match') return { evidence, scores, checked };
  const verify = (left, right, pose = transform) => verifyPrintingDetail(left, right, pose, card.frame);
  scores.skipLocalized = verify(reference.plane, query.plane);
  // A second failure can hide behind a brightness veto. Measure that
  // interaction on the entire gallery, including every wrong printing.
  scores.skipAndSmoothBoth = verify(reference.smooth, query.smooth);
  if (!local.veto) {
    scores.baseline = scores.skipLocalized;
    evidence.stage = printingReason(scores.baseline);
    scores.identity = verify(reference.plane, query.plane, identity);
    scores.smoothReference = verify(reference.smooth, query.plane);
    scores.smoothQuery = verify(reference.plane, query.smooth);
    scores.smoothBoth = scores.skipAndSmoothBoth;
  }
  return { evidence, scores, checked };
};

const measure = async (original, cards, gallery, frozen) => {
  const normalized = normalizeCardLighting(original).pixels;
  const query = await gallery.prepare(normalized);
  query.smooth = smoothPlane(query.plane);
  const gray = await downsample(original, query.grid);
  const rawGrid = { ...query.grid, data: gallery.runtime.createCropLocalPlanes(gray).luminance };
  const mark = detectReprintMark(normalized);
  const matches = Object.fromEntries(arms.map(key => [key, []]));
  const truth = {};
  for (const [i, card] of cards.entries()) {
    const { evidence, scores, checked } = trace(gallery.references.get(card.id), query, card, gallery, rawGrid);
    const expected = frozen.scores[i];
    // A drifted baseline invalidates every comparison, including negatives.
    assert.equal(card.id, expected.id);
    assert.equal(checked, expected.checked);
    assert.deepEqual(scores.baseline, expected.detail);
    if (evidence.stage === 'localized-contradiction') assert.equal(expected.lastReason, evidence.stage);
    if (card.id === frozen.id) Object.assign(truth, evidence, { scores });
    for (const key of arms) {
      if (scores[key]?.status === 'match') matches[key].push(card.id);
    }
  }
  const marked = checkMarkedPairs(arms.map(key => ({
    ranks: { mark },
    scores: matches[key].map(id => ({ id, checked: 'match', detail: { status: 'match' } })),
  })), cards);
  const afterMark = Object.fromEntries(arms.map((key, i) =>
    [key, marked[i].scores.filter(s => s.marked === 'match').map(s => s.id)]));
  return { id: frozen.id, truth, matches, afterMark };
};

export const summarizeDiagnostics = rows => {
  const stages = {};
  for (const { truth } of rows) stages[truth.stage] = (stages[truth.stage] ?? 0) + 1;
  const counts = (arm, field) => {
    let correct = 0, wrong = 0, ambiguous = 0, wrongOnly = 0;
    for (const row of rows) {
      const ids = row[field][arm];
      const hit = ids.includes(row.id);
      if (hit) correct++;
      wrong += ids.length - Number(hit);
      if (hit && ids.length > 1) ambiguous++;
      if (!hit && ids.length) wrongOnly++;
    }
    return { correct, wrong, ambiguous, wrongOnly };
  };
  return {
    detected: rows.length, stages,
    probes: Object.fromEntries(arms.map(arm => [arm, {
      ...counts(arm, 'matches'), afterMark: counts(arm, 'afterMark'),
    }])),
  };
};

const inputs = async values => {
  if (values.photos) {
    const { cards, photos, manifestSha256: digest } = await readCameraManifest();
    const frozen = await readReport('real-camera-sleeves');
    assert.equal(frozen.manifestSha256, digest);
    return {
      cards, frozen, detect: detectCapture,
      read: i => readCameraPhoto(values.photos, photos[i]),
      group: i => photos[i].glare ? 'labeledGlare' : 'noLabeledGlare',
    };
  }
  const { images } = await readDataset(values.dataset);
  const frozen = await readReport('solring-lighting');
  const selected = await readReport('paired-contrast');
  const refs = await readFile(new URL('./solring-references.json', import.meta.url));
  assert.equal(frozen.referencesSha256, sha256(refs));
  assert.equal(frozen.manifestSha256, manifestSha256);
  assert.equal(selected.manifestSha256, manifestSha256);
  const cards = JSON.parse(refs).cards.map(c => ({ ...c, ...c.normal, bytes: c.normal.byteLength }));
  const groups = new Map(selected.pairs.flatMap(p => [[p.files[0], 'lowerContrast'], [p.files[1], 'higherContrast']]));
  return {
    cards, frozen, detect: detectCard,
    read: i => decodeCameraFrame(images.get(frozen.frames[i].file).bytes),
    group: i => groups.get(frozen.frames[i].file) ?? 'otherVideo',
  };
};

const run = async values => {
  const { frozen, cards, read, group, detect } = await inputs(values);
  const gallery = await cameraGallery(cards, values);
  for (const reference of gallery.references.values()) reference.smooth = smoothPlane(reference.plane);
  const rows = [], missed = [];
  for (const [i, frame] of frozen.frames.entries()) {
    const image = await read(i);
    const detection = detect(image);
    assert.deepEqual(detection.corners, (frame.detection ?? frame).corners);
    const entry = { file: frame.file, group: group(i) };
    if (!detection.corners) {
      missed.push(entry);
      continue;
    }
    const pixels = rectifyCard(image, detection.corners, 488, 680);
    const expected = frozen.queries.normalized.find(q => values.photos ? q.file === frame.file : q.frame === frame.id);
    assert.equal(expected.scores.length, cards.length);
    rows.push({ ...entry, ...await measure(pixels, cards, gallery, expected) });
    if (rows.length % 50 === 0) console.error('Replayed', rows.length);
  }
  const summary = { all: summarizeDiagnostics(rows) };
  for (const [key, subset] of Object.entries(Object.groupBy(rows, r => r.group))) {
    summary[key] = summarizeDiagnostics(subset);
  }
  return {
    study: 'printing-diagnostics-v1', baseline: frozen.study, manifestSha256: frozen.manifestSha256,
    referencesSha256: frozen.referencesSha256, gallerySize: cards.length, node: process.version,
    sharp: sharp.versions.sharp, detailPolicy, printingPolicy, summary, missed, rows,
  };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      photos: { type: 'string' }, dataset: { type: 'string' },
      references: { type: 'string' }, output: { type: 'string' },
    },
  });
  if (Boolean(values.photos) === Boolean(values.dataset) || !values.references || !values.output) {
    throw new Error('Expected (--photos DIR | --dataset DIR) --references DIR --output NEW_FILE');
  }
  if (existsSync(values.output)) throw new Error('Refusing to replace ' + values.output);
  const report = await run(values);
  await writeFile(values.output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report.summary.all));
}
