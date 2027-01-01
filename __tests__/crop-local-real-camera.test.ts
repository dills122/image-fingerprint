import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { rankPrintings, rankTitles } from '../benchmarks/crop-local/camera-ranking.mjs';
import {
  cameraPose, cameraSummary, exposureGroup, readCameraManifest, readCameraPhoto, titleCorners,
} from '../benchmarks/crop-local/real-camera.mjs';

const report = async () => JSON.parse(gunzipSync(
  await readFile('benchmarks/crop-local/real-camera-node22.json.gz'),
).toString());

describe('Independent camera photos', () => {
  it('keeps detector hits separate from diagnostic corner annotations', () => {
    const corners = [{ x: 1, y: 2 }, { x: 5, y: 2 }, { x: 5, y: 7 }, { x: 1, y: 7 }];
    expect(cameraPose({ corners }, Array(8).fill(0))).toEqual({ source: 'detected', corners });
    expect(cameraPose({}, [1, 2, 5, 2, 5, 7, 1, 7])).toEqual({ source: 'manual', corners });
    expect(cameraPose({})).toBeNull();
  });

  it('checks image bytes before decoding', async () => {
    await expect(readCameraPhoto('.', { file: 'package.json', sha256: 'invalid' })).rejects.toThrow('photo mismatch');
  });

  it('reads title boxes with rotated vertex order, retaining punctuation and rejecting incorrect labels', () => {
    const a = titleCorners('100,21,1,20,2,2,101,3,A, B', 'A, B');
    expect(a).toEqual([{ x: 2, y: 2 }, { x: 101, y: 3 }, { x: 100, y: 21 }, { x: 1, y: 20 }]);
    expect(titleCorners('1,20,2,2,101,3,100,21,A, B', 'A, B')).toEqual(a);
    expect(() => titleCorners('1,20,2,2,101,3,100,21,A', 'B')).toThrow();
    expect(() => titleCorners('1,20,2,2,101,3,X,21,A', 'A')).toThrow();
  });

  it('keeps missing and noncomparable exposure metadata outside the brightness groups', () => {
    const camera = 'Poco F1';
    expect(exposureGroup({ camera, bv: null })).toBe('unknown');
    expect(exposureGroup({ camera: 'COL-L29', bv: 0 })).toBe('unknown');
    expect(exposureGroup({ camera, bv: -5 })).toBe('low');
    expect(exposureGroup({ camera, bv: -3 })).toBe('middle');
    expect(exposureGroup({ camera, bv: -2 })).toBe('high');
  });

  it('does not break tied title or printing ranks using the catalog order', () => {
    const plane = (width: number, height: number) => ({
      width, height, data: Uint8Array.from({ length: width * height }, (_, i) => (i * 29) % 251),
    });
    const title = plane(240, 40);
    const ranks = rankTitles(new Map([['A', title], ['B', title]]), title);
    expect(ranks.first).toBeNull();
    expect(ranks.topThree).toHaveLength(2);
    const card = plane(488, 680);
    const views = new Map([['A', card], ['B', card]]);
    const cards = Array.from(views.keys(), id => ({ id, frame: '2015' }));
    const tie = rankPrintings(cards, views, card, { status: 'present' });
    expect(tie).toMatchObject({ first: null, withMark: null, topThree: ['A', 'B'] });
  });

  it('pairs both lighting treatments across every candidate without crediting singleton ranks', async () => {
    const { cards, photos, manifestSha256 } = await readCameraManifest();
    const result = await report();
    expect(result.manifestSha256).toBe(manifestSha256);
    const ids = cards.map((c: { id: string }) => c.id);
    expect(new Set(ids).size).toBe(60);
    expect(new Set(cards.map((c: { name: string }) => c.name)).size).toBe(21);
    expect(photos).toHaveLength(22);
    expect(result.frames).toHaveLength(photos.length);
    for (const mode of ['original', 'normalized']) {
      const rows = result.queries[mode];
      expect(rows).toHaveLength(photos.length);
      for (const [i, row] of rows.entries()) {
        const photo = photos[i];
        const frame = result.frames[i];
        expect([row.id, row.file, frame.file]).toEqual([photo.id, photo.file, photo.file]);
        expect(row.source).toBe(cameraPose(frame.detection, photo.manual).source);
        expect(row.scores.map((s: { id: string }) => s.id)).toEqual(ids);
        const target = cards[ids.indexOf(photo.id)];
        expect(row.scores.map((s: { kind: string }) => s.kind)).toEqual(
          cards.map((c: { id: string; illustration_id: string }) => c.id === target.id ? 'truePrint'
            : c.illustration_id === target.illustration_id ? 'sameArt' : 'otherArt'),
        );
        const candidates = cards.filter((c: { name: string }) => c.name === target.name);
        if (candidates.length === 1) expect(row.shortlist).toBeNull();
        else expect(candidates.map((c: { id: string }) => c.id)).toContain(row.shortlist.first);
      }
      for (const source of ['detected', 'manual']) {
        const subset = rows.filter((r: { source: string }) => r.source === source);
        expect(cameraSummary(subset)).toEqual(result.summary[mode][source]);
      }
    }
  });

  it('preserves every Visions response and ranks each dim title against all brighter references', async () => {
    const { partial, titles } = await readCameraManifest();
    const { responses, titleRanks, summary } = await report();
    expect(partial).toHaveLength(500);
    expect(responses).toHaveLength(500);
    const byFile = new Map<string, { bv: number; camera: string; labelsSha256: string }>();
    for (const [i, photo] of partial.entries()) {
      expect(responses[i]).toMatchObject({ file: photo.file, group: exposureGroup(photo) });
      byFile.set(photo.file, photo);
    }
    for (const pair of titles) {
      const bright = byFile.get(pair.bright.file)!;
      const dim = byFile.get(pair.dim.file)!;
      expect(bright.labelsSha256 && dim.labelsSha256).toBeTruthy();
      expect([bright.camera, dim.camera]).toEqual(['Poco F1', 'Poco F1']);
      expect(bright.bv - dim.bv).toBeGreaterThanOrEqual(2);
    }
    const names = new Set(titles.map((p: { name: string }) => p.name));
    expect(names.size).toBe(33);
    expect(new Set(titleRanks.map((q: { name: string }) => q.name))).toEqual(names);
    let first = 0, topThree = 0;
    for (const q of titleRanks) {
      expect(new Set(q.ranked.map((r: { name: string }) => r.name))).toEqual(names);
      expect(q.ranked[0].score).toBeGreaterThan(q.ranked[1].score);
      expect(q.first).toBe(q.ranked[0].name);
      if (q.first === q.name) first += 1;
      if (q.topThree.includes(q.name)) topThree += 1;
    }
    expect(summary.titles).toEqual({ count: names.size, first, topThree });
  });
});
