import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { detectCard } from '../benchmarks/crop-local/card-camera.mjs';
import { detectGlare } from '../benchmarks/crop-local/card-glare.mjs';
import { detectCapture } from '../benchmarks/crop-local/card-sleeve.mjs';
import { cameraPose, cameraSummary, readCameraManifest } from '../benchmarks/crop-local/real-camera.mjs';

const frame = (color: number[], centers = [224], tilt = 0.06, missingTop = false) => {
  const width = 448, height = 448;
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      data.fill(20, i, i + 3);
      for (const cx of centers) {
        const u = x + 0.5 - cx - tilt * (y + 0.5 - 224);
        const v = y + 0.5 - 224 + tilt * (x + 0.5 - cx);
        const d = Math.max(Math.abs(u) - 94, Math.abs(v) - 132);
        if (d > 5 || (missingTop && v < -132)) continue;
        if (d > 0) data.set(color, i);
        else data.fill(d < -7 ? 170 : 32, i, i + 3);
      }
    }
  }
  return { width, height, data };
};

const sample = () => {
  const width = 488, height = 680;
  const data = new Uint8Array(width * height * 4).fill(255);
  const paint = (left: number, top: number, w: number, h: number, value: number) => {
    for (let y = top; y < top + h; y++) {
      for (let x = left; x < left + w; x++) {
        const i = 4 * (y * width + x);
        data.fill(value, i, i + 3);
      }
    }
  };
  paint(0, 0, width, height, 45);
  return { width, height, data, paint };
};

describe('Sleeved camera cards', () => {
  it('locates the inner edge of a tilted card with different rim colors on a dark surface', () => {
    for (const color of [[167, 34, 44], [60, 110, 193], [40, 189, 173], [229, 198, 51]]) {
      const image = frame(color);
      expect(detectCard(image).reason).toBe('no-complete-boundary');
      const result = detectCapture(image);
      expect(result).toMatchObject({ status: 'detected', source: 'sleeve' });
      for (const [i, [x, y]] of [[122, 98], [310, 87], [326, 350], [138, 361]].entries()) {
        const p = result.corners[i];
        expect(Math.hypot(x - p.x, y - p.y)).toBeLessThan(3);
      }
    }
  });

  it('requires all four colored edges and declines competing outlines', () => {
    const red = [160, 34, 44];
    for (const image of [frame([133, 133, 133]), frame(red, [75], 0), frame(red, [224], 0, true)]) {
      expect(detectCapture(image).reason).toBe('no-complete-boundary');
    }
    expect(detectCapture(frame(red, [110, 338], 0)).reason).toBe('multiple-cards');
  });

  it('ignores bright text and small illustration highlights, and never changes the capture', () => {
    const image = sample();
    image.paint(10, 640, 66, 3, 255);
    image.paint(216, 160, 20, 20, 255);
    const before = image.data.slice();
    expect(detectGlare(image)).toEqual({ regions: [], obscuresMark: false });
    expect(Buffer.from(image.data).equals(before)).toBe(true);
    expect(() => detectGlare(frame([50, 170, 35]))).toThrow(RangeError);
  });

  it('separates reflections even at opposite row edges and protects the mark region', () => {
    const image = sample();
    image.paint(160, 192, 48, 48, 236);
    expect(detectGlare(image)).toEqual({
      regions: [{ left: 160, top: 192, right: 208, bottom: 240 }], obscuresMark: false,
    });
    image.paint(0, 620, 12, 40, 255);
    image.paint(476, 620, 12, 40, 255);
    const result = detectGlare(image);
    expect(result.obscuresMark).toBe(true);
    expect(result.regions).toHaveLength(3);
  });

  it('keeps the two replays paired, including flagged photos and every partial view', async () => {
    const read = async (name: string) => JSON.parse(gunzipSync(
      await readFile('benchmarks/crop-local/' + name + '-node22.json.gz'),
    ).toString());
    const base = await read('real-camera');
    const run = await read('real-camera-sleeves');
    const { photos, manifestSha256 } = await readCameraManifest();
    expect(run.manifestSha256).toBe(manifestSha256);
    expect(run.frames).toHaveLength(photos.length);
    expect(run.responses).toEqual(base.responses);
    expect(run.titleRanks).toEqual(base.titleRanks);
    expect(run.summary.capture).toEqual({ recovered: 8, inspected: 15, flagged: 6, labeledGlare: 6, flaggedGlare: 6 });
    for (const [i, photo] of photos.entries()) {
      const { file, detection, glare } = run.frames[i];
      expect(file).toBe(photo.file);
      if (photo.scene === 'sleeve') {
        expect(base.frames[i].detection.reason).toBe('no-complete-boundary');
        expect(detection.source).toBe('sleeve');
        const manual = cameraPose({}, photo.manual).corners;
        for (const [j, p] of detection.corners.entries()) {
          expect(Math.hypot(p.x - manual[j].x, p.y - manual[j].y)).toBeLessThan(30);
        }
      } else expect(detection).toEqual(base.frames[i].detection);
      if (detection.corners) expect(Boolean(glare.regions.length)).toBe(photo.glare);
      else expect(glare).toBeUndefined();
      for (const mode of ['original', 'normalized']) {
        const row = run.queries[mode][i];
        expect(row.file).toBe(file);
        expect(row.source).toBe(detection.corners ? 'detected' : 'manual');
        if (photo.scene !== 'sleeve') expect(row).toEqual(base.queries[mode][i]);
        expect(row.scores).toHaveLength(60);
      }
    }
    for (const mode of ['original', 'normalized']) {
      const detected = run.queries[mode].filter((q: { source: string }) => q.source === 'detected');
      expect(detected).toHaveLength(15);
      expect(cameraSummary(detected)).toEqual(run.summary[mode].detected);
      expect(run.summary[mode].detected.printing.outcomes).toEqual({
        uniqueCorrect: mode === 'original' ? 0 : 4, wrongOnly: 0, ambiguous: 0, noMatch: mode === 'original' ? 15 : 11,
      });
    }
  });
});
