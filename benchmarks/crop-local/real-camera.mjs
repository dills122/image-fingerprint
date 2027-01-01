import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { rankPrintings, rankTitles } from './camera-ranking.mjs';
import { detectCard, rectifyCard } from './card-camera.mjs';
import { detectGlare } from './card-glare.mjs';
import { lightingPolicy, normalizeCardLighting } from './card-lighting.mjs';
import { detectCapture } from './card-sleeve.mjs';
import { readHoldouts, sha256 } from './evidence.mjs';
import { compareCard, imageDirectory, loadPrinting, prepareCard, scoreQuery, summarizeQueries } from './mtg-reprints.mjs';
import { printingPolicy } from './printing-detail.mjs';
import { detectReprintMark, markPolicy } from './reprint-mark.mjs';
import { supportPolicy } from './weak-alignment.mjs';

export const readCameraManifest = async () => {
  const bytes = gunzipSync(await readFile(new URL('./real-camera-v1.json.gz', import.meta.url)));
  return { ...JSON.parse(bytes), manifestSha256: sha256(bytes) };
};

export const decodeCameraFrame = async bytes => {
  const { data, info: { width, height } } = await sharp(bytes).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { format: 'rgba8', width, height, data };
};

export const readCameraPhoto = async (directory, record) => {
  const bytes = await readFile(join(directory, record.file));
  if (sha256(bytes) !== record.sha256) throw new Error('Camera photo mismatch: ' + record.file);
  return decodeCameraFrame(bytes);
};

// Pre-recorded geometry is only a diagnostic for failed captures. Never let
// it count as a detector hit or derive it from the correct reference scan.
export const cameraPose = (detection, manual) => {
  if (detection.corners) return { source: 'detected', corners: detection.corners };
  if (!manual) return null;
  const corners = [0, 2, 4, 6].map(i => ({ x: manual[i], y: manual[i + 1] }));
  return { source: 'manual', corners };
};

// Only one device reports a range of EXIF BrightnessValues in this panel.
// Keep other devices and missing measurements separate.
export const exposureGroup = ({ camera, bv }) => {
  if (camera !== 'Poco F1' || !Number.isFinite(bv)) return 'unknown';
  return bv <= -5 ? 'low' : bv <= -3 ? 'middle' : 'high';
};

// ICDAR rows can start at any vertex. These boxes contain one roughly
// horizontal title. Order the left/right edges independently of the text.
export const titleCorners = (line, name) => {
  const fields = line.split(',');
  const values = fields.slice(0, 8).map(Number);
  if (fields.slice(8).join(',') !== name || values.length !== 8 || !values.every(Number.isFinite)) {
    throw new Error('Unexpected title annotation');
  }
  const points = [0, 2, 4, 6].map(i => ({ x: values[i], y: values[i + 1] })).sort((a, b) => a.x - b.x);
  const [tl, bl] = points.slice(0, 2).sort((a, b) => a.y - b.y);
  const [tr, br] = points.slice(2).sort((a, b) => a.y - b.y);
  return [tl, tr, br, bl];
};

const inspectVisions = async (directory, photos, titles, runtime, detect) => {
  const responses = [];
  const bright = new Map();
  const dim = new Map();
  for (const photo of photos) {
    const frame = await readCameraPhoto(join(directory, 'images'), photo);
    responses.push({ file: photo.file, group: exposureGroup(photo), ...detect(frame) });
    if (!photo.labelsSha256) continue;
    const bytes = await readFile(join(directory, 'gt', 'gt_' + photo.file.replace('.jpg', '.txt')));
    if (sha256(bytes) !== photo.labelsSha256) throw new Error('Title annotation mismatch: ' + photo.file);
    const lines = bytes.toString().trim().split(/\r?\n/);
    for (const pair of titles) {
      for (const [annotation, views] of [[pair.bright, bright], [pair.dim, dim]]) {
        if (annotation.file !== photo.file) continue;
        const corners = titleCorners(lines[annotation.index], pair.name);
        const pixels = rectifyCard(frame, corners, 240, 40);
        const { luminance } = runtime.createCropLocalPlanes(pixels);
        views.set(pair.name, { data: luminance, width: pixels.width, height: pixels.height });
      }
    }
  }
  if (bright.size !== titles.length || dim.size !== titles.length) throw new Error('Incomplete title pairs');
  const titleRanks = Array.from(dim, ([name, query]) => ({ name, ...rankTitles(bright, query) }));
  return { responses, titleRanks };
};

export const cameraSummary = rows => {
  const eligible = rows.filter(q => q.shortlist);
  return {
    queries: rows.length,
    interior: summarizeQueries(rows, 'checked'),
    printing: summarizeQueries(rows, 'printing'),
    knownName: {
      queries: eligible.length,
      first: eligible.filter(q => q.shortlist.first === q.id).length,
      topThree: eligible.filter(q => q.shortlist.topThree.includes(q.id)).length,
    },
  };
};

export const cameraGallery = async (cards, values) => {
  const require = createRequire(import.meta.url);
  const runtime = {
    ...require('../../lib/experimental/crop-local.js'),
    ...require('../../lib/core/algorithms/crop-local/fingerprint.js'),
  };
  const { fingerprintProfile, candidatePolicy } = readHoldouts()[6];
  const profile = { ...fingerprintProfile, maximumDimension: 936 };
  const prepare = pixels => prepareCard(pixels, profile, runtime, true);
  const directory = await imageDirectory(values.references, values.download);
  const references = new Map();
  const planes = new Map();
  for (const card of cards) {
    const scan = await decodeCameraFrame(await loadPrinting(directory, card, values.download));
    if (scan.width !== 488 || scan.height !== 680) throw new Error('Unexpected scan dimensions');
    const view = await prepare(scan);
    references.set(card.id, view);
    planes.set(card.id, view.plane);
  }
  const score = async (image, target) => {
    const query = await prepare(image);
    // Score every printing. Only the separate ranking uses the known name.
    const result = scoreQuery(cards, target, card => compareCard(
      references.get(card.id), query, card.frame, candidatePolicy, runtime,
    ));
    const group = cards.filter(c => c.name === target.name);
    const shortlist = group.length > 1 ? rankPrintings(group, planes, query.plane) : null;
    return { shortlist, ...result };
  };
  return { runtime, profile, candidatePolicy, score, prepare, references };
};

const run = async values => {
  const { manifestSha256, photos, partial, cards, titles, ...sources } = await readCameraManifest();
  const { runtime, profile, candidatePolicy, score } = await cameraGallery(cards, values);
  const frames = [];
  const detect = values.sleeves ? detectCapture : detectCard;
  const queries = { original: [], normalized: [] };
  for (const photo of photos) {
    const frame = await readCameraPhoto(values.photos, photo);
    const detection = detect(frame);
    const pose = cameraPose(detection, photo.manual);
    const entry = { file: photo.file, detection };
    frames.push(entry);
    if (!pose) continue;
    const original = rectifyCard(frame, pose.corners, 488, 680);
    if (values.sleeves && pose.source === 'detected') entry.glare = detectGlare(original);
    const { pixels: normalized, correction } = normalizeCardLighting(original);
    entry.correction = correction;
    const target = cards.find(card => card.id === photo.id);
    for (const [mode, image] of Object.entries({ original, normalized })) {
      const mark = entry.glare?.obscuresMark ? { status: 'unknown' } : detectReprintMark(image);
      queries[mode].push({ file: photo.file, source: pose.source, mark, ...await score(image, target) });
    }
  }
  const summary = {};
  for (const [mode, rows] of Object.entries(queries)) {
    summary[mode] = {
      detected: cameraSummary(rows.filter(row => row.source === 'detected')),
      manual: cameraSummary(rows.filter(row => row.source === 'manual')),
    };
  }
  // Visions annotates text, not printing identities or card boundaries.
  // Record the scanner response without treating a detection as correct.
  const { responses, titleRanks } = await inspectVisions(values.visions, partial, titles, runtime, detect);
  summary.titles = {
    count: titleRanks.length, first: titleRanks.filter(q => q.first === q.name).length,
    topThree: titleRanks.filter(q => q.topThree.includes(q.name)).length,
  };
  if (values.sleeves) {
    // Consult the scene labels only after capture and scoring. Keep flagged
    // photos in both treatments so retake advice cannot inflate accuracy.
    const found = frames.filter(frame => frame.detection.source === 'sleeve');
    const flagged = frames.filter(frame => frame.glare?.regions.length);
    summary.capture = {
      recovered: found.length,
      inspected: frames.filter(frame => frame.glare).length,
      flagged: flagged.length,
      labeledGlare: photos.filter((p, i) => p.glare && frames[i].glare).length,
      flaggedGlare: photos.filter((p, i) => p.glare && frames[i].glare?.regions.length).length,
    };
  }
  return {
    study: values.sleeves ? 'real-camera-sleeves-v1' : 'real-camera-v1',
    manifestSha256, ...sources, node: process.version, sharp: sharp.versions.sharp,
    profile, candidatePolicy, supportPolicy, printingPolicy, lightingPolicy, markPolicy,
    frames, queries, summary, responses, titleRanks,
  };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      photos: { type: 'string' }, visions: { type: 'string' }, references: { type: 'string' },
      download: { type: 'boolean' }, sleeves: { type: 'boolean' }, output: { type: 'string' },
    },
  });
  if (!values.photos || !values.visions || !values.references || !values.output) {
    throw new Error('Expected --photos DIR --visions DIR --references DIR [--download] [--sleeves] --output NEW_FILE');
  }
  if (existsSync(values.output)) throw new Error('Refusing to replace ' + values.output);
  const report = await run(values);
  await writeFile(values.output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report.summary));
}
