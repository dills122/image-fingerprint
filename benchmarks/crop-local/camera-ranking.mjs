import { strokeCorrelation, verifyPrintingDetail } from './printing-detail.mjs';
import { preferMarkedPrinting } from './reprint-mark.mjs';

// A tie crossing the cutoff does not earn credit from manifest ordering.
const top = (ranked, k) => ranked.slice(0, k).filter(item => item.score > (ranked[k]?.score ?? -Infinity));

// Title boxes come from the Visions annotations. This diagnostic assumes
// localization and compares shapes only, without OCR or any set inference.
export const rankTitles = (references, query) => {
  const pose = { scale: 1, translationX: 0, translationY: 0 };
  const ranked = [];
  for (const [name, source] of references) {
    const score = strokeCorrelation(source, query, pose, [10, 8, source.width - 10, source.height - 8]);
    if (score !== null) ranked.push({ name, score });
  }
  ranked.sort((a, b) => b.score - a.score);
  return { first: top(ranked, 1)[0]?.name ?? null, topThree: top(ranked, 3).map(row => row.name), ranked };
};

// Separate diagnostic for a known card. All candidates share the estimated
// pose. Never promote a rank into a match or use the labeled answer in scoring.
export const rankPrintings = (cards, views, query, mark) => {
  const pose = { scale: 1, translationX: 0, translationY: 0 };
  const ranked = [];
  for (const card of cards) {
    const { symbol, collector, year } = verifyPrintingDetail(views.get(card.id), query, pose, card.frame);
    if (symbol === null && collector === null) continue;
    const score = ((symbol ?? 0) + (collector ?? 0) + (year ?? 0)) / 3;
    ranked.push({ card, score });
  }
  ranked.sort((a, b) => b.score - a.score);
  const first = top(ranked, 1)[0]?.card;
  const result = { first: first?.id ?? null, topThree: top(ranked, 3).map(item => item.card.id) };
  if (mark) {
    const second = top(ranked, 2)[1]?.card;
    result.withMark = preferMarkedPrinting(first, second, mark)?.id ?? null;
    result.mark = mark;
  }
  return result;
};
