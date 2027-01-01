# Crop-Local benchmarks

## Pairwise evidence and replay

Both production candidates failed. Keep the preview experimental. The task is directional
comparison of a decoded RGBA source with a possible axis-aligned crop. A shared template can
produce convincing evidence for different items. Retrieval and camera normalization are separate.

| Frozen study | Recall | Precision | False positives | Generation p95 |
| --- | ---: | ---: | ---: | ---: |
| Candidate 1, style 5 | 55.67% | 62.31% | 1,010 | 286.20 ms |
| Candidate 2, style 6 | 46.80% | 99.65% | 5 | 414.51 ms |

Each run used 200 sources per domain (photographs, portraits, documents, synthetic screenshots
and synthetic cards), 3,000 true crops and 579,100 labeled negatives.
The two runs shared no Commons page IDs, generated identities or encoded image hashes.
Their Commons searches started at offsets 8,500 and 500, respectively.

- Candidate 1 kept the preview comparison and retried misses with a geometry fallback.
  All false positives came from the primary comparison, including 1,007 of 59,700 card negatives.
- Candidate 2 tightened the color contradiction limit and relaxed fallback geometry. Recall
  reached 65.97% on inspected style 5, then fell to 15.67% for documents and 15.83% for
  screenshots on style 6. Those domains accounted for 1,011 of 1,596 misses. The original
  first 100 examples contained neither. One publication supplied 153 of 200 documents.

### Inspect the original studies

`pnpm crop-local:evidence` verifies all nine archived reports offline and prints the failed
checks, missing examples, repeated title families and possible mislabeled negatives.
[SHA-256 values](./evidence/sha256.json) cover the uncompressed JSON from research commit
`38c9a7ed64896c02c2c9ed05018803f5086303fe` (Node 22.22.1, 2026-08-11). The
[archive](./evidence/) contains both holdouts, both calibration runs, color and card studies,
and candidate 2 before and after caching. It retains policies, provenance and outcomes.
Pixels stay local. Read an individual report with
`gzip -dc benchmarks/crop-local/evidence/production-holdout-v2-node22-2026-08-11.json.gz`.

### Compare policies on the same inspected images

Run either style (5 or 6) offline. Choose a new output path for each run.

```sh
pnpm crop-local:replay -- --style 5 --smoke --output /tmp/crop-style5-smoke.json
pnpm crop-local:replay -- --style 6 --synthetic --output /tmp/crop-style6-generated.json
pnpm crop-local:replay -- --style 6 --manifest /outside-repository/crop-local-production-holdout-v2/manifest.json --output /tmp/crop-style6-full.json
```

Smoke uses two cards and two screenshots, including the style-5 regression seeds 300000
and 300032. Synthetic mode regenerates all 400 generated sources. Full replay needs the exact
original manifest and local images. The runner verifies encoded bytes, fingerprints each
variant once and applies the current preview and both archived policies using the current build.
The candidate policies live only in benchmark data. Timings include warm comparisons and are
development diagnostics. Packed generation timing excludes JSON serialization.

- `historical` preserves source order, three original crops and the negative pair mix.
  `resizeOnly` measures a 1.25× cubic resize after the asymmetric crop separately.
- `cells` groups all missed IDs by domain, transform, status and rejection reasons, with one
  detailed example per group. Insufficient evidence stays separate and counts against recall.
  Wilson bounds describe the sampled pairs, which can share sources.
- `pendingNegatives` flags likely copies by normalized Commons title, including cropped
  variants. Review these and all false positives visually before accepting labels.
  Raw rates keep every original label. A second rate excludes pending pairs for sensitivity.
- For new calibration data, add `--distinct-families` to the preparation command below and
  pass all prior manifests or reports with repeated `--exclude-manifest` or `--exclude-evidence`
  (including both archived holdout JSON.gz files). This also screens numbered pages and
  cropped titles within and across corpora. Title matching is a heuristic. Review families
  manually and retain shared-template synthetic negatives.

Check exclusions offline before preparing any images. This example covers just the two
archived holdouts. Add the remaining prior datasets before collecting a new corpus.

```sh
pnpm crop-local:calibration:prepare -- --plan-only --distinct-families \
  --exclude-evidence benchmarks/crop-local/evidence/production-holdout-node22-2026-08-11.json.gz \
  --exclude-evidence benchmarks/crop-local/evidence/production-holdout-v2-node22-2026-08-11.json.gz
```

### Diagnose candidate 2 and test verification changes

The [candidate 3 study](./verification-study.md) isolates color, luminance and document
resolution. Filtering both sketches recovered most screenshot crops, but also accepted
51 known card negatives. Keep the preview unchanged.

```sh
pnpm crop-local:diagnose -- --style 5 --domain card-layout --smoke --output /tmp/crop-diagnostic-smoke.json
pnpm crop-local:diagnose -- --style 6 --domain screenshot --output /tmp/crop-diagnostic-screens.json
pnpm crop-local:diagnose -- --style 6 --domain document --documents /outside-repository/documents --output /tmp/crop-diagnostic-docs.json
```

Choose style 5 or 6 and a new output path. Each synthetic domain runs offline on 200
sources, or two with `--smoke`. For documents, supply local files named by archived source
ID without an extension, such as `document-commons-89314907`. Only present IDs enter the
study. The runner verifies every input and records the subset. No downloads are required.

### Test candidate 3 on aligned detail

Add `--detail` to compare three localized checks on filtered matches. The
[study results](./fine-detail.md) favor reusing the filtered luminance grid.
Use `--all-negatives` to replace the default synthetic sample with all within-domain
pairs. The complete card run takes considerably longer than the smoke test.

```sh
pnpm crop-local:diagnose -- --style 5 --domain card-layout --detail --smoke --all-negatives --output /tmp/detail-smoke.json
pnpm crop-local:diagnose -- --style 5 --domain card-layout --detail --all-negatives --output /tmp/detail-cards.json
```

### Evaluate candidate 3 across domains

The [expanded evaluation](./candidate3-evaluation.md) keeps the filtered 96-pixel
grid and runs every negative pairing within each selected style. Use a new output
file for each command. The runner works offline.

```sh
pnpm crop-local:evaluate -- --style 6 --smoke --workers 2 --output /tmp/candidate3-smoke.json
pnpm crop-local:evaluate -- --style 5 --synthetic --workers 4 --output /tmp/candidate3-templates.json
pnpm crop-local:evaluate -- --style 5 --sources /outside-repository/sources --workers 4 --output /tmp/candidate3-5.json
pnpm crop-local:evaluate -- --style 6 --sources /outside-repository/sources --workers 4 --output /tmp/candidate3-6.json
```

Smoke uses four generated images. Synthetic mode uses all 400 generated images per
style. With `--sources`, the runner also loads every available Commons file named
by archived ID without an extension. It requires at least one such file for that
style and checks all byte lengths and SHA-256 values. Missing files reduce coverage.
Compare `sourceIds` before comparing reports. Use 1–8 workers (default 1). Each
comparison worker holds a copy of the prepared fingerprints.

### Test document scales and weak alignments

The [scale study](./scale-study.md) compares two feature budgets and a
higher-resolution retry. It checks interior detail on accepted alignments.
Use a fresh output path. Run once per style with Node 22 for comparable timings.

```sh
pnpm crop-local:scales -- --style 5 --documents /outside-repository/sources --output /tmp/scales-docs-5.json
pnpm crop-local:scales -- --style 6 --sources /outside-repository/sources --output /tmp/scales-all-6.json
pnpm test __tests__/crop-local-scales.test.ts
```

`--documents` uses any available documents in the previous evaluation.
`--sources` requires all its Commons files for the selected style and regenerates
the synthetic sources. Both use the same ID filenames and checksum rules as
`crop-local:evaluate`. The test includes two generated page panels and needs no images.

### Measure feature extraction

The [Node 22 comparison](./extraction-performance-node22.json) covers 91 documents,
five views each, at both caps. Skipping impossible corners and deferring descriptors
preserved the combined digest of verbose, packed and filtered fingerprints from
`a6dc4c7` at each cap.

| Cap | Extraction p50 / p95 before | After | After including filtered verification |
| --- | ---: | ---: | ---: |
| 768 px | 249 / 696 ms | 37 / 71 ms | 46 / 82 ms |
| 1,536 px | 385 / 1,328 ms | 51 / 156 ms | 60 / 169 ms |

Both builds ran on the same machine alongside other work. Extraction times include
the base item fingerprint. They exclude decoding, packing, comparison and retries.
The extractor retains the blurred pyramid until selection finishes. The benchmark
times each cap separately, including on smaller crops.

```sh
pnpm crop-local:extraction -- --documents /outside-repository/sources --baseline benchmarks/crop-local/extraction-performance-node22.json --output /tmp/extraction.json
```

For a different subset of the same documents, omit `--baseline` on the first build.
Use its report as the baseline on the next build. Mismatched subsets or fingerprints
fail the comparison.

### Criteria for another holdout

Freeze a new policy before selecting fresh, source-disjoint images and synthetic styles.
Evaluate once on 1,000 balanced sources with at least 500,000 negatives. Predeclare resize
coverage separately. Neither archive nor any replay can qualify for stable promotion.

- Require ≥60% recall overall, ≥30% per domain and ≥55% / 60% / 25% for center, asymmetric
  and severe crops. Require ≥99% precision and ≤0.01% false positives overall and separately
  for screenshot and card templates.
- On Node 22 require generation p50/p95 ≤150/400 ms for verbose and packed fingerprints,
  comparison ≤5/15 ms and packed size ≤30/36 KiB. Record peak memory.
- Before promotion, require at least 20 exactness fixtures across Node, Chromium, Firefox
  and WebKit, including browser workers. Check exact bytes, discrete decisions and reasons,
  canonical packed round trips, malformed input and bounds before allocation. Review schema,
  migration and compatibility under the [preview contract](../../docs/architecture/0008-crop-local-experimental-package-surface.md).

## Oracle experiment

This directory contains the internal `crop-local-v0` research oracle. It uses pinned OpenCV AKAZE
and SIFT implementations to determine whether strong multiscale features, conservative uniform-scale
and translation geometry, and transform-aligned content verification justify another pure-TypeScript
prototype. It does not add OpenCV to the library and does not define a public algorithm profile.

Run the PEP 723-pinned script with `uv`:

```sh
uv run --script benchmarks/crop-local/oracle.py \
  --manifest /outside-repository/mixed-crop-block/manifest.json \
  --output benchmarks/crop-local/<oracle-development-name>.json
```

The first run downloads `opencv-python-headless==4.12.0.88` and `numpy==2.2.6` into the `uv` cache.
Source images remain outside the repository. The output records their manifest checksum, tool
versions, aggregate profiles, per-domain positives, and per-domain-pair negatives.

The current mixed corpus has already been inspected and is development evidence only. Passing its
oracle and geometry gates permits a source-disjoint development study; it does not authorize a
public profile or a final false-positive claim.

After development selection, evaluate only the locked AKAZE profile on new source-disjoint data:

```sh
uv run --script benchmarks/crop-local/oracle.py \
  --manifest /outside-repository/source-disjoint/manifest.json \
  --output benchmarks/crop-local/<locked-source-disjoint-name>.json \
  --method akaze \
  --locked-akaze-development-profile
```

Build and run the internal pure-TypeScript development selection:

```sh
pnpm crop-local:typescript:develop -- \
  --manifest /outside-repository/development/manifest.json \
  --output benchmarks/crop-local/typescript-development.json
```

Add `--locked-development-profile` for a source-disjoint confirmation after the development policy
has been frozen. Repeat `--manifest` to combine local corpora; `--expanded-negatives --summary-only`
adds five unrelated variant pairings per source pair while retaining a bounded aggregate report.
Cross-runtime exactness for both the grayscale and item-color fingerprints, plus the small
grayscale retrieval pilot, run with:

```sh
pnpm crop-local:browser
pnpm crop-local:retrieval:develop -- \
  --manifest /outside-repository/development/manifest.json \
  --output benchmarks/crop-local/retrieval-development.json
```

Prepare the independent calibration gate outside the repository after both 50-source development
manifests are available:

```sh
pnpm crop-local:calibration:prepare -- \
  --output /outside-repository/crop-local-calibration-v1 \
  --exclude-evidence benchmarks/crop-local/typescript-development-node22-2026-08-09.json \
  --exclude-evidence benchmarks/crop-local/typescript-locked-source-disjoint-node22-2026-08-09.json
```

The builder is fixed at 100 sources in each of five domains (500 total) and records three
deterministic crops per source (1,500 transformations). It rejects page IDs, generated identities,
and pixel SHA-256 values found in either development evidence set. The builder also accepts
`--exclude-manifest` when the original local manifest is still available. Commons selections retain their
license/provenance metadata; screenshot and card-layout sources use a new deterministic style-3
generator. Downloads are resumable through a local progress file, and the output path is required
to remain outside the repository.

Evaluate only the already-locked policy, then measure retrieval without selecting new thresholds:

```sh
pnpm crop-local:calibration -- \
  --manifest /outside-repository/crop-local-calibration-v1/manifest.json \
  --output /outside-repository/crop-local-calibration-v1/quality-summary.json
pnpm crop-local:calibration:retrieval -- \
  --manifest /outside-repository/crop-local-calibration-v1/manifest.json \
  --output /outside-repository/crop-local-calibration-v1/retrieval-summary.json
```

Retain a provenance-complete report without every repeated false-positive row:

```sh
pnpm crop-local:calibration:compact -- \
  --input /outside-repository/crop-local-calibration-v1/quality-summary.json \
  --output benchmarks/crop-local/independent-calibration-node22-2026-08-10.json
```

The independent 2026-08-10 run failed the frozen quality gate, so retrieval calibration was not
run. See [`docs/modernization/crop-local-v0-results.md`](../../docs/modernization/crop-local-v0-results.md)
for the decision and failure analysis.

Use that now-inspected corpus only for development of the supplemental item-color veto:

```sh
pnpm crop-local:item-color:develop -- \
  --manifest /outside-repository/crop-local-calibration-v1/manifest.json \
  --baseline /outside-repository/crop-local-calibration-v1/quality-summary.json \
  --output benchmarks/crop-local/item-color-development-node22-2026-08-10.json
```

The evaluator rechecks all positives and every retained baseline false positive. This is complete
for a veto-only signal because pairs rejected by the base verifier cannot be promoted. Its selected
policy is frozen in code but still requires a new source-disjoint untouched holdout. See
[`docs/architecture/0006-crop-local-item-color-experiment.md`](../../docs/architecture/0006-crop-local-item-color-experiment.md).

Build that holdout outside the repository with all three earlier corpora excluded. The holdout uses
a new style-4 generated family and seed range:

```sh
pnpm crop-local:item-color:holdout:prepare -- \
  --output /outside-repository/crop-local-item-color-holdout-v1 \
  --exclude-evidence benchmarks/crop-local/typescript-development-node22-2026-08-09.json \
  --exclude-evidence benchmarks/crop-local/typescript-locked-source-disjoint-node22-2026-08-09.json \
  --exclude-manifest /outside-repository/crop-local-calibration-v1/manifest.json \
  --commons-start-offset 6000 \
  --synthetic-seed-offset 200000

pnpm crop-local:item-color:holdout -- \
  --manifest /outside-repository/crop-local-item-color-holdout-v1/manifest.json \
  --output benchmarks/crop-local/item-color-holdout-node22-2026-08-10.json

pnpm crop-local:item-color:retrieval -- \
  --manifest /outside-repository/crop-local-item-color-holdout-v1/manifest.json \
  --output benchmarks/crop-local/item-color-retrieval-holdout-node22-2026-08-10.json
```

The 2026-08-10 single frozen-policy run passed the independent quality gate with 49.7% recall and
five reported false positives among 144,550 negatives. It does not authorize a public profile;
size, performance, large-scale retrieval, cross-runtime, schema, and approval gates remain. The
separate frozen retrieval run passed its 500-reference candidate-recall gate at 98.66% recall@50
for verifier-accepted queries, while showing that the JSON ranker still scores evidence from nearly
every reference. See
[`docs/modernization/crop-local-item-color-retrieval-results.md`](../../docs/modernization/crop-local-item-color-retrieval-results.md).

Measure the unchanged research index mechanics at deterministic 500, 1,000, and 2,000-reference
scales without reopening quality thresholds or using licensed pixels:

```sh
pnpm crop-local:item-color:retrieval:scale -- \
  --baseline benchmarks/crop-local/item-color-retrieval-scaling-full-sort-baseline-node22-2026-08-10.json \
  --output benchmarks/crop-local/item-color-retrieval-compact-postings-node22-2026-08-10.json
```

The generated descriptor corpus intentionally combines broad sub-threshold posting lists with
distinctive evidence. It measures build/load memory, JSON size, query work, candidate coverage, and
round-trip ranking exactness. It is a mechanical scaling study, not recall or product-quality
evidence.

The retained full-sort report establishes the current baseline. The companion
`item-color-retrieval-top-k-candidate-node22-2026-08-10.json` report records an exact bounded-heap
candidate that preserved rankings and index statistics but was rejected because it increased query
latency at the measured scales. The research index therefore still uses the simpler full sort.

The accepted compact-postings report records internal schema v2: three canonical delta-varint
columns for token IDs, posting lengths, and source ordinals, carried as base64 in deterministic
JSON and hydrated into fixed typed arrays. It retains schema-v1 loading and exact ranking behavior.
This improves storage and load memory; it does not make candidate formation selective.

Reproduce the rejected exact dynamic-pruning candidate against that compact baseline:

```sh
pnpm crop-local:item-color:retrieval:scale -- \
  --query-strategy exact-wand \
  --baseline benchmarks/crop-local/item-color-retrieval-compact-postings-node22-2026-08-10.json \
  --output benchmarks/crop-local/item-color-retrieval-exact-wand-candidate-node22-2026-08-10.json
```

The exact WAND path is benchmark-only. It preserved rankings and reduced fully scored references,
but failed the predeclared posting-inspection and latency gates, so the research index still uses
compact full-sort querying.

Measure exact-output implementation changes and the separately identified compact transport
experiment on deterministic procedural fixtures without reopening or tuning the holdout:

```sh
pnpm crop-local:item-color:performance -- \
  --output benchmarks/crop-local/item-color-performance.json
```

The script records hashes for the complete verbose fingerprints and all comparison decisions. When
benchmarking a candidate against a retained baseline, pass `--baseline FILE`; the report then keeps
both environments and measurements. The 40-source procedural corpus is a reproducible performance
fixture, not quality or holdout evidence.

The `verificationReuse` section isolates center crops that reach alignment verification.
It measures the first comparison with a fresh source sketch and the next comparison with
that same object. Feature descriptors and the crop are already warm. The benchmark checks
the complete evidence for equality and records its digest for comparisons across builds.
Use `arrayBufferDeltaBytes` as a process-wide estimate after garbage collection. It includes
decoded luminance and may vary with unrelated allocations.

The source cache retains five additional bytes per verified sketch pixel for local contrast,
gradient and census. That is 45 KiB for a 96 × 96 sketch and 320 KiB at the 256 × 256 limit,
plus object overhead. The weak key lets these buffers go when the sketch is unreachable.
Each candidate alignment still needs its own warped planes. Generation and pairs rejected
before alignment do not benefit from this cache.

Reproduce the recorded holdout's card slice for post-hoc stage diagnosis without materializing its
Commons sources. The command regenerates the 100 style-4 CC0 card fixtures, verifies every checksum,
reproduces the 45/300 frozen result, and evaluates all 14,850 card-layout negatives. The holdout is
already inspected and is invalid for policy selection or a new validation claim:

```sh
pnpm crop-local:card:diagnose-holdout -- \
  --holdout-report benchmarks/crop-local/item-color-holdout-node22-2026-08-10.json \
  --output benchmarks/crop-local/card-holdout-diagnostic-node22-2026-08-10.json
```

Develop the separate MTG card-recall fallback against a local `MTG-Card-Analyzer` regression
manifest. The benchmark selects every enabled uniquely identified Scryfall printing, records
metadata and encoded hashes, and leaves all Scryfall/Wizards pixels in the external checkout:

```sh
pnpm crop-local:card:develop -- \
  --manifest /outside-repository/MTG-Card-Analyzer/test/regression/fixtures/manifest.json \
  --output benchmarks/crop-local/mtg-card-development-node22-2026-08-10.json
```

The 91-source development run selected an additive three-zone geometry fallback with stronger
aligned verification. It improved recall from 200/273 to 223/273 with the same one reported match
among 12,285 negatives. This is inspected development evidence; freeze the candidate and use a
further untouched, source-disjoint, MTG-relevant corpus before any success claim. See
[`ADR 0007`](../../docs/architecture/0007-crop-local-card-recall-development.md).

Prepare the frozen 100-print MTG holdout outside the repository. The builder samples fixed Scryfall
pages across four eras, coverage-ranks candidates, excludes the development report, and refuses
duplicate card, oracle, illustration, name, or encoded-pixel identities:

```sh
pnpm crop-local:card:holdout:prepare -- \
  --output /outside-repository/crop-local-card-recall-mtg-holdout-v1 \
  --exclude-development-report benchmarks/crop-local/mtg-card-development-node22-2026-08-10.json

pnpm crop-local:card:holdout -- \
  --manifest /outside-repository/crop-local-card-recall-mtg-holdout-v1/manifest.json \
  --development-report benchmarks/crop-local/mtg-card-development-node22-2026-08-10.json \
  --output benchmarks/crop-local/mtg-card-holdout-node22-2026-08-10.json
```

The one frozen evaluation gained nine recall points (44.3% to 53.3%) and added no false positives,
but failed the full gate because normalized-capture recall was 15% against a predeclared 20% floor.
The corpus is now inspected and must not be used to select a revised policy. Scryfall/Wizards pixels
remain local-only; the report retains identity, rights notice, provenance, and encoded hashes.

### Distinguish Magic printings of a known card

The separate [reprint panel](./mtg-reprints-v1.json.gz) deliberately repeats names and
illustrations. It contains metadata and hashes for 383 English paper printings of 40 cards
across 94 sets. From [Scryfall bulk data](https://scryfall.com/docs/api/bulk-data) we
selected regular nonfoil printings with high-resolution scans, up to eight sets sharing
an illustration and two other sets with different art per card. No scan repeats by
encoded or decoded bytes. This is inspected development data, separate from the holdout.

```sh
pnpm crop-local:card:reprints -- --images /outside-repository/mtg-reprints-v1/images --output /tmp/reprints.json
```

Add `--download` to fetch missing JPEGs from Scryfall. Otherwise the run stays offline.
Changed bytes fail verification. Keep all images outside Git. Card images belong to
Wizards of the Coast and the respective artists.

Every query is compared with every original of its Oracle card, source first.
The [Node 22 report](./mtg-reprints-node22.json.gz) retains all 11,103 decisions
for candidate 3 and the interior check on every acceptance. The latter gave these
results across 383 queries per row. Ambiguous means the correct printing and at
least one other printing matched.

| Query | Correct alone | Ambiguous | Wrong only | None | Other set, same art accepted |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original (self-check) | 76 | 307 | 0 | 0 | 983 / 2,094 |
| 384 px wide JPEG, quality 80 | 107 | 250 | 15 | 11 | 721 / 2,094 |
| Simulated normalized capture | 70 | 68 | 41 | 204 | 219 / 2,094 |

Neither method accepted any of the 1,224 alternate-art pairs per row. Interior
verification removed just four same-art matches overall. The resized Lightning
Bolt from Magic 2010 matched only Magic 2011. Each of the eight resized Arcane Signet
printings with Dan Murayama Scott's illustration matched all eight sets.

### Verify printing details after alignment

```sh
pnpm crop-local:card:reprints -- --images /outside-repository/mtg-reprints-v1/images --printing --output /tmp/printing.json
```

The [printing study](./mtg-printing-node22.json.gz) reuses each transform accepted by
both candidate 3 and the interior check. It cannot recover earlier misses. The
[detail check](./printing-detail.mjs) compares strokes in the set symbol, collector
line and copyright year in the original pixels. It uses the reference frame layout
(1997, 2003 or 2015). Query identity and illustration labels are excluded from scoring.

Each region permits seven pixels of local adjustment in the 488 × 680 reference.
Measuring horizontal contrast reduces sensitivity to exposure and horizontal borders.
The check smooths the sharper reference for smaller queries. A region needs at least
85% coverage and sufficient contrast. A score below 0.45 vetoes the match. Otherwise
all measurable regions must reach 0.70 and average at least 0.84, or 0.90 for a
single region. A year alone cannot confirm a printing. Uncertain pairs abstain.

We set the thresholds on alternating Oracle groups in manifest order (20 names,
192 printings), then checked the remaining 20 names (191 printings). Both halves
had already been inspected for earlier work. The full-frame control uses the same
per-card scale, blur and color changes as the cropped capture, retaining the edges.
These synthetic queries do not measure camera performance or search across names.

| 383 queries each | Correct alone before → after | Ambiguous after | Wrong only before → after | None after |
| --- | ---: | ---: | ---: | ---: |
| Original | 76 → 382 | 1 | 0 → 0 | 0 |
| 384 px JPEG | 107 → 324 | 5 | 15 → 0 | 54 |
| Cropped capture | 70 → 29 | 0 | 41 → 1 | 353 |
| Full-frame capture | 105 → 127 | 0 | 31 → 0 | 256 |

“Correct alone” counts one accepted reference even if another pair abstained.
“None” includes abstentions. On the second 20 names, unique correct JPEG results
rose from 52 to 162 of 191. All eight same-art Arcane Signet JPEGs now matched
their own sets alone. The Magic 2010 Lightning Bolt JPEG lost its wrong match,
but geometry had already missed the true printing.

Keep the full card in view. Of 138 true cropped matches reaching this check,
93 lacked both identifying regions. A clipped Magic 2015 Swamp still matched
Magic 2013 on the symbol alone. Keeping the edges let 231 true matches reach
verification, only four without identifying regions. Of those 231, 103 still
abstained. Test real captures and request a closer view of the symbol and
collector line when evidence is weak before using this for set identification.

### Capture a card

Run `pnpm crop-local:card:scanner` and open `/card-scanner.html` on the printed
loopback URL. Open a photo or allow camera access. Keep one dark-bordered card
upright with clear margins. Use a light surface or a visible colored sleeve rim.
Inspect the outline before saving a PNG.
**Normalize lighting** applies to the preview and saved image. Leave it off to
keep the original colors. The corner inset always shows the original lighting.
The mark hint assumes a modern black border and visible collector text. The
scanner processes images locally and does not identify cards. Amber boxes flag
possible glare. Turn off flash or tilt the card slightly and retake. The boxes
stay out of the PNG. Reflections over the collector area suppress the mark hint.

The [detector](./card-camera.mjs) finds dark silhouettes on a preview, fits the
four outer edges against the original image, then uses their intersections for
projective correction. If no outline is found, the [sleeve fallback](./card-sleeve.mjs)
looks for a narrow colored rim around a dark border on all four sides. Multiple
outlines remain ambiguous. The [glare check](./card-glare.mjs) groups bright,
near-neutral patches on the original 488 × 680 rectification before tone correction.
Printed highlights can resemble glare and diffuse reflections can escape detection.

The camera requests a high-resolution stream and prefers a still photo. The working
frame is capped at 4,096 pixels on the long edge. Auto output follows the apparent
card size up to 1,600 pixels wide. Fixed outputs can enlarge a small card without
recovering lost detail.

### Evaluate real camera frames

Use [HanClinto's Sol Ring dataset](https://huggingface.co/datasets/HanClinto/solring-eval)
at revision `11f4c7ba2201dfc67df88093ed49ca8013f23b14` with Git LFS objects present.
The 307 phone frames come from 21 videos of different printings with the same art.
Frames within a video are correlated. The dataset is © 2026 HanClinto Games, LLC,
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Keep camera frames
and [Scryfall scans](./solring-references.json) outside the repository.

```sh
pnpm crop-local:card:camera -- --dataset /path/to/solring-eval --references /path/to/scans --download --output /tmp/camera.json
pnpm crop-local:card:camera -- --dataset /path/to/solring-eval --references /path/to/scans --rank-only --output /tmp/ranks.json
```

Only `--download` fetches missing scans. Both commands verify the CSV, camera
manifest and reference hashes. Ground truth uses printing UUIDs because two set
codes have since changed. The detector sees only camera pixels. All four arms use
the same 301 detected frames, with six abstentions. Median worst-corner distance
was 9.7 pixels from the dataset's SIFT estimates in 1,080 × 1,920 frames. Those
estimates use the known reference and serve as a separate diagnostic control.

The [existing comparison pipeline](./solring-camera-node22.json.gz) accepted
**zero pairs** in 25,284 comparisons. After perspective correction at 488 × 680,
one true pair missed geometry, 60 failed color and 240 failed localized detail.
The printing check never ran. Keep this failure visible when interpreting ranks.

The separate [ranking diagnostic](./solring-ranking-node22.json.gz) assumes a known
Sol Ring with its exact printing among the 21 references. It compares the aligned
regions directly at the same coordinates, averaging the three stroke correlations
with zero for missing regions. It skips candidates lacking both identifying regions
and excludes ties across a rank cutoff. No rank becomes a verified match.

| Camera treatment | Correct first | Correct in top three |
| --- | ---: | ---: |
| Detected bounding rectangle, 488 × 680 | 23 | 52 |
| Detected corners, 488 × 680 | 270 | 300 |
| Detected corners, 672 × 936 | 268 | 296 |
| Dataset corners, 488 × 680 | 265 | 301 |

Both corrected outputs sample the original phone frame directly. The larger arm
also uses larger reference scans. Perspective correction helped substantially.
The larger output showed no gain here. Of 31 first-place errors at 488 × 680,
29 involved C18 or C21 and their respective List variants.

### Test lighting and reprint marks

Use the camera inputs above and the [reprint scans](./mtg-reprints-v1.json.gz).
Pass `--download` to fetch missing reference scans into directories outside
the repository. Each command requires a new output file.

```sh
pnpm crop-local:card:camera -- --lighting --dataset /path/to/solring-eval --references /path/to/scans --output /tmp/lighting.json
node benchmarks/crop-local/mark-study.mjs --pairs /path/to/pairs --reprints /path/to/reprint-images --output /tmp/marks.json
```

The [lighting experiment](./solring-lighting-node22.json.gz) uses the detected
488 × 680 cards. It estimates channel balance from the 99th percentiles, then
adjusts luminance using the lower quartile and highlights. Gains are bounded.
Flat, very dark, already bright or transparent images pass through unchanged.
Every candidate sees the same query. All verification thresholds stay fixed.

The [mark detector](./reprint-mark.mjs) looks for a bright, tapered stamp beside
the collector line. Low contrast in the text or an ambiguous patch gives no
preference. A mark can swap only the first two untied candidates when they
share a name, illustration and modern frame, and the List collector code
identifies the original. The scanner displays mark evidence from the unmodified
corner, regardless of the lighting toggle.

| 301 detected frames | First | First with mark | True pairs passing interior | True / wrong pairs passing print check | True / wrong after mark veto |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original lighting | 270 | 299 | 0 | 0 / 0 | 0 / 0 |
| Normalized lighting | 268 | 298 | 132 | 17 / 5 | 17 / 0 |

The unmodified corner showed 32 marks, 268 blanks and one uncertain result.
It fixed 29 first-place errors without losing any correct first choices. Both
remaining errors ranked C14 above C15. Keep original lighting for ranking.

Normalization cut true color rejections from 60 to 38 and localized rejections
from 240 to 130. Of 132 true pairs passing the interior check, the printing
check abstained on 113 and rejected two. It accepted 17 correct and five
incorrect pairs across 6,020 same-art negatives. Four queries had both a
right and a wrong match, and one had only a wrong match.

After inspecting these errors we replayed a separate verification veto.
For a catalogued original/List pair it requires mark agreement on any
already accepted candidate, abstaining if unclear. It sees neither the
ranking nor the label. It removed all five false matches. Only 17 frames
had a verified result and 284 had none. These correlated videos of one
known card informed development. Test other videos, surfaces and camera
lighting before relying on the veto or treating ranks as identifications.

The [separate scan test](./mark-study-node22.json.gz) used [24 additional pairs](./mark-pairs.json.gz)
from Scryfall, with one pair per original set and no overlap in names with
the earlier 40-name corpus. We took the first eligible pairs in List UUID
order, matching English, black-bordered 2015-frame paper cards by name,
illustration and collector code. We also tested 213 modern black-bordered
negatives from the earlier corpus. The detector found all 24 marks and
reported none on the 237 unmarked scans, both on originals and after a
1.2 px Gaussian blur and RGB adjustment of `0.65 × value + 10`. These scans
do not measure performance on independent camera footage.

### Test additional camera photos

The [manifest](./real-camera-v1.json.gz) pins two external checkouts, the photos,
selected annotations and 60 Scryfall scans. Keep them outside this repository.
Use [mtgscan](https://github.com/GrimbiXcode/mtgscan/tree/84b62c6ef0436a288c58ac8d84fedff017faf420/sandbox/test-images)
at `84b62c6ef0436a288c58ac8d84fedff017faf420` (GPL-3.0 repository) and
[Visions](https://github.com/LauriHursti/visions-datasets/tree/04e9ca3a83c995a05fbc267de7f799c38036d2c3/validation)
at `04e9ca3a83c995a05fbc267de7f799c38036d2c3` (MIT, © 2020 Lauri Hursti).
Pass `--download` once for missing reference scans. Subsequent runs work offline.

```sh
pnpm crop-local:card:real -- --photos /path/to/mtgscan/sandbox/test-images --visions /path/to/visions-datasets/validation --references /path/to/references --output /tmp/real-camera.json
```

**Full cards.** The [replay](./real-camera-node22.json.gz) covers all 22 mtgscan
photos of 21 names. Filenames supply set, collector number and language. We used
same-language paper printings, excluding one placeholder. Scryfall marks 59
German references as low resolution. We scored every photo against all 60
scans at 488 × 680, using the Sol Ring policies unchanged.

| Scene | Photos | Automatic outlines | Verified, original → normalized | Outline used for verification |
| --- | ---: | ---: | ---: | --- |
| Light tabletop | 7 | 7 | 0 → 4 | Automatic |
| Sleeved, six with visible glare | 8 | 0 | 0 → 0 | Manual |
| Tight crop | 7 | 0 | 1 → 1 | Manual |

End to end, normalization raised correct verification from **0 to 4 of 22**.
For the 15 misses we estimated the card corners by hand, using the image edge
where clipped. Those diagnostics cannot count as scanner hits. Normalization
recovered Heraldic Banner but lost Fire Magic. It left four already-bright
photos unchanged. All eight sleeved cards failed the localized detail check
even with manual alignment. The final check accepted no wrong printing among
1,298 negatives per treatment, including 20 same-art alternatives.

When given the name, the detail ranking placed the correct printing first in
all eight cases with competing editions, three automatic and five manual,
under both treatments. We excluded the other 14 singleton queries. No List
printings were present. These are different cards in different settings, so
the scene groups cannot isolate a lighting effect.

**Partial views.** The scanner returned no complete outline on any of the
500 Visions photos, which include overlapping cards and clipped borders.
Visions labels text, so there is no full-card recall denominator. For the
360 Poco F1 photos, EXIF BrightnessValue was at most −5 in 80, above −5
through −3 in 210, and above −3 in 70. We kept 140 missing or constant readings
separate. These are camera metadata, not calibrated light measurements.

For a separate title test we chose 33 repeated English names from 50 Poco F1
photos. Each pair spans at least two brightness units. We rectified the supplied
text boxes to 240 × 40 and compared horizontal stroke differences in the
interior. Each dimmer title ranked its brighter counterpart first among 33
choices. The weakest lead was 0.036 for Fade into Antiquity. This test assumes
title localization and cannot distinguish editions.

### Check sleeve boundaries and glare

Repeat the command above with `--sleeves` and a new output path to reproduce
the [paired replay](./real-camera-sleeves-node22.json.gz). The default command
keeps the original detector. Both runs use the same photos, scans and verification
rules. The new run scores every flagged photo and uses manual corners only for
the seven tight crops.

| Measurement | Original | Sleeve fallback |
| --- | ---: | ---: |
| Automatic outlines, tabletop | 7/7 | 7/7 |
| Automatic outlines, sleeves | 0/8 | 8/8 |
| Outlines on tight crops or Visions partial views | 0/507 | 0/507 |
| Correct automatic verifications after lighting correction | 4/22 | 4/22 |
| Known-name first place with competing editions, automatic outlines | 3/3 | 6/6 |

The 32 sleeve corners differed from the approximate manual positions by a median
of 7 source pixels and a maximum of 26. Of 15 automatic captures, the scanner
flagged all six with labeled glare and none of the other nine. All eight sleeves
still failed localized detail verification under both treatments. The final
check accepted zero of 1,298 wrong printings per treatment, including the manual
diagnostics. Node 22 and 24 agreed.

These photos informed development. All real sleeves had green rims and little
tilt. Other colors have synthetic coverage only.

### Compare glare retakes

Run `pnpm crop-local:card:scanner` and open [capture-pair.html](./capture-pair.html)
on the printed loopback URL. Enter the set, collector number and language
(`blb/64/de` for German Pearl of Wisdom). Choose clear, colored rim or no sleeve.
Keep the same physical card, sleeve, framing and exposure for both shots. Move
the light to create a visible reflection, then move it away. Label by inspection,
even when the scanner disagrees. Repeat with the same cards in the other sleeves.
Keep each downloaded `.pair.json` outside Git. It contains both full frames,
including the background, as oriented PNGs capped at 4,096 pixels per side.

```sh
pnpm crop-local:card:pairs -- --pairs /path/to/exports --references /path/to/references --output /tmp/retakes.json
pnpm crop-local:card:pairs -- --photos /path/to/mtgscan/sandbox/test-images --references /path/to/references --output /tmp/paired-photos.json
pnpm crop-local:card:pairs -- --dataset /path/to/solring-eval --references /path/to/solring-references/normal --output /tmp/paired-contrast.json
```

Use the pinned inputs above. Local pairs use the 60-scan gallery when supplied.
Unlisted printings and runs without `--references` still report outlines, glare
and contrast. Duplicate frames invalidate the run. A recovery requires a unique
correct verification in the second view after an unsuccessful first view.
Missing outlines or scores count as unavailable. The scanner never uses manual
corners for verification. Node 22 and 24 agreed on both benchmark runs.

| Sample | Pairs | Both outlines | Recoveries after lighting correction |
| --- | ---: | ---: | ---: |
| [Pearl of Wisdom, colored rim](./paired-photos-node22.json.gz) | 1 | 1 | 0 |
| [Simulated clear film](./paired-photos-node22.json.gz) | 7 | 6 | 3 |
| [Sol Ring, low to high contrast](./paired-contrast-node22.json.gz) | 21 | 19 | 1 |

The Pearl photos share a printing. The background and angle changed, and the
physical copy is unconfirmed. Only the first triggered a warning. Both failed
localized detail verification. The simulation adds a neutral film and seam to
each tabletop photo using frozen outlines. Only the first view gets a bright
spot over the art. Six spots triggered warnings, and one pair missed both
outlines. **No physical clear-sleeve pair is in these results.**

The Sol Ring videos lack glare and sleeve labels. Per video we selected the
lowest and highest contrast frames using the supplied corners. Contrast is
`1 − P10/P90` of title and art luminance. Angle, blur and lighting also affect
it. No selected frame triggered a hotspot warning. Among 19 complete pairs the
known-name ranking improved from 17 to 18 first places. Only C19 recovered
automatic verification. No panel accepted a wrong printing in either treatment.

### Diagnose printing failures

Use the same pinned photos, videos and reference scans as above. The
[diagnostic replay](./printing-diagnostics.mjs) checks the automatic corners,
pre-print decisions and baseline stroke scores against the archived lighting
and sleeve runs. It uses the corrected 488 × 680 captures. Seven tight photos
and six video frames lacked automatic outlines and stay outside the counts.

```sh
pnpm crop-local:card:diagnose-printing -- --photos /path/to/mtgscan/sandbox/test-images --references /path/to/references --output /tmp/print-photos.json
pnpm crop-local:card:diagnose-printing -- --dataset /path/to/solring-eval --references /path/to/solring-references/normal --output /tmp/print-video.json
```

**Photos without labeled glare.** Four of nine verified. The other five
stopped before the printing check. In the worst region of each 4 × 4 grid,
9.7–61.3% of samples disagreed, above the 4% limit. Every disagreement there
had the camera at least 48 luminance levels darker than the reference across
the mapped 3 × 3 neighborhood. Four worst regions were in the bottom row.
Using the uncorrected grid or assuming perfect rectification in place of the
fitted transform still rejected all five. The observations locate the mismatch
but cannot separate illumination, print finish and scan processing.

Bypassing just this veto recovered Loan Shark. On Pearl of Wisdom, 183 of 368
lower-right samples disagreed. Even after bypassing the veto, the symbol,
collector line and year scored 0.898, 0.833 and 0.657. The year missed 0.70
and the mean missed 0.84. Smoothing both images brought the year to 0.797
and the mean to 0.884. All six photos with labeled glare also stopped at the
local veto.

**Sol Ring video.** Among the 21 higher-contrast frames, three failed color,
two failed the grid, 15 missed stroke thresholds and one verified. These videos
lack glare labels. Across all 301 detections, 130 failed the grid, 38 failed
color and one lacked a consistent transform. Of the 132 reaching the print
check, 17 verified and two contradicted the reference. All remaining 113 had
three measurable regions but missed the mean. In 50 of those, at least one
region also missed 0.70, most often the year (42).

The fitted scales of those 132 frames ranged from 0.994 to 1.018. The existing
reference smoothing activates above 1.05, so rectification to equal sizes can
hide a sharpness difference. Smoothing only the scan recovered 101 of the 113
abstentions and lost one previous hit. Smoothing only the query recovered none.
Replacing the transform only for stroke scoring recovered five and lost six.

**Controlled comparisons.** Each experiment starts from the baseline.
Smoothing applies one 3 × 3 box filter to luminance only for the final stroke
comparison. Skipping the local veto still requires geometry, color, interior
support and printing verification. All thresholds stay fixed. The [photo
report](./printing-diagnostics-photos-node22.json.gz) includes 885 wrong pairs
and the [video report](./printing-diagnostics-solring-node22.json.gz) includes
6,020. Node 22 and 24 agreed on all decisions and scores.

| Experiment | Correct photos / 15 | Correct video / 301 | Wrong video pairs | Unique correct video after mark |
| --- | ---: | ---: | ---: | ---: |
| Baseline | 4 | 17 | 5 | 17 |
| Skip local veto | 5 | 32 | 5 | 32 |
| Identity transform at stroke check | 4 | 16 | 3 | 16 |
| Smooth reference | 1 | 117 | 42 | 117 |
| Smooth camera | 0 | 0 | 0 | 0 |
| Smooth both | 4 | 128 | 46 | 128 |
| Skip local veto and smooth both | 15 | 249 | 56 | 249 |

Correct counts before the mark include ambiguous hits. No experiment accepted
a wrong photo pair. The combined test recovered 121 grid failures and 111
stroke abstentions. Of its 56 wrong video matches, 52 accompanied a correct
match and four were the only match. All confused C18 or C21 with their List
reprints. The existing mark check removed every wrong match here. It covers
only known siblings. Video frames repeat the same cards and the photo gallery
has no List pairs.

Keep these probes diagnostic. Next, test smoothing both images during stroke
comparison and compensating for local brightness differences while retaining
a veto for content changes. Recheck same-art printings without distinguishing marks,
partial cards and shared layouts on independent captures before changing policy.

The TypeScript code, profiles, persisted shapes, and retrieval index remain internal experiments.
None are exported from the package root.

Final verification is directional: call `compareCropLocalSourceToCrop(source, crop)` even when a
crop-query retrieval index found the source candidate. `match` means the aligned pixels are visually
consistent; it is not proof of item identity for template-only crops. See
[`docs/architecture/0005-crop-local-experiment-contract.md`](../../docs/architecture/0005-crop-local-experiment-contract.md).
