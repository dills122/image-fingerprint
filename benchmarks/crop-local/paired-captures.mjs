import { existsSync } from 'node:fs';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { inspectCapture, pngPrefix, upperContrast, validatePair } from './capture-pair.mjs';
import { rectifyCard } from './card-camera.mjs';
import { normalizeCardLighting } from './card-lighting.mjs';
import { sha256 } from './evidence.mjs';
import { summarizeQueries } from './mtg-reprints.mjs';
import { cameraGallery, decodeCameraFrame, readCameraManifest, readCameraPhoto } from './real-camera.mjs';
import { manifestSha256, readDataset } from './solring-dataset.mjs';

const printing = card => [card.set, card.collector_number, card.lang].join('/');
const modes = ['original', 'normalized'];

// Weak, colorless film and a thin seam over an existing tabletop photo.
// Only the hotspot changes within a pair. Geometry is for rendering only.
export const simulateSleeve = (frame, corners, hotspot) => {
  const { width, height } = frame;
  const data = new Uint8Array(frame.data);
  // Distances to opposing edges give a local coordinate system even
  // when the projected top and bottom edges have different lengths.
  const [top, right, bottom, left] = corners.map((p, i) => {
    const next = corners[(i + 1) % 4];
    const dx = next.x - p.x, dy = next.y - p.y;
    const length = Math.hypot(dx, dy);
    return (x, y) => ((y + 0.5 - p.y) * dx - (x + 0.5 - p.x) * dy) / length;
  });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const l = left(x, y), t = top(x, y);
      const u = l / (l + right(x, y));
      const v = t / (t + bottom(x, y));
      const edge = Math.min(u + 0.025, 1.025 - u, v + 0.02, 1.02 - v);
      if (edge < 0) continue;
      const film = edge < 0.003 ? 0.22 : 0.035;
      const radius = ((u - 0.4) / 0.12) ** 2 + ((v - 0.32) / 0.09) ** 2;
      const reflection = hotspot ? Math.min(1, 1.5 * Math.exp(-radius)) : 0;
      const opacity = film + (1 - film) * reflection;
      for (let i = 4 * (y * width + x), end = i + 3; i < end; i++) {
        data[i] = Math.round(data[i] + (255 - data[i]) * opacity);
      }
    }
  }
  return { ...frame, data };
};

async function* photoPairs(directory, photos) {
  const read = photo => readCameraPhoto(directory, photo);
  const first = photos.find(p => p.file === 'C 0064 BLB DE.JPG');
  const second = photos.find(p => p.file === 'C 0064 BLB DE-1.JPG');
  if (!first.glare || second.glare || first.id !== second.id) throw new Error('Unexpected printing or glare label');
  yield {
    source: 'mtgscan', sleeve: 'colored', correspondence: 'same-printing', id: first.id,
    files: [first.file, second.file], frames: [await read(first), await read(second)],
  };
  // Freeze the rendering geometry independently of the detector under test.
  const archive = await readFile(new URL('./real-camera-node22.json.gz', import.meta.url));
  const { frames } = JSON.parse(gunzipSync(archive));
  for (const photo of photos.filter(p => p.scene === 'table')) {
    const frame = await read(photo);
    const { detection } = frames.find(f => f.file === photo.file);
    if (!detection.corners) throw new Error('Missing tabletop geometry for simulation');
    yield {
      source: 'simulation', sleeve: 'clear', correspondence: 'same-frame',
      id: photo.id, files: [photo.file], geometry: detection.corners,
      frames: [true, false].map(spot => simulateSleeve(frame, detection.corners, spot)),
    };
  }
}

// A separate proxy panel. Use dataset geometry solely to select the lowest
// and highest contrast frames per video, before running automatic detection.
// No sleeve type or binary glare label is supplied by this dataset.
async function* videoPairs(directory) {
  const { images, manifest } = await readDataset(directory);
  const groups = new Map();
  for (const fixture of manifest.fixtures) {
    const { bytes, row } = images.get(fixture.file);
    const frame = await decodeCameraFrame(bytes);
    const quad = row.corners.map(p => ({ x: p.x * frame.width, y: p.y * frame.height }));
    const contrast = upperContrast(rectifyCard(frame, quad, 122, 170));
    const id = fixture.identity.value;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ file: fixture.file, contrast });
  }
  for (const [id, group] of groups) {
    group.sort((a, b) => a.contrast - b.contrast);
    const both = [group[0], group.at(-1)];
    yield {
      source: 'solring-contrast', sleeve: 'unknown', correspondence: 'same-video', id,
      files: both.map(f => f.file), selectionContrast: both.map(f => f.contrast),
      frames: await Promise.all(both.map(f => decodeCameraFrame(images.get(f.file).bytes))),
    };
  }
}

export const decodePair = async (pair, seen = new Set()) => {
  validatePair(pair);
  const frames = [];
  const hashes = [];
  for (const url of [pair.withGlare, pair.withoutGlare]) {
    const bytes = Buffer.from(url.slice(pngPrefix.length), 'base64');
    const meta = await sharp(bytes, { limitInputPixels: 4096 ** 2 }).metadata();
    if (meta.format !== 'png' || meta.pages > 1 || Math.max(meta.width, meta.height) > 4096) {
      throw new Error('Expected one PNG frame up to 4096 pixels per side');
    }
    const frame = await decodeCameraFrame(bytes);
    const hash = sha256(frame.data);
    if (seen.has(hash) || hashes.includes(hash)) throw new Error('Duplicate capture pixels');
    hashes.push(hash);
    frames.push(frame);
  }
  for (const hash of hashes) seen.add(hash);
  return {
    source: 'local', sleeve: pair.sleeve, correspondence: 'operator-confirmed',
    printing: pair.printing, hashes, frames,
  };
};

async function* localPairs(directory) {
  const files = (await readdir(directory)).filter(file => file.endsWith('.pair.json')).sort();
  if (!files.length) throw new Error('No .pair.json files found');
  const seen = new Set();
  for (const file of files) {
    const path = join(directory, file);
    if ((await stat(path)).size > 192 * 1024 ** 2) throw new Error('Oversized capture pair');
    yield await decodePair(JSON.parse(await readFile(path, 'utf8')), seen);
  }
}

const evaluate = async (frame, gallery, target) => {
  const { pixels, ...observation } = inspectCapture(frame);
  if (!pixels || !gallery || !target) return observation;
  const scores = {};
  for (const mode of modes) {
    const view = mode === 'original' ? pixels : normalizeCardLighting(pixels).pixels;
    const row = await gallery.score(view, target);
    const { outcomes, pairs } = summarizeQueries([row], 'printing');
    scores[mode] = {
      outcome: Object.keys(outcomes).find(k => outcomes[k]),
      wrongMatches: pairs.sameArt.match + pairs.otherArt.match,
      alternatives: row.scores.length - 1,
      target: row.scores.find(s => s.kind === 'truePrint'),
      ...(row.shortlist && { rankedFirst: row.shortlist.first === target.id }),
    };
  }
  return { ...observation, scores };
};

// Count once per pair, including incomplete detections. Never replace an
// unavailable measurement with a negative verification or a clear glare label.
export const pairSummary = pairs => {
  const count = predicate => pairs.filter(predicate).length;
  const side = key => ({
    detected: count(p => p[key].detection.corners),
    warnings: count(p => p[key].glare?.regions.length),
  });
  const result = { pairs: pairs.length, first: side('first'), second: side('second') };
  for (const mode of modes) {
    const totals = { both: 0, recovered: 0, lost: 0, neither: 0, unavailable: 0, wrongMatches: 0, alternatives: 0 };
    const ranked = { paired: 0, first: 0, second: 0 };
    for (const pair of pairs) {
      const [a, b] = [pair.first.scores?.[mode], pair.second.scores?.[mode]];
      for (const score of [a, b]) {
        totals.wrongMatches += score?.wrongMatches ?? 0;
        totals.alternatives += score?.alternatives ?? 0;
      }
      if (!a || !b) {
        totals.unavailable++;
        continue;
      }
      const before = a.outcome === 'uniqueCorrect', after = b.outcome === 'uniqueCorrect';
      totals[before ? (after ? 'both' : 'lost') : (after ? 'recovered' : 'neither')]++;
      if (a.rankedFirst !== undefined && b.rankedFirst !== undefined) {
        ranked.paired++;
        if (a.rankedFirst) ranked.first++;
        if (b.rankedFirst) ranked.second++;
      }
    }
    result[mode] = { ...totals, knownName: ranked };
  }
  return result;
};

const run = async values => {
  const manifest = await readCameraManifest();
  let { cards } = manifest;
  let input = { manifestSha256: manifest.manifestSha256, referencesSource: manifest.referencesSource };
  if (values.photos) input.photosSource = manifest.photosSource;
  if (values.dataset) {
    const refs = await readFile(new URL('./solring-references.json', import.meta.url));
    const catalog = JSON.parse(refs);
    cards = catalog.cards.map(c => ({
      ...c, ...c.normal, bytes: c.normal.byteLength, collector_number: c.collector, lang: 'en',
    }));
    input = {
      manifestSha256, referencesSha256: sha256(refs), rights: catalog.rights,
      photosSource: 'Sol Ring Dataset © 2026 HanClinto Games, LLC · CC BY-SA 4.0 · https://huggingface.co/datasets/HanClinto/solring-eval',
    };
  }
  const gallery = values.references ? await cameraGallery(cards, values) : null;
  const source = values.photos ? photoPairs(values.photos, manifest.photos)
    : values.dataset ? videoPairs(values.dataset) : localPairs(values.pairs);
  const pairs = [];
  for await (const { frames, ...metadata } of source) {
    const target = cards.find(c => metadata.id ? c.id === metadata.id : printing(c) === metadata.printing);
    pairs.push({
      ...metadata, printing: metadata.printing ?? printing(target), id: target?.id ?? null,
      first: await evaluate(frames[0], gallery, target), second: await evaluate(frames[1], gallery, target),
    });
  }
  const groups = Object.groupBy(pairs, pair => pair.source + '/' + pair.sleeve);
  const summary = Object.fromEntries(Object.entries(groups).map(([key, group]) => [key, pairSummary(group)]));
  return {
    study: 'paired-captures-v1', node: process.version, sharp: sharp.versions.sharp, ...input,
    conditions: values.dataset ? ['low-contrast', 'high-contrast'] : ['with-glare', 'without-glare'],
    gallerySize: gallery ? cards.length : 0, summary, pairs,
  };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      photos: { type: 'string' }, dataset: { type: 'string' }, pairs: { type: 'string' },
      references: { type: 'string' }, output: { type: 'string' },
    },
  });
  if ([values.photos, values.dataset, values.pairs].filter(Boolean).length !== 1 || !values.output
    || (!values.pairs && !values.references)) {
    throw new Error('Expected (--photos DIR | --dataset DIR) --references DIR or --pairs DIR [--references DIR], plus --output NEW_FILE');
  }
  if (existsSync(values.output)) throw new Error('Refusing to replace ' + values.output);
  const report = await run(values);
  await writeFile(values.output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report.summary));
}
