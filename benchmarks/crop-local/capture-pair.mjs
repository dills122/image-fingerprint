import { rectifyCard } from './card-camera.mjs';
import { detectGlare } from './card-glare.mjs';
import { detectCapture } from './card-sleeve.mjs';

// One record describes one physical card. The operator assigns both labels
// before analysis. A failed detection must still be available for replay.
export const pairVersion = 'card-capture-pair-v1';
export const pngPrefix = 'data:image/png;base64,';

export const validatePair = pair => {
  if (pair?.version !== pairVersion || pair.sameCopy !== true) throw new Error('Expected a confirmed same-card pair');
  if (!['clear', 'colored', 'none'].includes(pair.sleeve)) throw new Error('Specify the sleeve type');
  if (typeof pair.printing !== 'string' || !/^[a-z0-9]{2,8}\/[a-z0-9-]{1,16}\/[a-z]{2,3}$/u.test(pair.printing)) {
    throw new Error('Use set/collector number/language, e.g. blb/64/de');
  }
  for (const url of [pair.withGlare, pair.withoutGlare]) {
    if (typeof url !== 'string' || !url.startsWith(pngPrefix) || url.length <= pngPrefix.length) {
      throw new Error('Expected two PNG captures');
    }
  }
  if (pair.withGlare === pair.withoutGlare) throw new Error('Choose two different photos');
};

// Relative contrast of the title and art. Using the same area on two views
// avoids comparing the dark art of one printing to lighter art on another.
// Low contrast may reflect veiling glare, exposure or blur.
export const upperContrast = ({ width, height, data }) => {
  const histogram = new Uint32Array(1021);
  let n = 0;
  for (let y = 6; y < 88; y++) {
    for (let x = 8; x < 114; x++) {
      const i = 4 * (Math.floor((y + 0.5) * height / 170) * width + Math.floor((x + 0.5) * width / 122));
      histogram[data[i] + 2 * data[i + 1] + data[i + 2]]++;
      n++;
    }
  }
  const quantile = fraction => {
    let rank = Math.floor(n * fraction);
    return histogram.findIndex(count => (rank -= count) < 0);
  };
  const high = quantile(0.9);
  return high ? 1 - quantile(0.1) / high : 0;
};

export const inspectCapture = frame => {
  const detection = detectCapture(frame);
  if (!detection.corners) return { detection };
  const pixels = rectifyCard(frame, detection.corners, 488, 680);
  return { detection, pixels, glare: detectGlare(pixels), contrast: upperContrast(pixels) };
};
