# Crop-Local candidate 3 investigation

**Keep candidate 3 in development.** Filtering both verification sketches recovered 1,220 of
candidate 2’s 1,584 missed synthetic crops without losing a previous match. It also
accepted 51 known style 5 card negatives. Even if every other card negative were
rejected, 51/59,700 (0.085%) exceeds the 0.01% limit. This rules out replacing the
sketches unconditionally.

## What failed

The [runner](./verification-study.mjs) reused the inspected sources, crops, feature
profile and candidate 2 comparison policy. Its baseline reproduced all four archived
synthetic true-positive counts. For each miss, `primaryMiss` records the first rejection
and `lastMiss` the last attempted reason. A failed fallback preserves the primary status.
All counts below include insufficient evidence in the denominator.

- **Screenshots.** Style 6 found 0/200 center, 0/200 asymmetric and 95/200 severe crops.
  Of the 505 misses, 354 initially lacked a consistent transform. Only one still failed
  there after fallback. Every center crop failed color verification. On asymmetric crops,
  186 failed the sparse luminance contradiction check. On style 5, color rejected 268
  of the 346 misses.
- **Cards.** On style 6, color rejected 321 of 408 misses. On style 5, 142 of 325 misses
  lacked a consistent transform, including 82 severe crops. Changing verification alone
  leaves much of the severe-crop problem unresolved.
- **Documents.** In the recovered style 6 sample, 20 of 31 misses had too few descriptor
  matches. Seven pages from *The documents. 27th Congress of the CPSU* accounted for 19
  of those 20. The full archive contains 153 pages from this family.

## Change one signal at a time

The preview samples a few pixels around each grid point. To test sensitivity to that
sampling, the probe downsamples RGBA over white with Sharp’s cubic filter before computing
color differences or luminance. It keeps both grid sizes, descriptors and thresholds fixed.
Both sides use the same treatment. Modified fingerprints stay in memory.

Each row covers 200 sources and three original crops per source. The last column is a
separate test of 200 asymmetric crops resized 1.25×. Counts are true matches.

| Style and domain | Baseline | Color only | Luminance only | Both | Resized, baseline → both |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5 screenshots | 254 | 521 | 291 | 560 | 102 → 200 |
| 6 screenshots | 95 | 412 | 87 | 599 | 0 → 200 |
| 5 cards | 275 | 366 | 282 | 373 | 102 → 187 |
| 6 cards | 192 | 502 | 197 | 504 | 78 → 200 |

The two signals interact. On style 6 asymmetric screenshots, color alone recovered 12,
luminance alone recovered none and both together recovered 199. The experiment changes
the filter and the order of pixel conversion, so it cannot identify a unique kernel.

### Shared-template negatives

The runner selects a reproducible sample when the first byte of SHA-256 of
`leftId:variant/rightId:variant` is below 8. It separately replays all 1,007 unique
archived style 5 card errors from the two policies. The panels overlap by 44 pairs.
Do not sum them or estimate deployment precision from these development samples.

| Labeled negatives | Pairs | Baseline | Color only | Luminance only | Both |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5 screenshots | 1,894 | 0 | 0 | 0 | 0 |
| 6 screenshots | 1,885 | 0 | 0 | 0 | 0 |
| 5 cards | 1,913 | 0 | 3 | 0 | 3 |
| 6 cards | 1,858 | 0 | 0 | 0 | 0 |
| Known card errors | 1,007 | 4 | 50 | 4 | 51 |

All 51 false matches involved equal-sized views. To test whether an equal-size guard
would suffice, the follow-up compared the original left card with six views of the
right card for each of the 521 distinct confused card pairs.

| Right view | Original | Original resized | Center | Asymmetric | Asymmetric resized | Severe |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline false matches | 1 | 0 | 0 | 0 | 0 | 3 |
| Both filtered | 48 | 34 | 0 | 1 | 2 | 7 |

All 48 original-view errors passed the primary check with 39–56 inliers. All 34
resized-original errors passed the fallback. Neither an equal-size guard nor a stricter
fallback alone addresses both failure paths.

### Document resolution

The original manifests were unavailable. Of 24 evenly spaced archived documents per
style, 23 and 12 could be recovered with matching byte lengths and SHA-256. This small,
availability-biased subset cannot estimate full document recall. The document-only
probe raises the feature image cap from 768 to 2,048 pixels while keeping 128 features.

| Document crops | Baseline | Both | Higher cap only | Higher cap and both |
| --- | ---: | ---: | ---: | ---: |
| Style 5, original transforms (69) | 57 | 64 | 61 | 68 |
| Style 6, original transforms (36) | 5 | 16 | 9 | 36 |
| Style 5, resized (23) | 22 | 23 | 19 | 22 |
| Style 6, resized (12) | 1 | 5 | 0 | 12 |

All arms rejected all 253 and 66 within-style document negatives. On style 6,
fingerprint generation p95 rose from 477 to 1,734 ms across 60 views, excluding
decode and sketch replacement. Concurrent local runs on Node 24 make these
diagnostic timings. The [release gates](./README.md#criteria-for-another-holdout)
require separate Node 22 measurements.

## Next experiment

1. Test filtered alignment with a second check for localized color or texture differences
   at finer resolution. Keep the existing contradiction veto as a control. Compare every
   new acceptance against both card panels, including resized views. Require the known
   false matches to fall back to baseline or better while retaining screenshot gains.
2. For documents with too few matches, try a second feature scale where the caller
   retains pixels. For stored fingerprints, test reserving part of the feature budget
   for that scale at generation time. Measure cost on distinct publication families
   before considering a higher default cap.
3. Before freezing a policy, rerun the full inspected mix including photos, portraits,
   cross-domain negatives and both complete template sets. Review false matches and
   check packed size, generation cost and portable exactness. Reserve fresh sources
   for a single evaluation after the policy is frozen.

[Run the study](./README.md#diagnose-candidate-2-and-test-verification-changes) or
inspect the [six reports](./verification-study-node24.json.gz) with `gzip -dc`.
The reports retain source IDs, archive references, missed IDs, paired gains and losses,
false matches and environment details. No pixels are included.
