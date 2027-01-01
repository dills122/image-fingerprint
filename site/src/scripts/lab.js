/* Browser-side teaching model for the 16 × 16 block-hash comparison. */

const BITS = 16;
const TOTAL_BITS = BITS * BITS;
const LANDSCAPE_WIDTH = 576;
const PORTRAIT_HEIGHT = 544;
const THEME_KEY = 'image-fingerprint-theme';

const state = {
  mode: 'reencode',
  image: null,
  loadId: 0,
  renderId: 0,
  source: null,
};

const elements = {
  sourcePreview: document.querySelector('#source-preview'),
  resultCanvas: document.querySelector('#result-canvas'),
  sourceHashMap: document.querySelector('#source-hash-map'),
  resultHashMap: document.querySelector('#result-hash-map'),
  strength: document.querySelector('#strength'),
  strengthLabel: document.querySelector('#strength-label'),
  strengthValue: document.querySelector('#strength-value'),
  strengthHelp: document.querySelector('#strength-help'),
  resultCaption: document.querySelector('#result-caption'),
  similarity: document.querySelector('#similarity'),
  scoreLabel: document.querySelector('#score-label'),
  scoreNote: document.querySelector('#score-note'),
  sourceHash: document.querySelector('#source-hash'),
  resultHash: document.querySelector('#result-hash'),
  hashDistance: document.querySelector('#hash-distance'),
  fileInput: document.querySelector('#file-input'),
  fileStatus: document.querySelector('#file-status'),
  controls: document.querySelector('#hash-controls'),
  labStage: document.querySelector('#lab-stage'),
  tabs: [...document.querySelectorAll('[role="tab"]')],
  sampleCards: [...document.querySelectorAll('.sample-card')],
  themeToggle: document.querySelector('#theme-toggle'),
};

function setTheme(theme, persist = false) {
  const dusk = theme === 'dusk';
  document.documentElement.dataset.theme = dusk ? 'dusk' : 'light';
  elements.themeToggle.setAttribute('aria-pressed', String(dusk));
  elements.themeToggle.setAttribute(
    'aria-label',
    dusk ? 'Switch to light theme' : 'Switch to dark theme',
  );

  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, dusk ? 'dusk' : 'light');
    } catch {
      // The theme still works for this page when storage is unavailable.
    }
  }
}

function median(values) {
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function translateBlocksToBits(blocks, pixelsPerBlock) {
  const halfBlockValue = (pixelsPerBlock * 256 * 3) / 2;
  const bandSize = blocks.length / 4;

  for (let band = 0; band < 4; band += 1) {
    const start = band * bandSize;
    const bandMedian = median(blocks.slice(start, start + bandSize));
    for (let index = start; index < start + bandSize; index += 1) {
      const value = blocks[index];
      blocks[index] = Number(
        value > bandMedian
        || (Math.abs(value - bandMedian) < 1 && bandMedian > halfBlockValue),
      );
    }
  }
}

function bitsToHex(bits) {
  const hex = [];
  for (let index = 0; index < bits.length; index += 4) {
    hex.push(Number.parseInt(bits.slice(index, index + 4).join(''), 2).toString(16));
  }
  return hex.join('');
}

function blockHash(imageData, bits = BITS) {
  const { width, height, data } = imageData;
  const blockWidth = Math.floor(width / bits);
  const blockHeight = Math.floor(height / bits);
  const blocks = [];

  for (let blockY = 0; blockY < bits; blockY += 1) {
    for (let blockX = 0; blockX < bits; blockX += 1) {
      let total = 0;
      for (let pixelY = 0; pixelY < blockHeight; pixelY += 1) {
        for (let pixelX = 0; pixelX < blockWidth; pixelX += 1) {
          const x = blockX * blockWidth + pixelX;
          const y = blockY * blockHeight + pixelY;
          const offset = (y * width + x) * 4;
          total += data[offset + 3] === 0
            ? 765
            : data[offset] + data[offset + 1] + data[offset + 2];
        }
      }
      blocks.push(total);
    }
  }

  translateBlocksToBits(blocks, blockWidth * blockHeight);
  return { bits: blocks, hex: bitsToHex(blocks) };
}

function hammingDistance(firstBits, secondBits) {
  return firstBits.reduce(
    (distance, bit, index) => distance + Number(bit !== secondBits[index]),
    0,
  );
}

function drawContained(context, image, width, height, crop = 0) {
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  const insetX = image.naturalWidth * crop;
  const insetY = image.naturalHeight * crop;

  // The backing color is part of the input. Keep it independent of the site theme.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(
    image,
    insetX, insetY, image.naturalWidth - insetX * 2, image.naturalHeight - insetY * 2,
    (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight,
  );
}

function drawSource(image, canvas) {
  // Keep whole blocks along each axis, with the original 384 × 544 canvas for card scans.
  const aspect = image.naturalWidth / image.naturalHeight;
  const wholeBlocks = (size) => Math.max(1, Math.round(size / BITS)) * BITS;
  const width = aspect >= 1 ? LANDSCAPE_WIDTH : wholeBlocks(PORTRAIT_HEIGHT * aspect);
  const height = aspect >= 1 ? wholeBlocks(LANDSCAPE_WIDTH / aspect) : PORTRAIT_HEIGHT;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  drawContained(context, image, width, height);
  return blockHash(context.getImageData(0, 0, width, height));
}

function canvasToImage(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('The browser could not encode this preview.'));
        return;
      }

      const url = URL.createObjectURL(blob);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('The encoded preview could not be read.'));
      };
      image.src = url;
    }, 'image/jpeg', quality);
  });
}

async function transformedCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = elements.resultCanvas.width;
  canvas.height = elements.resultCanvas.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const strength = Number(elements.strength.value) / 100;
  if (state.mode === 'crop') {
    drawContained(context, state.image, canvas.width, canvas.height, strength);
  } else if (state.mode === 'brightness') {
    const pixels = elements.sourcePreview.getContext('2d')
      .getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] *= strength;
      pixels.data[i + 1] *= strength;
      pixels.data[i + 2] *= strength;
    }
    context.putImageData(pixels, 0, 0);
  } else {
    const encoded = await canvasToImage(elements.sourcePreview, strength);
    context.drawImage(encoded, 0, 0);
  }
  return canvas;
}

function classifySimilarity(percent, distance) {
  if (distance === 0) {
    return [
      'Same fingerprint',
      'All 256 bits agree. Different files can share a fingerprint.',
    ];
  }
  if (percent >= 95) {
    return [
      'Very close visually',
      'Only a small number of coarse brightness relationships changed.',
    ];
  }
  if (percent >= 85) {
    return [
      'Likely related',
      'The images still share most of their visual fingerprint.',
    ];
  }
  if (percent >= 70) {
    return [
      'Review this pair',
      'Several regions changed. Check the distance against your own cutoff.',
    ];
  }
  return [
    'Visually distant',
    'Much of the coarse spatial brightness pattern has changed.',
  ];
}

function drawHashMap(container, bits, comparisonBits) {
  const fragment = document.createDocumentFragment();
  bits.forEach((bit, index) => {
    const cell = document.createElement('span');
    cell.className = 'hash-map__cell';
    if (bit === 1) cell.classList.add('bit-one');
    if (comparisonBits && bit !== comparisonBits[index]) {
      cell.classList.add('bit-changed');
    }
    fragment.append(cell);
  });
  container.replaceChildren(fragment);
}

async function updateLab() {
  if (!state.image) return;

  const renderId = ++state.renderId;
  elements.controls.setAttribute('aria-busy', 'true');
  elements.scoreLabel.textContent = 'Calculating…';

  try {
    const source = state.source;
    const transformed = await transformedCanvas();
    if (renderId !== state.renderId) return;

    const resultContext = elements.resultCanvas.getContext('2d', { willReadFrequently: true });
    resultContext.clearRect(0, 0, elements.resultCanvas.width, elements.resultCanvas.height);
    resultContext.drawImage(transformed, 0, 0);

    const resultData = resultContext.getImageData(
      0,
      0,
      elements.resultCanvas.width,
      elements.resultCanvas.height,
    );
    const result = blockHash(resultData);
    const distance = hammingDistance(source.bits, result.bits);
    const percent = Math.round((1 - distance / TOTAL_BITS) * 100);
    const [label, note] = classifySimilarity(percent, distance);

    elements.similarity.textContent = `${percent}%`;
    elements.scoreLabel.textContent = label;
    elements.scoreNote.textContent = note;
    elements.sourceHash.textContent = source.hex;
    elements.resultHash.textContent = result.hex;
    elements.hashDistance.textContent = `${distance} of ${TOTAL_BITS} bits differ`;
    drawHashMap(elements.sourceHashMap, source.bits, result.bits);
    drawHashMap(elements.resultHashMap, result.bits, source.bits);
  } catch (error) {
    if (renderId !== state.renderId) return;
    elements.resultCanvas.getContext('2d').clearRect(0, 0, elements.resultCanvas.width, elements.resultCanvas.height);
    elements.resultHashMap.replaceChildren();
    elements.sourceHashMap.replaceChildren();
    elements.resultHash.textContent = '—';
    elements.sourceHash.textContent = '—';
    elements.hashDistance.textContent = '—';
    elements.similarity.textContent = '—';
    elements.scoreLabel.textContent = 'The preview could not be calculated.';
    elements.scoreNote.textContent = 'Try another JPG, PNG, or WebP image.';
    elements.fileStatus.textContent = `${error.message} Choose another image.`;
  } finally {
    if (renderId === state.renderId) {
      elements.controls.removeAttribute('aria-busy');
    }
  }
}

function showStrength() {
  const { valueAsNumber, min, max } = elements.strength;
  const percent = (valueAsNumber - Number(min)) / (Number(max) - Number(min)) * 100;
  elements.strength.style.setProperty('--fill', `${percent}%`);
  elements.strengthValue.textContent = `${valueAsNumber}%`;
}

function setMode(mode) {
  state.mode = mode;
  const modeSettings = {
    reencode: {
      label: 'JPEG quality',
      min: 20,
      max: 100,
      value: 65,
      help: 'Re-encodes the preview before hashing.',
      caption: 'Compressed',
    },
    brightness: {
      label: 'Brightness',
      min: 60,
      max: 140,
      value: 112,
      help: 'Changes every pixel’s brightness.',
      caption: 'Adjusted',
    },
    crop: {
      label: 'Crop per edge',
      min: 0,
      max: 18,
      value: 6,
      help: 'Removes content from all four edges.',
      caption: 'Cropped',
    },
  }[mode];

  elements.tabs.forEach((tab) => {
    const selected = tab.dataset.mode === mode;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  elements.strengthLabel.textContent = modeSettings.label;
  elements.strength.min = modeSettings.min;
  elements.strength.max = modeSettings.max;
  elements.strength.value = modeSettings.value;
  showStrength();
  elements.strengthHelp.textContent = modeSettings.help;
  elements.resultCaption.textContent = modeSettings.caption;
  elements.labStage.setAttribute('aria-labelledby', `tab-${mode}`);
}

function selectCardButton(selectedButton) {
  elements.sampleCards.forEach((button) => {
    button.setAttribute('aria-pressed', String(button === selectedButton));
  });
}

async function loadImage(source, description, button = null) {
  const request = ++state.loadId;
  const image = new Image();
  image.src = source;
  try {
    await image.decode();
    if (request !== state.loadId) return;
    state.image = image;
    state.source = drawSource(image, elements.sourcePreview);
    elements.resultCanvas.width = elements.sourcePreview.width;
    elements.resultCanvas.height = elements.sourcePreview.height;
    elements.labStage.classList.toggle('portrait', image.naturalHeight > image.naturalWidth);
    selectCardButton(button);
    elements.fileStatus.textContent = description;
    elements.fileInput.removeAttribute('aria-invalid');
    await updateLab();
  } catch {
    if (request !== state.loadId) return;
    elements.fileInput.setAttribute('aria-invalid', 'true');
    elements.fileStatus.textContent = 'Could not read the image. Choose a JPG, PNG, or WebP.';
  }
}

elements.sampleCards.forEach((button) => {
  button.addEventListener('click', () => {
    elements.fileInput.value = '';
    loadImage(button.dataset.sampleSrc, button.title, button);
  });
});

elements.tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => {
    setMode(tab.dataset.mode);
    updateLab();
  });
  tab.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    const target = elements.tabs[(index + direction + elements.tabs.length) % elements.tabs.length];
    target.focus({ preventScroll: true });
    target.click();
  });
});

elements.strength.addEventListener('input', () => {
  showStrength();
  updateLab();
});

elements.fileInput.addEventListener('change', async () => {
  const [file] = elements.fileInput.files;
  if (!file) return;
  const url = URL.createObjectURL(file);
  try {
    await loadImage(url, file.name);
  } finally {
    URL.revokeObjectURL(url);
  }
});

elements.controls.addEventListener('reset', (event) => {
  event.preventDefault();
  setMode('reencode');
  elements.sampleCards[0].click();
});

document.querySelectorAll('[data-copy]').forEach((button) => {
  const status = button.querySelector('[role="status"]');
  const label = status.textContent;
  let timeout;
  button.addEventListener('click', async () => {
    clearTimeout(timeout);
    try {
      await navigator.clipboard.writeText(document.getElementById(button.dataset.copy).textContent);
      status.textContent = 'Copied';
    } catch {
      status.textContent = 'Copy failed';
    }
    timeout = setTimeout(() => { status.textContent = label; }, 2500);
  });
});

elements.themeToggle.addEventListener('click', () => {
  const nextTheme = document.documentElement.dataset.theme === 'dusk'
    ? 'light'
    : 'dusk';
  setTheme(nextTheme, true);
});

const colourPreference = window.matchMedia('(prefers-color-scheme: dark)');
colourPreference.addEventListener('change', (event) => {
  try {
    if (localStorage.getItem(THEME_KEY)) return;
  } catch {
    // Follow the system preference when storage is unavailable.
  }
  setTheme(event.matches ? 'dusk' : 'light');
});

setTheme(document.documentElement.dataset.theme === 'dusk' ? 'dusk' : 'light');

showStrength();
elements.sampleCards[0].click();

const reveal = document.querySelector('#reveal');
function setReveal() {
  reveal.parentElement.style.setProperty('--split', `${reveal.value}%`);
  reveal.setAttribute('aria-valuetext', `${reveal.value}% original image`);
}
reveal.addEventListener('input', setReveal);

// Keep the introductory example independent of any image chosen in the lab.
const original = document.querySelector('#original');
original.decode().then(() => {
  const canvas = document.createElement('canvas');
  const { bits } = drawSource(original, canvas);
  drawHashMap(document.querySelector('#hero-map'), bits);
  drawHashMap(document.querySelector('#step-map'), bits);
  document.querySelector('#brightness-grid').getContext('2d').drawImage(canvas, 0, 0, BITS, BITS);
  setReveal();
}).catch(() => {
  document.querySelector('.hero-figure').hidden = true;
});
