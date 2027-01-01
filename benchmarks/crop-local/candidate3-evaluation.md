# Candidate 3 across five domains

**Keep the localized check for development. Focus next on document geometry.**
Candidate 3 recovered 102 additional true crops from the 249 verified Commons
sources without losing a candidate 2 match there. It accepted no synthetic
negatives. Different pages of one manuscript still fooled the fallback.
These are inspected, unevenly sampled sources. Stable promotion remains blocked.

## True crops

The [runner](./evaluate-candidate3.mjs) uses the [previous study’s](./fine-detail.md)
filtered luminance and color, the 96-pixel luminance check and the original
768-pixel feature cap. There was no retuning. Counts combine styles 5 and 6.
Center, asymmetric and severe crops each contribute one trial per source.
The last column measures a separate 1.25× cubic resize of the asymmetric crop.

| Archive label | Sources (5 + 6) | Candidate 2 | Candidate 3 | Resized, candidate 3 |
| --- | ---: | ---: | ---: | ---: |
| Photograph | 39 + 54 | 217/279 | 251/279 | 89/93 |
| Portrait | 31 + 34 | 166/195 | 184/195 | 63/65 |
| Document | 61 + 30 | 180/273 | 230/273 | 79/91 |
| Screenshot | 200 + 200 | 349/1,200 | 1,154/1,200 | 400/400 |
| Card | 200 + 200 | 467/1,200 | 876/1,200 | 387/400 |
| Total | 531 + 518 | 1,379/3,147 | 2,695/3,147 | 1,018/1,049 |

The Commons labels include paintings, prints and scans. Visual review identified
subsets of 35 photographic scenes (84 → 102 of 105 crops) and 31 photographic
portraits or groups (82 → 87 of 93). These subsets overlap the table.

The 51 documents from additional title families improved from 106 to 137 of 153.
The 35 previously tested documents reproduced 62 → 80 of 105. Five more documents
came from prior failure cases. Across all three groups, eight pages of the 27th
CPSU Congress publication yielded only 3/24 and accounted for 21 of 43 document
misses. This publication supplied 153/200 documents in the original style 6 run.

## Negative pairs

All 15 within- and cross-domain panels ran separately in each style, in archive
order. Cards and screenshots include all three pair variants. Every other panel
uses original against original. Counts keep the archive labels.

| Panel | Pairs | Candidate 2 | Filtered alone | Candidate 3 |
| --- | ---: | ---: | ---: | ---: |
| Card pairs | 119,400 | 4 | 53 | 0 |
| Screenshot pairs | 119,400 | 0 | 0 | 0 |
| Card and screenshot | 80,000 | 0 | 0 | 0 |
| Photograph pairs | 2,172 | 2 | 2 | 2 |
| Portrait pairs | 1,026 | 3 | 3 | 2 |
| Document pairs | 2,265 | 2 | 2 | 2 |
| Other cross-domain | 109,555 | 0 | 0 | 0 |
| Total | 433,818 | 11 | 60 | 6 |

The localized check rejected all 53 card errors and two different portraits
with a common measurement strip. All six remaining matches also matched
candidate 2. Visual review found five likely copies among them, two pairs of
landscape reproductions, two cropped portraits and two scans of the same
handwritten page. Excluding only those five pairs leaves **1/433,813** for
candidate 3 and **6/433,813** for candidate 2. This sensitivity check depends
on visual judgment. Pairs share sources and include known failures by design.

The remaining error was Voynich pages 115 and 95 (Commons 7981592 and 7981872).
The fallback accepted two geometric inliers. The worst zone had only 1.32%
contradictions against the 4% veto threshold. A blanket veto on two-inlier
matches would also discard 138 true crops, including 15 document crops, plus
17 resized crops. Test independent detail support for weak alignments first.

All 82 Commons misses ended with too few candidate matches (59) or inconsistent
geometry (23). Test a second feature scale on the repeated publication and the
additional families with the same feature budget. Measure cost and replay the
negative panels before changing the cap. Portable filtering, cross-runtime
agreement, Node 22 costs and a [fresh holdout](./README.md#criteria-for-another-holdout)
are still outstanding.

## Scope and reproduction

- The original manifests were unavailable. We reused 35 verified documents
  and selected 237 more archived CC0 or public-domain files, including all
  nine prior Commons error pairs. Selection favored photographic titles and
  additional document families. For documents we took one per new 18-character
  prefix of `commonsFamily` after collapsing numbers, punctuation and whitespace.
  This is a diversity heuristic. We excluded 23 files with changed checksums.
- All 800 generated images and 249 of 1,200 archived Commons images passed
  byte length and SHA-256 checks. Both template sets are complete. Panels
  involving Commons cover only the selected and verified files. Seven prior
  Commons errors were reproducible from the archived bytes. Separately, both
  candidates matched the two other pairs using current thumbnails of a
  landscape and a book cover. Those probes never enter the tables.
- Candidate 2 positives were recomputed. Its negative counts use the complete
  archived match lists in `candidate2-development-cached` and `holdout-v2`,
  restricted to the same ordered pairs. Candidate 3 scored every pair.
  We combined disjoint batches of synthetic and Commons comparisons and
  checked the expected pair counts for each panel. Neither positives nor
  negatives returned insufficient evidence for candidate 3.
- [Run the evaluation](./README.md#evaluate-candidate-3-across-domains) with
  exactly the Commons IDs listed under each style’s `sourceIds` in the
  [Node 24 reports](./candidate3-evaluation-node24.json.gz). The reports retain
  per-crop decisions, negative matches and vetoes. The separate `review`
  section lists the visual subsets, likely copies, exclusions and changed-file
  probes. The [archives](./evidence/) supply titles, licenses and source hashes.
  No images or preview fingerprints are included.
