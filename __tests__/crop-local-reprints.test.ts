import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readReprints, scoreQuery, summarizeQueries, verifyPrinting } from '../benchmarks/crop-local/mtg-reprints.mjs';
import { sha256 } from '../benchmarks/crop-local/evidence.mjs';

describe('MTG reprint diagnostics', () => {
  it('distinguishes printing ambiguity from wrong-only matches and abstentions', () => {
    const cards = [
      { id: 'target', illustration_id: 'A' },
      { id: 'reprint', illustration_id: 'A' },
      { id: 'variant', illustration_id: 'B' },
    ];
    const query = (matches: string[]) => scoreQuery(cards, cards[0], ({ id }: { id: string }) => ({
      status: matches.includes(id) ? 'match' : 'insufficient-evidence',
      support: matches.includes(id) && id === 'reprint' ? { status: 'no-match' } : undefined,
    }));
    const queries = [query(['target']), query(['target', 'reprint']), query(['variant']), query([])];
    const before = summarizeQueries(queries, 'status');
    expect(before.outcomes).toEqual({ uniqueCorrect: 1, ambiguous: 1, wrongOnly: 1, noMatch: 1 });
    expect(before.pairs.sameArt).toEqual({ match: 1, 'no-match': 0, 'insufficient-evidence': 3 });
    expect(before.pairs.otherArt.match).toBe(1);
    expect(summarizeQueries(queries, 'checked').outcomes)
      .toEqual({ uniqueCorrect: 2, ambiguous: 0, wrongOnly: 1, noMatch: 1 });
  });

  it('rejects a replaced scan even at the same length', () => {
    const bytes = Buffer.from('original');
    const card = { bytes: bytes.length, sha256: sha256(bytes) };
    expect(verifyPrinting(card, bytes)).toBe(bytes);
    expect(() => verifyPrinting(card, Buffer.from('replaced'))).toThrow('checksum mismatch');
  });

  it('covers every directed competitor once per query with no duplicate scans or sets per card', async () => {
    const { cards, manifestSha256 } = await readReprints();
    const archive = await readFile('benchmarks/crop-local/mtg-reprints-node22.json.gz');
    const report = JSON.parse(gunzipSync(archive).toString());
    expect(report.manifestSha256).toBe(manifestSha256);
    expect(cards).toHaveLength(383);
    for (const field of ['id', 'sha256']) {
      expect(new Set(cards.map((card: Record<string, string>) => card[field])).size).toBe(cards.length);
    }
    const byName = Object.groupBy(cards as Record<string, string>[], card => card.oracle_id);
    expect(Object.keys(byName)).toHaveLength(40);
    for (const group of Object.values(byName)) {
      expect(new Set(group.map(card => card.set)).size).toBe(group.length);
      expect(new Set(group.map(card => card.illustration_id)).size).toBeGreaterThan(1);
    }
    for (const mode of ['original', 'jpeg', 'capture']) {
      const queries = report.queries[mode];
      const expected = Object.values(byName).flatMap(group => group.map(target => [
        target.id, group.map(card => card.id),
      ]));
      expect(queries.map(({ id, scores }: { id: string; scores: { id: string }[] }) =>
        [id, scores.map(s => s.id)])).toEqual(expected);
      expect(summarizeQueries(queries, 'status')).toEqual(report.summary[mode].candidate3);
      expect(summarizeQueries(queries, 'checked')).toEqual(report.summary[mode].interior);
    }
  });
});
