// Development-only veto on an already accepted, filtered source-to-crop transform.
// These buffers are never attached to a preview fingerprint or sent to its codec.
export const detailPolicy = Object.freeze({
  maximumDimension: 120, zonesPerAxis: 4, minimumSamples: 16,
  minimumDifference: 48, maximumContradiction: 0.04,
});

export const existingGrid = filtered => {
  const { sourceWidth, sourceHeight, verification } = filtered.local;
  return {
    sourceWidth, sourceHeight, width: verification.width, height: verification.height,
    data: Buffer.from(verification.luminance, 'hex'), stride: 1,
  };
};

export const detailGrids = async (pixels, filtered, downsample, planes) => {
  const { sourceWidth, sourceHeight } = filtered.local;
  const scale = Math.min(1, detailPolicy.maximumDimension / Math.max(pixels.width, pixels.height));
  const width = Math.max(1, Math.round(pixels.width * scale));
  const height = Math.max(1, Math.round(pixels.height * scale));
  const rgb = await downsample(pixels, { width, height });
  // Simulate four-bit luminance at its reconstruction levels. Measure the
  // transport estimate separately from the byte-per-sample working buffer.
  const gray = planes.createCropLocalPlanes(rgb).luminance;
  for (let i = 0; i < gray.length; i += 1) gray[i] = Math.round(gray[i] / 17) * 17;
  const dimensions = { sourceWidth, sourceHeight };
  return {
    existing: existingGrid(filtered),
    fineGray: { ...dimensions, width, height, data: gray, stride: 1 },
    fineRgb: { ...dimensions, width, height, data: rgb.data, stride: 4 },
  };
};

// A projected sample may straddle an edge. Require a difference outside the
// entire 3x3 neighborhood's channel range, allowing a one-pixel alignment error.
const contradicts = (source, index, crop, x, y) => {
  const { data, width, stride } = crop;
  for (let c = 0; c < (stride === 1 ? 1 : 3); c += 1) {
    const value = source.data[index * stride + c];
    let low = 255;
    let high = 0;
    for (let row = y - 1; row <= y + 1; row += 1) {
      for (let col = x - 1; col <= x + 1; col += 1) {
        const sample = data[(row * width + col) * stride + c];
        low = Math.min(low, sample);
        high = Math.max(high, sample);
      }
    }
    if (Math.max(low - value, value - high) >= detailPolicy.minimumDifference) return true;
  }
  return false;
};

export const checkDetail = (source, crop, transform, traceGray = false) => {
  if (traceGray && (source.stride !== 1 || crop.stride !== 1)) throw new Error('Expected grayscale grids');
  const { zonesPerAxis, minimumSamples, maximumContradiction } = detailPolicy;
  const samples = new Uint32Array(zonesPerAxis ** 2);
  const differences = new Uint32Array(samples.length);
  const brighter = traceGray ? new Uint32Array(samples.length) : null;
  // The fitted transform maps crop-local coordinates into source-local space.
  // Invert it at source grid centers and exclude incomplete crop neighborhoods.
  for (let y = 0; y < source.height; y += 1) {
    const localY = (y + 0.5) * source.sourceHeight / source.height;
    const cy = Math.floor((localY - transform.translationY) / transform.scale * crop.height / crop.sourceHeight);
    if (cy < 1 || cy >= crop.height - 1) continue;
    for (let x = 0; x < source.width; x += 1) {
      const localX = (x + 0.5) * source.sourceWidth / source.width;
      const cx = Math.floor((localX - transform.translationX) / transform.scale * crop.width / crop.sourceWidth);
      if (cx < 1 || cx >= crop.width - 1) continue;
      const zone = Math.floor(cy * zonesPerAxis / crop.height) * zonesPerAxis
        + Math.floor(cx * zonesPerAxis / crop.width);
      samples[zone] += 1;
      const index = y * source.width + x;
      if (contradicts(source, index, crop, cx, cy)) {
        differences[zone] += 1;
        // On grayscale grids the full neighborhood is on the same side
        // of the reference value, so its center suffices for the direction.
        if (brighter && crop.data[cy * crop.width + cx] > source.data[index]) brighter[zone] += 1;
      }
    }
  }
  let worst = null;
  for (let i = 0; i < samples.length; i += 1) {
    if (samples[i] < minimumSamples) continue;
    worst = Math.max(worst ?? 0, differences[i] / samples[i]);
  }
  const result = { worst, veto: worst !== null && worst > maximumContradiction };
  if (brighter) result.zones = Array.from(samples, (count, i) => ({
    samples: count, brighter: brighter[i], darker: differences[i] - brighter[i],
  }));
  return result;
};

// Check the accepted path once. A veto is terminal even on a primary match.
export const applyDetail = (left, right, filtered, pair, cell) => {
  const results = {};
  for (const key of Object.keys(left)) {
    results[key] = filtered;
    if (filtered.status !== 'match') continue;
    const accepted = filtered.fallback ?? filtered.primary;
    const evidence = checkDetail(left[key], right[key], accepted.local.transform);
    const stats = (cell.detail ??= {})[key] ??= { checked: 0, unsupported: 0, vetoes: [] };
    stats.checked += 1;
    if (evidence.worst === null) stats.unsupported += 1;
    if (evidence.veto) {
      stats.vetoes.push({ left: pair.left, right: pair.right, worst: evidence.worst });
      results[key] = { ...filtered, status: 'no-match' };
    }
  }
  return results;
};
