# Project status and evidence

`image-fingerprint` generates deterministic fingerprints and compares visual copies.
Applications choose regions, normalize captures and decide what counts as a match.
Semantic search, remote fetching and proof of product identity are outside this library.
The [proposed card scanner boundary](../architecture/0009-card-scanner-boundary.md)
maps the camera experiments to a separate application and identifies the library APIs it can use.

Use the [README](../../README.md) for the API, [package exports](../../package.json) for
import paths and [changelog](../../CHANGELOG.md) for changes since the last tag.
The [original specification](./image-hashing-modernization-spec.md) records design intent.
Its initial PDQ implementation, calibration and release work shipped in [0.1.0](./release-notes-0.1.0.md).

## What ships

| Area | Contract and evidence |
| --- | --- |
| Stable pixels and records | [Versioned BlockHash and PDQ](../architecture/0001-versioned-image-fingerprints.md), strict JSON codecs, Hamming comparison and explicit PDQ policy share a [portable core](../../src/core/index.ts). |
| Decoding | [Node and browser adapters](../architecture/0003-runtime-image-decoder-contract.md) prepare static images. [Decoder variance](./pdq-adapter-conformance.md) limits exact equality to identical pixels. [Historical BlockHash](../prds/legacy-decoder-compatibility-v1.0-prd.md) requires the Node-only `image-hash-v7` mode. |
| Packaging | The [runtime boundaries](../architecture/0002-cross-runtime-package-boundaries.md) separate Node I/O from browser and worker code. The [playground](../../site/src/scripts/lab.js) illustrates BlockHash with a separate teaching implementation. |
| Experimental Crop-Local | [0.1.1](../releases/0.1.1.md) added source-to-crop comparison and compact transport on an [isolated subpath](../architecture/0008-crop-local-experimental-package-surface.md). The [engineering record](./release-notes-0.1.1.md) covers its release checks. |

## What the results support

- **PDQ** uses the [TypeScript implementation](./pdq-performance-results.md). The
  [reference](./pdq-reference-material.md), [pixel contract](./pdq-contract-research.md),
  [numeric profile](./pdq-numeric-conformance.md) and [C++ oracle](../../tools/pdq-oracle/README.md)
  define repeatability. The [MTG study](./pdq-matching-results.md) found that full camera
  frames performed poorly and even selected regions missed true pairs.
- **Crop-Local** combines [local geometry](../architecture/0005-crop-local-experiment-contract.md)
  and [color verification](../architecture/0006-crop-local-item-color-experiment.md).
  On the [500-source holdout](./crop-local-v0-results.md), it found 745 of 1,500 true crops
  (49.7% recall, 99.3% precision). The [card fallback](../architecture/0007-crop-local-card-recall-development.md)
  reached 15% on simulated normalized captures against a 20% minimum. It remains internal.
  Both [pairwise production candidates](../../benchmarks/crop-local/README.md#pairwise-evidence-and-replay)
  failed independent evaluation. Shared card layouts fooled the first. The second missed
  most document and screenshot crops. Both datasets are now development evidence only.
  The [verification study](../../benchmarks/crop-local/verification-study.md) traced many
  screenshot misses to downsampling and exposed new false matches on shared card layouts.
  In [expanded testing](../../benchmarks/crop-local/candidate3-evaluation.md), candidate 3
  rejected all 318,800 synthetic negatives and recovered 102 more true crops on 249
  verified Commons images. A [document experiment](../../benchmarks/crop-local/scale-study.md)
  caught a manuscript false match and recovered 42 more document crops, but nearly
  every negative triggered the second scale. [Faster extraction](../../benchmarks/crop-local/README.md#measure-feature-extraction)
  preserved both scales' fingerprints. [Checking printing details](../../benchmarks/crop-local/README.md#verify-printing-details-after-alignment)
  raised unique correct Magic reprint matches from 107 to 324 of 383 resized queries,
  but only 29 cropped captures identified the correct set alone. On [real Sol Ring
  frames](../../benchmarks/crop-local/README.md#evaluate-real-camera-frames), the
  verifier initially accepted no pairs. [Lighting correction and a reprint mark
  check](../../benchmarks/crop-local/README.md#test-lighting-and-reprint-marks)
  verified 17 of 301 detected frames after development on those videos. A separate
  shortlist using original lighting and the mark ranked the correct printing first
  in 299 frames. On [22 other camera photos](../../benchmarks/crop-local/README.md#test-additional-camera-photos),
  the scanner found all seven light-tabletop cards and verified four after lighting
  correction. The [sleeve fallback](../../benchmarks/crop-local/README.md#check-sleeve-boundaries-and-glare)
  recovered all eight green-rimmed cards and flagged the six labeled reflections.
  None of the eight verified. In [paired comparisons](../../benchmarks/crop-local/README.md#compare-glare-retakes),
  both Pearl of Wisdom shots failed and only one of 19 complete Sol Ring pairs
  recovered verification at higher contrast. Physical clear-sleeve retakes remain open.
  [Printing diagnostics](../../benchmarks/crop-local/README.md#diagnose-printing-failures)
  traced five misses without labeled glare to local brightness differences.
  Bypassing that check and smoothing both images verified 15 of 15 detected
  photos and 249 of 301 video frames. The reprint mark check had to reject
  56 wrong video matches. This remains a development experiment.
  Earlier [Crop-Block and keypoint experiments](./crop-block-v1-results.md) also missed their gates.
- **Retrieval** remains [benchmark-only](./crop-local-item-color-retrieval-results.md).
  The top 50 included 735 of the 745 true sources the verifier accepted, but only 732 of
  1,500 queries returned the correct first verified result. Since 0.1.1, compact postings
  cut index size by 65.9% at 2,000 generated references. Queries still accumulated evidence
  for every reference. This scaling run measured cost, not accuracy at 2,000 sources.

## Before expanding support

1. **Validate the application pipeline.** Fix the decoder, orientation and region selection
   before calibrating. Measure recall and false positives by domain on licensed real captures,
   including confusingly similar items. Report insufficient evidence separately.
2. **Keep the preview isolated.** Develop changes on inspected data, freeze the policy and
   evaluate once on new sources with no overlap. Stable promotion needs a reviewed algorithm
   ID, schema, migration policy and cross-runtime evidence.
3. **If collection search is needed**, measure how many references the index actually scores.
   Test recall, latency and memory on a larger independent corpus before defining updates,
   deletion, rebuilds and handling multiple verified matches.

See the [benchmark requirements](./benchmark-requirements.md) and
[Crop-Local reproduction commands](../../benchmarks/crop-local/README.md).
