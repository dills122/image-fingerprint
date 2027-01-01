// The List has a small white stamp left of the collector line. Coordinates
// below are for a rectified, upright 488 x 680 modern black-bordered card.
export const markPolicy = Object.freeze({
  minimumTextContrast: 40, maximumBackground: 80,
  blankContrast: 16, minimumMarkContrast: 40, minimumCorrelation: 0.70,
});

// A light crown, broad center and tapering stem. Search a small range of
// offsets because neither the stamp nor the detected edges are perfectly fixed.
const stencil = [];
for (let y = -9; y <= 10; y += 1) {
  const radius = y < -6 ? 1 : y < -2 ? 4 : y <= 0 ? 6 : Math.max(1, 6 - y);
  for (let x = -8; x <= 7; x += 1) {
    const weight = Math.abs(x) > radius ? 0 : y < -2 ? 0.5 : 1;
    stencil.push({ x, y, weight });
  }
}
const mean = stencil.reduce((sum, p) => sum + p.weight, 0) / stencil.length;
const energy = stencil.reduce((sum, p) => sum + (p.weight - mean) ** 2, 0);

const bestCorrelation = gray => {
  let best = 0;
  for (let y = 635; y <= 655; y += 1) {
    for (let x = 14; x <= 24; x += 1) {
      let sum = 0, square = 0, dot = 0;
      for (const p of stencil) {
        const v = gray(x + p.x, y + p.y);
        sum += v;
        square += v * v;
        dot += (p.weight - mean) * v;
      }
      const variance = square - sum ** 2 / stencil.length;
      if (variance > 0) best = Math.max(best, dot / Math.sqrt(energy * variance));
    }
  }
  return best;
};

export const detectReprintMark = ({ data, width, height }) => {
  const unknown = { status: 'unknown' };
  if (width !== 488 || height !== 680 || data.length !== width * height * 4) return unknown;
  for (let y = 626; y < 666; y += 1) {
    for (let x = 6; x < 82; x += 1) {
      if (data[(y * width + x) * 4 + 3] !== 255) return unknown;
    }
  }
  const gray = (x, y) => {
    const i = (y * width + x) * 4;
    return (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
  };
  const region = (left, top, right, bottom, high) => {
    const values = [];
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) values.push(gray(x, y));
    }
    values.sort((a, b) => a - b);
    const background = values[Math.floor(0.2 * values.length)];
    return { background, contrast: values[Math.floor(high * values.length)] - background };
  };
  const text = region(32, 628, 82, 666, 0.96);
  const patch = region(10, 630, 24, 661, 0.94);
  if (text.contrast < markPolicy.minimumTextContrast || patch.background > markPolicy.maximumBackground) return unknown;
  if (patch.contrast <= markPolicy.blankContrast) return { status: 'absent' };
  if (patch.contrast < markPolicy.minimumMarkContrast) return unknown;
  const correlation = bestCorrelation(gray);
  return { status: correlation >= markPolicy.minimumCorrelation ? 'present' : 'unknown', correlation };
};

const siblings = (first, second) => {
  if (!first || !second || first.frame !== '2015' || second.frame !== '2015'
      || first.name !== second.name || !first.illustration_id || first.illustration_id !== second.illustration_id) {
    return false;
  }
  const [copy, original] = first.set === 'plst' ? [first, second] : [second, first];
  return copy.set === 'plst' && original.set !== 'plst'
    && copy.collector === original.set.toUpperCase() + '-' + original.collector;
};

// Only reorder a known original/List pair at the head of a shortlist.
export const preferMarkedPrinting = (first, second, mark) => {
  if (!siblings(first, second) || !['present', 'absent'].includes(mark.status)) return first;
  return (first.set === 'plst') === (mark.status === 'present') ? first : second;
};

// Separate post-hoc diagnostic. Require agreement only for catalogued pairs.
// Use the observed stamp alone, never the rank or the labeled answer. The
// verifier must already have accepted the printing before this can veto it.
export const checkMarkedPairs = (rows, cards) => {
  const expected = new Map();
  for (const card of cards) {
    if (cards.some(other => siblings(card, other))) {
      expected.set(card.id, card.set === 'plst' ? 'present' : 'absent');
    }
  }
  return rows.map(({ ranks, scores }) => ({
    scores: scores.map(({ id, kind, checked, detail }) => {
      let marked = checked === 'match' ? detail?.status ?? 'insufficient-evidence' : checked;
      if (marked === 'match' && expected.has(id)) {
        if (ranks.mark.status === 'unknown') marked = 'insufficient-evidence';
        else if (ranks.mark.status !== expected.get(id)) marked = 'no-match';
      }
      return { id, kind, marked };
    }),
  }));
};
