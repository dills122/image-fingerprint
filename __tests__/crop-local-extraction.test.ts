import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fingerprintCropLocalItem, packCropLocalItemFingerprint } from '../src/experimental/crop-local';

const fixture = (width: number, height: number, blocks: boolean) => {
  const data = new Uint8Array(width * height * 4);
  let state = 17;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const value = blocks ? ((x >> 3) + (y >> 3)) % 3 * 127 : state >>> 24;
      data.set([value, value, value, blocks ? 255 : 128 + (state & 127)], (y * width + x) * 4);
    }
  }
  return { format: 'rgba8' as const, width, height, data };
};

describe('Crop-Local feature extraction', () => {
  // Verbose and packed outputs from a6dc4c7, before descriptor deferral.
  it.each([
    [271, 215, false, { fastThreshold: 1, maximumFeatures: 16 },
      '5f376a8f806be7ce73cc618ee2e98f0cae717aa5fbed5f82b5fd6665f1adf1ac'],
    [367, 297, true, { maximumFeatures: 256, maximumFeaturesPerCell: 4 },
      'b9f011b7787d691c8da36e6860ddd3577f35e454b26fd034db7c958e666c9c05'],
    [197, 411, false, { maximumDimension: 192, maximumFeaturesPerCell: 2, fastThreshold: 7 },
      'b8a479b9ade13ce3dd76e032d105dd23061b6f8e5787b0ba9541b012046b70f6'],
    [313, 321, false, { fastThreshold: 20 },
      'b289a34b37c46263d76fd9465f62ac819135086e159eba1e816b5ab8de48352f'],
    [340, 231, false, { maximumFeatures: 1024, maximumFeaturesPerCell: 128, fastThreshold: 3 },
      '456a2a1941c328282a3041d6ed356d213cb70585749eaf0d1c1deb4dd6aa5957'],
  ] as const)('preserves features and bytes at %i × %i', (width, height, blocks, options, digest) => {
    const item = fingerprintCropLocalItem(fixture(width, height, blocks), options);
    const encoded = JSON.stringify([item, packCropLocalItemFingerprint(item)]);
    expect(createHash('sha256').update(encoded).digest('hex')).toBe(digest);
  });
});
