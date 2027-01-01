import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { buildSolringManifest, parseSolringCornersCsv } from '../pdq/matching-quality-corpus.mjs';
import { summarizeCropLocalMeasurements as describe } from './calibration-corpus.mjs';
import { detectCard, rectifyCard } from './card-camera.mjs';
import { readHoldouts, sha256 } from './evidence.mjs';
import { compareCard, imageDirectory, loadPrinting, prepareCard, scoreQuery, summarizeQueries } from './mtg-reprints.mjs';
import { printingPolicy, verifyPrintingDetail } from './printing-detail.mjs';
import { supportPolicy } from './weak-alignment.mjs';

const revision = '11f4c7ba2201dfc67df88093ed49ca8013f23b14';
const manifestSha256 = '7e1323980c92316cb22902ef3197f28681b4ca714eb0862e884e8c21a7d01c69';

// Reproduce the PDQ dataset manifest. Pin the CSV separately because the
// original manifest contains bounding rectangles, not individual corners.
const readDataset = async directory => {
  const csv = await readFile(join(directory, 'corners.csv'));
  if (sha256(csv) !== '6ede659cb007c9895578c3c91888f916b20593da1607b5bdfab5205bb7e9f08d') {
    throw new Error('Expected the pinned Sol Ring corner annotations');
  }
  const rows = parseSolringCornersCsv(csv.toString());
  const fileMetadata = {};
  const images = new Map();
  for (const row of rows) {
    const bytes = await readFile(join(directory, row.imagePath));
    fileMetadata[row.imagePath] = { byteLength: bytes.length, sha256: sha256(bytes) };
    images.set(row.imagePath, { bytes, row });
  }
  const manifest = buildSolringManifest(rows, { datasetRevision: revision, fileMetadata });
  if (sha256(JSON.stringify(manifest, null, 2) + '\n') !== manifestSha256) {
    throw new Error('Camera frame mismatch. Check the dataset revision and Git LFS files.');
  }
  return { images, manifest };
};

const decode = async bytes => {
  const { data, info } = await sharp(bytes).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { format: 'rgba8', data, width: info.width, height: info.height };
};

const bounds = corners => {
  const xs = corners.map(p => p.x);
  const ys = corners.map(p => p.y);
  const left = Math.min(...xs), right = Math.max(...xs);
  const top = Math.min(...ys), bottom = Math.max(...ys);
  return [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
};

// Separate diagnostic for a known card. All candidates share the estimated
// pose. Never promote a rank into a match or use the labeled answer in scoring.
const rankPrintings = (cards, views, query) => {
  const pose = { scale: 1, translationX: 0, translationY: 0 };
  const ranked = [];
  for (const card of cards) {
    const { symbol, collector, year } = verifyPrintingDetail(views.get(card.id), query, pose, card.frame);
    if (symbol === null && collector === null) continue;
    const score = ((symbol ?? 0) + (collector ?? 0) + (year ?? 0)) / 3;
    ranked.push({ id: card.id, score });
  }
  ranked.sort((a, b) => b.score - a.score);
  // A tie crossing the cutoff does not earn credit from manifest ordering.
  const top = k => ranked.slice(0, k).filter(item => item.score > (ranked[k]?.score ?? -Infinity));
  return { first: top(1)[0]?.id ?? null, topThree: top(3).map(item => item.id) };
};

const { values } = parseArgs({
  args: process.argv.slice(2).filter(arg => arg !== '--'),
  options: {
    dataset: { type: 'string' }, references: { type: 'string' },
    download: { type: 'boolean' }, 'rank-only': { type: 'boolean' }, output: { type: 'string' },
  },
});
if (!values.dataset || !values.references || !values.output) {
  throw new Error('Expected --dataset DIR --references DIR [--download] [--rank-only] --output NEW_FILE');
}
if (existsSync(values.output)) throw new Error(`Refusing to replace ${values.output}`);

const require = createRequire(import.meta.url);
const runtime = {
  ...require('../../lib/experimental/crop-local.js'),
  ...require('../../lib/core/algorithms/crop-local/fingerprint.js'),
};
const { images, manifest } = await readDataset(values.dataset);
const refs = await readFile(new URL('./solring-references.json', import.meta.url));
const { cards, rights } = JSON.parse(refs);
const { fingerprintProfile, candidatePolicy } = readHoldouts()[6];
// Both working sizes stay in the same coordinate system as the original
// pixels. Keep feature quotas, sketch sizes and decision thresholds fixed.
const profile = { ...fingerprintProfile, maximumDimension: 936 };
const ranking = values['rank-only'];
const prepare = pixels => ranking
  ? { width: pixels.width, height: pixels.height, data: runtime.createCropLocalPlanes(pixels).luminance }
  : prepareCard(pixels, profile, runtime, true);
const references = {};
for (const size of ['normal', 'large']) {
  const directory = await imageDirectory(join(values.references, size), values.download);
  const views = new Map();
  for (const card of cards) {
    const scan = { ...card, ...card[size], bytes: card[size].byteLength, collector_number: card.collector };
    const pixels = await decode(await loadPrinting(directory, scan, values.download, size));
    if (pixels.width !== scan.width || pixels.height !== scan.height) throw new Error('Unexpected scan dimensions');
    views.set(card.id, await prepare(pixels));
  }
  references[size] = views;
}

const queries = { box: [], corrected: [], large: [], annotated: [] };
const frames = [];
const detectionMs = [];
for (const fixture of manifest.fixtures) {
  const { bytes, row } = images.get(fixture.file);
  const frame = await decode(bytes);
  const start = performance.now();
  const detection = detectCard(frame);
  detectionMs.push(performance.now() - start);
  const entry = { id: fixture.id, file: fixture.file, ...detection };
  frames.push(entry);
  if (!detection.corners) continue;
  const corners = detection.corners;
  const annotated = row.corners.map(p => ({ x: p.x * frame.width, y: p.y * frame.height }));
  entry.worstCornerPx = Math.max(...corners.map((p, i) => Math.hypot(p.x - annotated[i].x, p.y - annotated[i].y)));
  const target = cards.find(c => c.id === fixture.identity.value);
  for (const [mode, quads] of Object.entries({ box: bounds(corners), corrected: corners, large: corners, annotated })) {
    const size = mode === 'large' ? 'large' : 'normal';
    const { width, height } = cards[0][size];
    const query = await prepare(rectifyCard(frame, quads, width, height));
    if (ranking) {
      const ranks = rankPrintings(cards, references[size], query);
      queries[mode].push({ frame: fixture.id, id: target.id, ...ranks });
      continue;
    }
    const result = scoreQuery(cards, target, card => compareCard(
      references[size].get(card.id), query, card.frame, candidatePolicy, runtime,
    ));
    queries[mode].push({ frame: fixture.id, ...result });
  }
  if (frames.length % 50 === 0) console.error(`${frames.length} / ${manifest.fixtures.length} frames`);
}
const summary = Object.fromEntries(Object.entries(queries).map(([mode, rows]) => [mode, ranking ? {
  first: rows.filter(q => q.first === q.id).length,
  topThree: rows.filter(q => q.topThree.includes(q.id)).length,
  unranked: rows.filter(q => !q.first).length,
} : {
  interior: summarizeQueries(rows, 'checked'), printing: summarizeQueries(rows, 'printing'),
}]));
const report = {
  study: ranking ? 'solring-ranking-v1' : 'solring-camera-v1',
  source: manifest.source, manifestSha256, rights, referencesSha256: sha256(refs),
  node: process.version, sharp: sharp.versions.sharp, printingPolicy,
  ...(!ranking && { profile, candidatePolicy, supportPolicy }),
  detectionMs: describe(detectionMs), worstCornerPx: describe(frames.filter(f => f.corners).map(f => f.worstCornerPx)),
  summary, frames, queries,
};
await writeFile(values.output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ worstCornerPx: report.worstCornerPx, summary }));
