import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { sha256 } from './evidence.mjs';
import { imageDirectory, loadPrinting, readReprints } from './mtg-reprints.mjs';
import { detectReprintMark, markPolicy } from './reprint-mark.mjs';

// Independent scan panel. Score each image in isolation, including when both
// printings are present. No paired differencing or per-name template selection.
const { values } = parseArgs({ options: {
  pairs: { type: 'string' }, reprints: { type: 'string' },
  output: { type: 'string' }, download: { type: 'boolean' },
} });
if (!values.pairs || !values.reprints || !values.output) {
  throw new Error('Expected --pairs DIR --reprints DIR [--download] --output NEW_FILE');
}
const bytes = gunzipSync(await readFile(new URL('./mark-pairs.json.gz', import.meta.url)));
const { cards, rights, source } = JSON.parse(bytes);
const reprints = await readReprints();
const negatives = reprints.cards.filter(c => c.frame === '2015' && c.border_color === 'black' && c.set !== 'plst');
const rows = [];
for (const [path, panel] of [[values.pairs, cards], [values.reprints, negatives]]) {
  const directory = await imageDirectory(path, values.download);
  for (const card of panel) {
    const scan = await loadPrinting(directory, card, values.download);
    const row = { id: card.id, marked: card.set === 'plst' };
    for (const mode of ['original', 'dimmed']) {
      const image = sharp(scan).ensureAlpha();
      if (mode === 'dimmed') image.blur(1.2).linear(0.65, 10);
      const { data, info: { width, height } } = await image.raw().toBuffer({ resolveWithObject: true });
      if (width !== 488 || height !== 680) throw new Error('Unexpected reference dimensions');
      row[mode] = detectReprintMark({ data, width, height });
    }
    rows.push(row);
  }
}
const report = {
  study: 'reprint-mark-v1', source, rights, pairsSha256: sha256(bytes), reprintsSha256: reprints.manifestSha256,
  node: process.version, sharp: sharp.versions.sharp, markPolicy, rows,
};
await writeFile(values.output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
for (const mode of ['original', 'dimmed']) {
  for (const marked of [true, false]) {
    const scores = rows.filter(row => row.marked === marked);
    const counts = { present: 0, absent: 0, unknown: 0 };
    for (const row of scores) counts[row[mode].status] += 1;
    console.log(mode, marked ? 'List' : 'other', counts);
  }
}
