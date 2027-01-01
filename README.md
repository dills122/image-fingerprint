# image-fingerprint

[![npm version](https://img.shields.io/npm/v/image-fingerprint?logo=npm)](https://www.npmjs.com/package/image-fingerprint)
[![npm downloads](https://img.shields.io/npm/dm/image-fingerprint?logo=npm)](https://www.npmjs.com/package/image-fingerprint)
[![CI](https://github.com/dills122/image-fingerprint/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/dills122/image-fingerprint/actions/workflows/ci.yml?query=branch%3Amain)
[![CodeQL](https://github.com/dills122/image-fingerprint/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/dills122/image-fingerprint/actions/workflows/codeql.yml?query=branch%3Amain)
[![Node.js](https://img.shields.io/node/v/image-fingerprint?logo=node.js)](https://www.npmjs.com/package/image-fingerprint)
[![License](https://img.shields.io/npm/l/image-fingerprint)](./LICENSE)

Find visually similar copies of an image in Node.js, browsers and workers. Use `pdq-v1`
for whole images or known regions, `blockhash-v1` for Block Mean Value hashes, and the
[Crop-Local preview](#experimental-crop-aware-matching) to check a possible crop.
A match alone cannot establish item identity, semantic similarity or file integrity.

[Try the browser playground](https://dills122.github.io/image-fingerprint/) ·
[Project status and evidence](./docs/modernization/README.md) · [Changelog](./CHANGELOG.md)

## Install

```sh
npm install image-fingerprint
```

## Compare two images

```typescript
import {
  compareFingerprints, evaluatePdqMatch, fingerprintImage, PDQ_STARTING_POLICY,
} from 'image-fingerprint/node';

const first = await fingerprintImage('./original.jpg', { algorithm: 'pdq-v1' });
const second = await fingerprintImage('./copy.jpg', { algorithm: 'pdq-v1' });

const result = compareFingerprints(first, second);
if (result.comparable) {
  console.log(result.distance, result.normalizedDistance);
} else {
  console.log(result.reason);
}

const decision = evaluatePdqMatch(first, second, PDQ_STARTING_POLICY);
console.log(decision.eligible, decision.matches);
```

Hamming distance counts differing bits. Lower means closer. `normalizedDistance` divides
by bit length and carries no probability interpretation. Different algorithms, bit lengths
or BlockHash parameters produce a non-comparable result.

PDQ returns 256 bits (64 hex characters) and an integer quality from 0 to 100 measuring
image information. `evaluatePdqMatch` requires an explicit policy. `PDQ_STARTING_POLICY`
requires both qualities to be at least 50 and distance at most 31 for a match.
Calibrate on your own images. In the [MTG camera study](./docs/modernization/pdq-matching-results.md),
even cropped regions missed many true pairs at this setting.

## Entrypoints

| Import | Use |
| --- | --- |
| `image-fingerprint` | Node.js pixel, codec, comparison and policy APIs |
| `image-fingerprint/core` | Portable pixel APIs, regions and decoder contracts |
| `image-fingerprint/node` | Node.js paths, `file:` URLs or encoded `Uint8Array` (including `Buffer`) |
| `image-fingerprint/browser` | Browser or worker `Blob`, `File` or `ImageData` |
| `image-fingerprint/experimental/crop-local` | Unstable directional comparison of decoded RGBA images |

Node.js requires 22.14 or newer. Both adapters support static JPEG, PNG and WebP.
Applications handle remote fetching. Node `fingerprintImage` supports both algorithms.
In browsers, use `fingerprintImage` for PDQ or decode first for BlockHash.

## Decode once, fingerprint many

```typescript
import { decodeImage, extractPixelRegion, fingerprintPixels } from 'image-fingerprint/browser';

export async function fingerprintFile(file: File, signal?: AbortSignal) {
  const pixels = await decodeImage(file, {
    signal,
    limits: { maxEncodedBytes: 16 * 1024 * 1024, maxPixels: 24_000_000 },
  });
  // This example requires an oriented image at least 100 × 100.
  const region = extractPixelRegion(pixels, { x: 0, y: 0, width: 100, height: 100 });
  return {
    full: fingerprintPixels(pixels, { algorithm: 'pdq-v1' }),
    detail: fingerprintPixels(region, { algorithm: 'pdq-v1' }),
    blocks: fingerprintPixels(pixels, { algorithm: 'blockhash-v1', bitsPerSide: 16, method: 2 }),
  };
}
```

`decodeImage` returns oriented, tightly packed sRGB RGBA8 pixels with straight alpha.
Defaults are 32 MiB encoded and 40 million decoded pixels. Animated images are rejected.
Catch `ImagePreparationError` and check its [code](./docs/architecture/0003-runtime-image-decoder-contract.md).
`extractPixelRegion` copies an in-bounds rectangle with integer coordinates and each side
at least 5 pixels. Callers select the region.

**Identical normalized pixels give identical fingerprints.** Sharp and browser engines can
decode the same file differently, especially for ICC profiles and alpha. One Display P3
fixture differed by 12 bits in [adapter testing](./docs/modernization/pdq-adapter-conformance.md).
Use a single versioned decoder pipeline for exact equality. For cross-decoder matching,
measure distances on representative inputs and recalibrate after decoder changes.

### Cross-runtime pixel API

`fingerprintPixels` runs synchronously. Supply integer `width` and `height`, a `format`
and exactly `width * height * channels` row-major values in `data`. Tagged pixels need
at least 5 pixels per side.

| Algorithm | Pixels | Parameters |
| --- | --- | --- |
| `pdq-v1` | `gray8` or `rgb8` in `Uint8Array`, or `rgba8` as below | Straight alpha is [composited over white](./docs/modernization/pdq-contract-research.md) |
| `blockhash-v1` | `rgba8` in `Uint8Array` or `Uint8ClampedArray` | `bitsPerSide` must be positive, even and fit both dimensions. `method` is 1 (quick) or 2 (precise). |

BlockHash also accepts untagged RGBA8 with positive dimensions, including canvas
`ImageData`. The result has `bitsPerSide ** 2` bits and records both parameters.

## Store and restore fingerprints

```typescript
import { parseFingerprint, serializeFingerprint } from 'image-fingerprint/core';

const serialized = serializeFingerprint(first);
const restored = parseFingerprint(serialized);
```

Both helpers validate schema-version-1 records. Parsing rejects unknown, missing or
inconsistent fields, accepts uppercase hex and returns canonical lowercase hex.
Store the decoder mode and normalization version alongside the record. The record
identifies the algorithm and parameters only.

### Reproduce image-hash@7 BlockHash values

```typescript
import { fingerprintImage } from 'image-fingerprint/node';

const migrated = await fingerprintImage('./existing-image.jpg', {
  algorithm: 'blockhash-v1',
  bitsPerSide: 16,
  method: 2,
  decoderMode: 'image-hash-v7',
});
console.log(migrated.hash);
```

Map `bits` to `bitsPerSide` and `precise` to method 2 for true or 1 for false.
The historical mode works only for Node BlockHash. Omitting it uses normalized Sharp
decoding with EXIF orientation and sRGB conversion. Sharp differed from historical
decoding in 98 of 720 generated comparisons, all JPEG. Keep the two policies separate
in equality indexes. The old callback, request and deep-import APIs are retired.

## Experimental crop-aware matching

```typescript
import { decodeImage } from 'image-fingerprint/node';
import {
  compareCropLocalSourceToCrop, fingerprintCropLocalItem,
} from 'image-fingerprint/experimental/crop-local';

const source = fingerprintCropLocalItem(await decodeImage('./source.jpg'));
const crop = fingerprintCropLocalItem(await decodeImage('./crop.jpg'));
const evidence = compareCropLocalSourceToCrop(source, crop);
console.log(evidence.status); // 'match', 'no-match' or 'insufficient-evidence'
```

Pass the source first and possible crop second. Both need packed `rgba8` pixels at
least 40 × 40. Keep insufficient evidence separate from a negative result.
The [500-source holdout](./docs/modernization/crop-local-v0-results.md) measured
49.7% recall and 99.3% precision. These rates apply to that corpus.
Cards that share a layout can match even when their content differs. In a
[later card-template test](./benchmarks/crop-local/README.md#pairwise-evidence-and-replay),
the preview policy accepted 1,007 of 59,700 different-card pairs. Test your own templates
before relying on the result.

For compact transport, use `fingerprintCropLocalItemPacked` and
`comparePackedCropLocalSourceToCrop`, or `packCropLocalItemFingerprint` and
`unpackCropLocalItemFingerprint` to convert losslessly.

> [!WARNING]
> The [preview](./docs/architecture/0008-crop-local-experimental-package-surface.md) can change
> or disappear in any release, including its types, profiles, thresholds and packed format.
> Keep the package version and profile with stored data and be ready to regenerate it.
> Stable dispatch and codecs exclude Crop-Local. Retrieval and the MTG fallback remain internal.

## Development

Use Node 24 and the pnpm version in [package.json](./package.json).

```sh
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` runs lint, typechecking, tests with coverage, build and packed CommonJS,
ESM and TypeScript consumers. Run `pnpm test` for the offline suite alone,
`pnpm pack:check` for the file list and `pnpm compat:image-hash-v7` for historical hashes.

For real browsers and module workers, install the matching Playwright engines once.

```sh
pnpm exec playwright install chromium firefox webkit
pnpm test:browser
```

### Playground

Run `pnpm site:dev` and open `/site/` on the local server. Drag the divider to
reveal the sample's 256-bit fingerprint. Try a card scan or choose a local JPG,
PNG, or WebP to compare compression, brightness, and cropping. The site uses a
browser-only BlockHash teaching implementation. Files stay on your device.

With Playwright Chromium installed, run `pnpm --dir site test` to build the
static site and check its layout, local assets, and interactions offline.

## Releasing

Update the package version and [changelog](./CHANGELOG.md), write `docs/releases/<version>.md`
from the [template](./docs/releases/TEMPLATE.md) and run `pnpm release:notes:check`.
After merge, tag the current green `main` commit with `v<version>` and push the tag.
The [release workflow](./.github/workflows/release.yml) verifies the package, publishes
to npm via OIDC with provenance and creates a GitHub release with the curated notes and tarball.

## Origins and attribution

`image-fingerprint` began as a port of Daniel Morrison's
[`image-hash`](https://github.com/danm/image-hash), preserving its history and contributors.
The Block Mean Value implementation derives from Commons Machinery's
[`blockhash-js`](https://github.com/commonsmachinery/blockhash-js).

## License

[MIT](./LICENSE)
