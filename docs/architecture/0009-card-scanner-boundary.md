# ADR 0009 — Image comparison and card scanning

**Proposed.** Keep `image-fingerprint` focused on comparing images. Build the
card scanner as a separate application that depends on the published package.
This proposal moves no code and changes no exports or matching rules.

The library answers **“Do these pixels agree with this reference?”** The
scanner answers **“Which printing, if any, can I identify from this photo?”**
For example, a Commander Sol Ring and its List reprint can both match the
artwork. The scanner knows where to look for the reprint mark and when to ask
for another photo.

## Who owns what

| Owner | Responsibility | Starting points in this repository |
| --- | --- | --- |
| Library, stable | Pixel formats, region extraction, BlockHash, PDQ, comparisons and versioned records. Node and browser adapters decode images outside the portable core. | [Core API](../../src/core/index.ts), [runtime boundaries](./0002-cross-runtime-package-boundaries.md) |
| Library, experimental | Crop-Local features, pairwise alignment, color evidence and packed transport. Keep the preview separate from the stable codec. | [Public preview](../../src/experimental/crop-local.ts), [compatibility policy](./0008-crop-local-experimental-package-surface.md) |
| Library research | Test changes to sampling, local detail, weak alignments, feature scales and retrieval across images, documents and shared layouts. Keep generic fixtures and regression tests here. | [Candidate 3](../../benchmarks/crop-local/candidate3.mjs), [alignment](../../benchmarks/crop-local/weak-alignment.mjs), [scales](../../benchmarks/crop-local/document-scales.mjs), [index](../../benchmarks/crop-local/item-color-retrieval-index.mjs) |
| Scanner, capture | Camera UI, card and sleeve boundaries, perspective correction, capture size, lighting, glare warnings and retakes. | [Capture demo](../../benchmarks/crop-local/card-scanner.html), [geometry](../../benchmarks/crop-local/card-camera.mjs), [sleeves](../../benchmarks/crop-local/card-sleeve.mjs), [lighting](../../benchmarks/crop-local/card-lighting.mjs), [glare](../../benchmarks/crop-local/card-glare.mjs) |
| Scanner, identification | Maintain a reference gallery, find candidate cards, compare printings and decide whether to identify, show alternatives or request a retake. | [Gallery](../../benchmarks/crop-local/real-camera.mjs), [ranking](../../benchmarks/crop-local/camera-ranking.mjs) |
| Scanner, Magic rules | Scryfall IDs and scans, frame layouts, set symbols, collector numbers, years, List reprints, mark detection and printing thresholds. | [Reprints](../../benchmarks/crop-local/mtg-reprints.mjs), [print windows](../../benchmarks/crop-local/printing-detail.mjs), [marks](../../benchmarks/crop-local/reprint-mark.mjs) |
| Scanner, evaluation | Own new card datasets, paired captures, competing editions with the same art, printing accuracy and retake tests. | [Pairs](../../benchmarks/crop-local/paired-captures.mjs), [printing diagnostics](../../benchmarks/crop-local/README.md#diagnose-printing-failures) |

Keep the old [card-recall fallback](../../src/core/algorithms/crop-local/card-comparison.ts)
internal to reproduce its [failed holdout](./0007-crop-local-card-recall-development.md).
Its location under `src/core` does not make it part of the package API.

## How the projects work together

1. **Scanner** finds the card, corrects perspective and keeps a high-resolution
   view for small details. It selects candidates from its own catalog.
2. **Library** takes decoded `rgba8` pixels via
   `image-fingerprint/experimental/crop-local`. Fingerprint the reference and
   capture with `fingerprintCropLocalItem`. Call
   `compareCropLocalSourceToCrop(reference, capture)` on those fingerprints.
   The result includes reasons and, when available, scale and translation.
3. **Scanner** checks the print windows on the aligned images for each `match`.
   A `no-match` rules out that candidate. Keep `insufficient-evidence` separate.
   If the distinguishing mark is unreadable or several editions remain plausible,
   show alternatives or ask for a retake. Ranking first cannot confirm a printing.

Pin the preview version and profile alongside cached fingerprints. Regenerate
them when incompatible. The library never imports scanner code or fetches a catalog.

## Where to start

1. **Build a known-card scanner first.** Let the user select a card name and
   compare a photo with a small local gallery of its printings. The current demo
   exports a corrected image. The benchmark's known-name ranking receives the
   name from a label. Finding an unknown card across a full catalog is separate work.
2. **Measure the public API against the research pipeline.** The current
   [camera gallery](../../benchmarks/crop-local/real-camera.mjs) loads private
   helpers from `lib/core` and selects a benchmark policy. Its [preparation
   step](../../benchmarks/crop-local/verification-study.mjs) replaces the
   fingerprint's luminance and color grids. Use the installed package with
   unmodified fingerprints in the scanner. Replay the same photos and galleries
   and record which decisions change at alignment, printing and mark checks.
   Keep the true printing ID in the evaluator and raw captures outside Git.
3. **Validate before changing defaults.** Score unique correct, ambiguous,
   wrong-only and unresolved results separately, including missed outlines.
   Test unseen physical cards, same-art reprints without useful marks, missing
   catalog entries and paired glare retakes with clear sleeves. The diagnostic
   that verified 249 of 301 detected video frames also admitted 56 wrong pairs before
   the mark check. Those videos are development data.

Once the separate project can replay the gallery, maintain the scanner and its
tests there. Keep the original reports, manifests and replay commands here as
a frozen baseline. The scanner should build and run without a library checkout.

Keep the next lighting and stroke experiments in the scanner. Propose a library
change only when it can be specified in pixels and regions, improves independent
non-card cases, and passes cross-runtime and false-match checks. For example,
the library can extract a rectangle. The scanner chooses the collector-number
rectangle and decides how much its score matters.
