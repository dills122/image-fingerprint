import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildSolringManifest, parseSolringCornersCsv } from '../pdq/matching-quality-corpus.mjs';
import { sha256 } from './evidence.mjs';

const revision = '11f4c7ba2201dfc67df88093ed49ca8013f23b14';
export const manifestSha256 = '7e1323980c92316cb22902ef3197f28681b4ca714eb0862e884e8c21a7d01c69';

// Reproduce the PDQ dataset manifest. Pin the CSV separately because the
// original manifest contains bounding rectangles, not individual corners.
export const readDataset = async directory => {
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
