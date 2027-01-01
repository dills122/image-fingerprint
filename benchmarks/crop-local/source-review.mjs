// Title similarity is a review hint. It cannot establish visual equivalence.
const titleStem = title => title.normalize('NFC').toLowerCase()
  .replace(/^file:/u, '').replace(/\.[a-z0-9]+$/u, '').replaceAll('_', ' ')
  .replace(/\([^()]*\bcropped\b[^()]*\)|\bcropped\b/gu, '')
  .replace(/\s+/gu, ' ').trim();

export const commonsFamily = title => titleStem(title)
  .replace(/(?:[\s.,-]+(?:img|page|p|f|folio)\.?\s*|[\s-]+)\d+[rv]?$/u, '')
  .trim() || titleStem(title);

export const reviewSources = images => {
  const families = new Map();
  const stems = new Map();
  const possibleCopies = [];
  for (const image of images) {
    if (image.sourceType !== 'wikimedia-commons') continue;
    const family = commonsFamily(image.title);
    families.set(family, (families.get(family) ?? 0) + 1);
    const stem = titleStem(image.title);
    const previous = stems.get(stem) ?? [];
    for (const id of previous) possibleCopies.push([id, image.id]);
    previous.push(image.id);
    stems.set(stem, previous);
  }
  return {
    repeatedFamilies: [...families].filter(([, count]) => count > 1)
      .sort((a, b) => b[1] - a[1]).map(([family, count]) => ({ family, count })),
    possibleCopies,
  };
};
