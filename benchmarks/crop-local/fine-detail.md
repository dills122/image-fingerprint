# Candidate 3 development study

**Carry forward the localized check on the filtered 96-pixel luminance grid.**
It rejected all 53 false matches from filtering alone on 59,700 style 5 card
negatives and kept 2,030 of 2,036 true synthetic matches. The larger grids lost
more true matches and require additional storage. These are inspected development
images. The public preview and its persisted bytes remain unchanged.

## What changed

The [previous study](./verification-study.md) found that filtering luminance and color
before verification helped screenshots but let different cards with the same layout
pass. An average over the whole overlap can hide a different title, badge or region.
This [benchmark](./fine-detail.mjs) adds one check after a filtered primary or fallback
match, with no retry. It preserves every prior miss and insufficient-evidence decision.

1. Project each source sample center into the crop using the accepted transform.
   Skip points without a complete 3×3 crop neighborhood.
2. Count a contradiction if any channel is at least 48 levels outside the neighborhood’s
   range. This tolerates an edge moving by one grid cell.
3. Divide the crop into 4×4 zones. Reject the match if more than 4% of samples in any
   zone with at least 16 samples contradict. With no supported zone, leave the match
   unchanged. These are exploratory settings.

The control reuses filtered 8-bit luminance. The two finer grids use a 120-pixel
long edge and either 4-bit luminance or 8-bit RGB. Neither changes feature extraction.
All three use the same veto and candidate 2 comparison thresholds.

## Results

Positive rows count accepted true crops. Negative rows count false matches.
The 1.25× resize follows the asymmetric crop and stays separate from the three original
transforms. The larger card panel uses the [calibration protocol](./calibration-corpus.mjs)
with three views per unordered pair of sources, original to original, original to
asymmetric, and asymmetric to asymmetric.

| Pairs | Candidate 2 | Filtered | Existing grid | Fine gray | Fine RGB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Style 5 screenshots (600) | 254 | 560 | 555 | 547 | 544 |
| Style 6 screenshots (600) | 95 | 599 | 599 | 599 | 599 |
| Style 5 cards (600) | 275 | 373 | 372 | 355 | 355 |
| Style 6 cards (600) | 192 | 504 | 504 | 500 | 500 |
| Synthetic total (2,400) | 816 | 2,036 | 2,030 | 2,001 | 1,998 |
| Resized synthetic (800) | 282 | 787 | 787 | 786 | 786 |
| Recovered documents (105) | 62 | 80 | 80 | 80 | 80 |
| Style 5 card negatives (59,700) | 4 | 53 | 0 | 1 | 0 |
| Known card errors (1,007) | 4 | 51 | 0 | 1 | 0 |
| Resized full-card challenge (521) | 0 | 34 | 0 | 0 | 0 |
| Severe card challenge (521) | 3 | 7 | 0 | 0 | 0 |

The existing grid also rejected all false matches on the four other challenge views.
These panels overlap. The other three synthetic domains/styles used the previous
deterministic negative samples (5,637 pairs in total). All arms rejected those pairs
and all 319 available document negatives. Shared sources, repeated templates and only
35 recovered documents limit generalization.

All six true crops lost versus filtering alone were severe style 5 crops. Three had
matched candidate 2. In a diagnostic replay of those six, substituting the known crop
offset and scale for the fitted transform cleared all six vetoes. Check alignment
error before relaxing the veto. Ground-truth coordinates never enter scored decisions.

## Reproduction and next decision

Use the [diagnostic commands](./README.md#test-candidate-3-on-aligned-detail) with
`--detail` for each style and domain. Include `--all-negatives` for style 5 cards.
The [six reports](./fine-detail-node24.json.gz) record the exact source IDs, vetoes,
false matches and paired changes relative to candidate 2. The full card negatives were
evaluated in six disjoint batches using the same pair iterator and comparator. The
document runs use the original 768-pixel feature cap.

On both screenshot sets, median packed JSON size was 27,541 bytes. Adding base64url
samples would bring the estimates to 36,181 bytes for finer gray and 79,381 for RGB,
before metadata. The existing grid adds no payload. Filtering still changes pixel
values and requires a separate profile before storing or exchanging fingerprints.

Next, test the existing-grid check on photographs, portraits, distinct document
families and complete remaining negative panels. Establish portable filtering,
cross-runtime agreement and Node 22 cost before freezing a policy for a
[fresh holdout](./README.md#criteria-for-another-holdout).
