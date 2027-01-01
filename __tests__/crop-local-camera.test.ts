import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { detectCard, rectifyCard, captureSize } from '../benchmarks/crop-local/card-camera.mjs';
import { sha256 } from '../benchmarks/crop-local/evidence.mjs';
import { summarizeQueries } from '../benchmarks/crop-local/mtg-reprints.mjs';

type Point = { x: number; y: number };
const corners = [{ x: 125, y: 83 }, { x: 388, y: 113 }, { x: 414, y: 520 }, { x: 62, y: 483 }];
const frame = (...cards: Point[][]) => {
  const width = 480;
  const height = 600;
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let v = 200 + Math.floor(y / 20);
      for (const card of cards) {
        if (card.every((p, i) => {
          const q = card[(i + 1) % 4];
          return (q.x - p.x) * (y + 0.5 - p.y) > (q.y - p.y) * (x + 0.5 - p.x);
        })) v = 20 + (x + y) % 50;
      }
      const pos = 4 * (y * width + x);
      data.fill(v, pos, pos + 3);
    }
  }
  return { format: 'rgba8', width, height, data };
};

describe('Camera cards', () => {
  it('recovers four slanted edges independently of reference images', () => {
    const result = detectCard(frame(corners));
    expect(result.status).toBe('detected');
    corners.forEach((p, i) => {
      const q = result.corners[i];
      expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThan(2);
    });
  });

  it('abstains on empty, clipped and multiple-card frames', () => {
    const small = corners.map(p => ({ x: p.x / 2, y: p.y / 2 }));
    for (const image of [
      frame(), frame(corners.map(p => ({ ...p, x: p.x - 150 }))),
      frame(small, small.map(p => ({ ...p, x: p.x + 240 }))),
    ]) expect(detectCard(image).status).toBe('insufficient-evidence');
  });

  it('preserves pixel centers and rejects degenerate or reversed quads', () => {
    const image = frame(corners);
    const full = [{ x: 0, y: 0 }, { x: 480, y: 0 }, { x: 480, y: 600 }, { x: 0, y: 600 }];
    const result = rectifyCard(image, full, 480, 600);
    expect(Buffer.from(result.data).equals(Buffer.from(image.data))).toBe(true);
    expect(() => rectifyCard(image, full.reverse(), 488, 680)).toThrow();
    expect(() => rectifyCard(image, Array(4).fill(corners[0]), 488, 680)).toThrow();
  });

  it('maps the square center to the intersection of the diagonals under perspective', () => {
    const image = frame();
    for (let i = 0; i < image.width * image.height; i += 1) {
      image.data[i * 4] = Math.min(255, Math.floor(i / image.width));
    }
    const trapezoid = [{ x: 100, y: 40 }, { x: 300, y: 40 }, { x: 360, y: 240 }, { x: 40, y: 240 }];
    const result = rectifyCard(image, trapezoid, 5, 5);
    // The top and bottom widths are 200 and 320. An affine map would sample row 140.
    expect(result.data[12 * 4]).toBe(Math.round(40 + 200 * 200 / 520 - 0.5));
  });

  it('retains source detail in auto mode and supports fixed comparison sizes', () => {
    expect(captureSize(corners, 488)).toEqual({ width: 488, height: 680 });
    expect(captureSize(corners, 672)).toEqual({ width: 672, height: 936 });
    const larger = corners.map(p => ({ x: p.x * 3, y: p.y * 3 }));
    expect(captureSize(larger).width).toBeGreaterThan(1000);
    expect(captureSize(corners).width).toBeLessThan(488);
  });

  it('compares each detected frame with all 21 references in each arm', async () => {
    const directory = 'benchmarks/crop-local/';
    const scans = await readFile(directory + 'solring-references.json');
    const report = JSON.parse(gunzipSync(await readFile(directory + 'solring-camera-node22.json.gz')).toString());
    const ranking = JSON.parse(gunzipSync(await readFile(directory + 'solring-ranking-node22.json.gz')).toString());
    expect(report.referencesSha256).toBe(sha256(scans));
    expect(ranking.referencesSha256).toBe(report.referencesSha256);
    expect(ranking.manifestSha256).toBe(report.manifestSha256);
    expect(ranking.frames).toEqual(report.frames);
    const ids = JSON.parse(scans.toString()).cards.map((c: { id: string }) => c.id);
    expect(new Set(ids).size).toBe(21);
    expect(report.frames).toHaveLength(307);
    const frames = report.frames.filter((f: { status: string }) => f.status === 'detected')
      .map((f: { id: string }) => f.id);
    expect(frames.length).toBe(report.worstCornerPx.count);
    for (const mode of ['box', 'corrected', 'large', 'annotated']) {
      const queries = report.queries[mode];
      expect(queries.map((q: { frame: string }) => q.frame)).toEqual(frames);
      expect(summarizeQueries(queries, 'checked')).toEqual(report.summary[mode].interior);
      expect(summarizeQueries(queries, 'printing')).toEqual(report.summary[mode].printing);
      const ranks = ranking.queries[mode];
      expect(ranks).toHaveLength(queries.length);
      let first = 0;
      let topThree = 0;
      for (const [index, query] of queries.entries()) {
        expect(query.scores.map((s: { id: string }) => s.id)).toEqual(ids);
        expect(query.scores.filter((s: { kind: string }) => s.kind === 'truePrint')
          .map((s: { id: string }) => s.id)).toEqual([query.id]);
        const rank = ranks[index];
        expect([rank.frame, rank.id]).toEqual([query.frame, query.id]);
        if (rank.first === query.id) first += 1;
        if (rank.topThree.includes(query.id)) topThree += 1;
      }
      expect(ranking.summary[mode]).toMatchObject({ first, topThree });
    }
  });
});
