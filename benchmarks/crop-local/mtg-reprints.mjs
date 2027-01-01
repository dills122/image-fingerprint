import { existsSync } from 'node:fs';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { scaleViews } from './document-scales.mjs';
import { readHoldouts, sha256 } from './evidence.mjs';
import { fullCardCapture, transformMtgCardHoldout } from './mtg-card-holdout-corpus.mjs';
import { printingPolicy, verifyPrintingDetail } from './printing-detail.mjs';
import { supportPolicy, verifyAlignedPair } from './weak-alignment.mjs';

const manifestUrl = new URL('./mtg-reprints-v1.json.gz', import.meta.url);
export const readReprints = async () => {
  const bytes = gunzipSync(await readFile(manifestUrl));
  return { ...JSON.parse(bytes), manifestSha256: sha256(bytes) };
};

export const verifyPrinting = (card, bytes) => {
  if (bytes.length !== card.bytes || sha256(bytes) !== card.sha256) {
    throw new Error(`Printing checksum mismatch for ${card.name} (${card.set} ${card.collector_number})`);
  }
  return bytes;
};

export const loadPrinting = async (directory, card, download, size = 'normal') => {
  const { id, url } = card;
  if (!['normal', 'large'].includes(size)) throw new Error('Invalid image size');
  const expected = `https://cards.scryfall.io/${size}/front/${id[0]}/${id[1]}/${id}.jpg`;
  if (!/^[a-f0-9-]{36}$/u.test(id) || url.split('?')[0] !== expected) throw new Error('Invalid printing');
  const file = join(directory, id + '.jpg');
  if (!download || existsSync(file)) return verifyPrinting(card, await readFile(file));
  await delay(175);
  const response = await fetch(url, {
    redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { Accept: 'image/jpeg', 'User-Agent': 'image-fingerprint-reprints/0.1 (+https://github.com/dills122/image-fingerprint)' },
  });
  if (!response.ok || response.headers.get('content-type') !== 'image/jpeg') {
    throw new Error(`Expected JPEG for ${id}, HTTP ${response.status}`);
  }
  const bytes = verifyPrinting(card, Buffer.from(await response.arrayBuffer()));
  await writeFile(file, bytes, { flag: 'wx' });
  return bytes;
};

// The card is known. Test the full set of competing printings of that card
// against one fixed query, including its true reference exactly once.
export const scoreQuery = (cards, target, compare) => {
  const scores = cards.map(card => {
    const kind = card.id === target.id ? 'truePrint'
      : card.illustration_id === target.illustration_id ? 'sameArt' : 'otherArt';
    const { status, lastReason, support, detail } = compare(card);
    const checked = support?.status ?? status;
    return { id: card.id, kind, status, lastReason, checked, ...(detail && { detail }) };
  });
  return { id: target.id, scores };
};

export const summarizeQueries = (queries, field) => {
  const counts = () => ({ match: 0, 'no-match': 0, 'insufficient-evidence': 0 });
  const pairs = { truePrint: counts(), sameArt: counts(), otherArt: counts() };
  const outcomes = { uniqueCorrect: 0, ambiguous: 0, wrongOnly: 0, noMatch: 0 };
  for (const { scores } of queries) {
    let correct = false;
    let alternate = false;
    for (const score of scores) {
      let status = score[field];
      if (field === 'printing') {
        status = score.checked === 'match' ? score.detail?.status ?? 'insufficient-evidence' : score.checked;
      }
      pairs[score.kind][status] += 1;
      if (status !== 'match') continue;
      if (score.kind === 'truePrint') correct = true;
      else alternate = true;
    }
    const outcome = correct ? (alternate ? 'ambiguous' : 'uniqueCorrect') : (alternate ? 'wrongOnly' : 'noMatch');
    outcomes[outcome] += 1;
  }
  return { outcomes, pairs };
};

export const imageDirectory = async (path, download) => {
  const directory = resolve(path);
  if (download) {
    await mkdir(directory, { recursive: true });
    const repository = await realpath(fileURLToPath(new URL('../..', import.meta.url)));
    if (((await realpath(directory)) + sep).startsWith(repository + sep)) {
      throw new Error('Keep card images outside this repository');
    }
  }
  return directory;
};

export const prepareCard = async (pixels, profile, runtime, printing) => {
  const view = (await scaleViews(pixels, profile, runtime, false)).base;
  if (printing) {
    const { width, height } = pixels;
    const { luminance } = runtime.createCropLocalPlanes(pixels);
    view.plane = { width, height, data: luminance };
  }
  return view;
};

export const compareCard = (reference, query, frame, policy, runtime) => {
  const { decision, transform } = verifyAlignedPair(reference, query, policy, runtime.compareCropLocalSourceToCrop);
  if (!reference.plane || !transform) return decision;
  const detail = verifyPrintingDetail(reference.plane, query.plane, transform, frame);
  return { ...decision, detail };
};

const run = async (values, runtime) => {
  const { corpus, cards, manifestSha256, rights } = await readReprints();
  const { fingerprintProfile, candidatePolicy } = readHoldouts()[6];
  const directory = await imageDirectory(values.images, values.download);
  const prepare = pixels => prepareCard(pixels, fingerprintProfile, runtime, values.printing);
  const queries = { original: [], jpeg: [], capture: [] };
  if (values.printing) queries.intact = [];
  const groups = Object.values(Object.groupBy(cards, card => card.oracle_id));
  for (const group of groups) {
    const views = new Map();
    for (const card of group) {
      const bytes = await loadPrinting(directory, card, values.download);
      const pixels = await runtime.decodeImage(bytes);
      const jpeg = await sharp(bytes).resize({ width: 384 }).jpeg({ quality: 80 }).toBuffer();
      const capture = transformMtgCardHoldout(pixels, 'normalized-capture', card.id);
      views.set(card.id, {
        original: await prepare(pixels), jpeg: await prepare(await runtime.decodeImage(jpeg)),
        capture: await prepare(capture),
        ...(values.printing && { intact: await prepare(fullCardCapture(pixels, card.id)) }),
      });
    }
    for (const target of group) {
      for (const [mode, query] of Object.entries(views.get(target.id))) {
        queries[mode].push(scoreQuery(group, target, source => compareCard(
          views.get(source.id).original, query, source.frame, candidatePolicy, runtime,
        )));
      }
    }
  }
  const summary = Object.fromEntries(Object.entries(queries).map(([mode, rows]) => [mode, {
    candidate3: summarizeQueries(rows, 'status'), interior: summarizeQueries(rows, 'checked'),
    ...(values.printing && { printing: summarizeQueries(rows, 'printing') }),
  }]));
  return {
    corpus, manifestSha256, rights, node: process.version, sharp: sharp.versions.sharp,
    fingerprintProfile, candidatePolicy, supportPolicy, summary, queries,
    ...(values.printing && {
      printingPolicy, developmentOracleIds: groups.filter((_, i) => i % 2 === 0).map(group => group[0].oracle_id),
    }),
  };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      images: { type: 'string' }, output: { type: 'string' },
      download: { type: 'boolean' }, printing: { type: 'boolean' },
    },
  });
  if (!values.images || !values.output) throw new Error('Expected --images DIR [--download] [--printing] --output NEW_FILE');
  if (existsSync(values.output)) throw new Error(`Refusing to replace ${values.output}`);
  const require = createRequire(import.meta.url);
  const report = await run(values, {
    ...require('../../lib/experimental/crop-local.js'),
    ...require('../../lib/core/algorithms/crop-local/fingerprint.js'),
    decodeImage: require('../../lib/node.js').decodeImage,
  });
  await writeFile(values.output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report.summary));
}
