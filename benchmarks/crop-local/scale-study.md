# Document scales and alignment verification

**Keep the interior check for development. Keep the higher-resolution retry
optional for callers with pixels.** The retry recovered 42 of 43 document
misses but also ran on 45,512 of 45,575 document-related negatives. That
cost makes it a poor default for collection search.

## Where the second scale helped

We reused the [candidate 3 evaluation](./candidate3-evaluation.md), including
91 documents and both synthetic styles. The comparison policy, six-level
feature pyramid and filtered verification grids stayed fixed. The second
scale doubles the long-edge cap from 768 to 1,536 pixels without upscaling.

| Document crops | 768 | 1,536 | Split budget | Retry |
| --- | ---: | ---: | ---: | ---: |
| Style 5 (183) | 164 | 181 | 180 | 182 |
| Style 6 (90) | 66 | 90 | 89 | 90 |
| Total (273) | 230 | 271 | 269 | 272 |
| Eight pages from the repeated publication (24) | 3 | 24 | 24 | 24 |
| Additional title families (153) | 137 | 152 | 151 | 153 |
| Separate 1.25× resize (91) | 79 | 84 | 84 | 88 |

The publication and family rows are subsets. The two single-scale controls
use up to 128 features each. The split reserves 64 per scale, each in its
own coordinates. Small inputs reuse one 128-feature view. The retry can use
128 features at each scale, which requires retaining pixels or extra features.
Both two-scale arms try the higher resolution only after a geometry miss.
Neither retries a verification failure or an insufficient-evidence decision.

All three alternatives gained 42 ordinary crops. Higher resolution alone
lost one previous match, the split lost three and the retry lost none.
The remaining retry miss was a severe crop of Commons 50122919 with too few
candidate matches. On the resized panel the retry gained nine and lost none.

## When geometry is misleading

The [interior check](./weak-alignment.mjs) uses the existing 96-pixel filtered
luminance grid. It maps source samples through the accepted alignment, skips
the outer eighth of the crop and compares the change in horizontal contrast
between rows two samples apart. This four-corner difference cancels uniform
paper tone and horizontal or vertical lines. Each quadrant needs 16 samples
and a root mean square signal of at least 4 on both sides. Two quadrants must
reach a normalized dot product of 0.35. With fewer than two measurable
quadrants the check returns insufficient evidence.

- Different Voynich pages matched with two inliers at 768 and **five** at
  1,536. Checking only two-inlier matches missed the higher-resolution error.
  Checking every acceptance rejected the pair in all four arms.
- On the original scale the check kept all 2,695 ordinary and 1,018 resized
  true matches, including all 155 two-inlier matches. It also kept all true
  matches in the three document alternatives. These are inspected examples.
- Two [controlled panels](../../__tests__/crop-local-scales.test.ts) each use six
  generated pages with a common border and different simulated print.
  Candidate 3 accepted all 30 different-page pairs with strong geometry.
  An initial gradient check rejected 15 shifted-row pairs but missed all 15
  fixed-row pairs. After inspecting this failure we switched to the four-corner
  difference. It rejected all 30 and kept all 12 self-comparisons.

We rescored all 45,575 within-style negatives involving a document, including
2,265 document pairs. Both sides used the same experimental strategy even
in cross-domain comparisons. Two labeled negatives matched in each arm before
interior verification. Only the likely duplicate handwritten page remained
afterwards. Outside those panels only the four previously accepted negatives
could change under a veto. All four still matched. The raw count therefore
fell from six to five in 433,818 negatives. All five were previously flagged
as likely copies. We retained their original labels.

## Cost and next decision

| Node 22 generation p50 / p95 in ms | 768 | 1,536 | Split budget |
| --- | ---: | ---: | ---: |
| Style 5 (305 views) | 249 / 692 | 342 / 1,068 | 484 / 1,576 |
| Style 6 (150 views) | 185 / 477 | 331 / 1,379 | 485 / 1,751 |

The document-only runs timed five views per source, including feature
extraction and filtered sketch preparation. The split also includes selecting
the two quotas. Decode, comparison and packing are excluded. The experiment
prepares both scales to compare them on identical pixels. Retry counts describe
which decisions needed a second comparison. These local timings overlapped
other checks and cannot establish release performance.

A [faster feature pass](./README.md#measure-feature-extraction) preserved
fingerprints on all 455 document views at both caps. The second comparison
still runs on nearly every negative. Next, measure the total retry cost and
test real forms with aligned text and small field changes before freezing a
policy for a [new holdout](./README.md#criteria-for-another-holdout).

[Run the study](./README.md#test-document-scales-and-weak-alignments) or inspect
the [Node 22 reports](./scale-study-node22.json.gz). The reports combine
disjoint comparison batches with document-only generation timings. They
record the prior report checksum, source IDs, individual scores, panel counts
and all negative matches before the veto. `match`, `weakOnly` and `all`
count acceptances before the check, after checking two-inlier matches and
after checking every match. `support.status` holds the interior decision.
