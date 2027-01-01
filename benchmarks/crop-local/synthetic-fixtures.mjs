import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PNG } = require('pngjs');

const paintRectangle = (image, x, y, width, height, color) => {
  for (let row = Math.max(0, y); row < Math.min(image.height, y + height); row += 1) {
    for (let column = Math.max(0, x); column < Math.min(image.width, x + width); column += 1) {
      const index = (row * image.width + column) * 4;
      image.data[index] = color[0];
      image.data[index + 1] = color[1];
      image.data[index + 2] = color[2];
      image.data[index + 3] = 255;
    }
  }
};

export const cropLocalSyntheticFixtureDimensions = domain => ({
  width: domain === 'screenshot' ? 1100 : 820,
  height: domain === 'screenshot' ? 760 : 1120,
});

export const createCropLocalSyntheticFixture = (domain, seed, style) => {
  if (!['screenshot', 'card-layout'].includes(domain)) {
    throw new RangeError(`unsupported crop-local synthetic domain: ${domain}`);
  }
  if (!Number.isSafeInteger(seed) || seed < 0) {
    throw new RangeError('crop-local synthetic seed must be a non-negative safe integer');
  }
  if (![3, 4, 5, 6].includes(style)) {
    throw new RangeError(`unsupported crop-local synthetic style: ${style}`);
  }
  const { width, height } = cropLocalSyntheticFixtureDimensions(domain);
  const image = new PNG({ width, height, colorType: 6 });
  let state = ((seed + 1) * 0x9e37_79b1) >>> 0;
  const random = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state;
  };
  if (style === 6 && domain === 'screenshot') {
    paintRectangle(image, 0, 0, width, height, [247, 244, 238]);
    paintRectangle(image, 0, 0, width, 86, [37, 42, 51]);
    paintRectangle(image, 34, 25, 180 + random() % 220, 20, [226, 218, 202]);
    for (let action = 0; action < 4; action += 1) {
      paintRectangle(image, width - 330 + action * 68, 24, 44, 28, [55 + random() % 180, 65 + random() % 170, 75 + random() % 160]);
    }
    paintRectangle(image, width - 238, 86, 238, height - 86, [225, 228, 232]);
    for (let section = 0; section < 7; section += 1) {
      const y = 120 + section * 82;
      paintRectangle(image, width - 210, y, 26, 26, [45 + random() % 190, 55 + random() % 180, 65 + random() % 170]);
      paintRectangle(image, width - 166, y + 3, 72 + random() % 80, 9, [72, 81, 94]);
      paintRectangle(image, width - 166, y + 20, 38 + random() % 92, 6, [132, 142, 154]);
    }
    paintRectangle(image, 32, 120, 520, 286, [255, 255, 255]);
    for (let ring = 0; ring < 8; ring += 1) {
      const size = 28 + ring * 22;
      paintRectangle(image, 292 - size / 2, 263 - size / 2, size, 5, [40 + random() % 190, 50 + random() % 180, 60 + random() % 170]);
      paintRectangle(image, 292 - size / 2, 263 + size / 2, size, 5, [40 + random() % 190, 50 + random() % 180, 60 + random() % 170]);
    }
    paintRectangle(image, 584, 120, 246, 286, [30, 35, 44]);
    for (let metric = 0; metric < 5; metric += 1) {
      paintRectangle(image, 612, 150 + metric * 48, 34 + random() % 55, 13, [50 + random() % 190, 60 + random() % 180, 70 + random() % 170]);
      paintRectangle(image, 612, 173 + metric * 48, 118 + random() % 55, 6, [188, 196, 207]);
    }
    for (let row = 0; row < 4; row += 1) {
      const y = 438 + row * 70;
      paintRectangle(image, 32, y, 798, 54, row % 2 === 0 ? [255, 255, 255] : [235, 232, 225]);
      paintRectangle(image, 54, y + 14, 98 + random() % 180, 10, [60, 67, 78]);
      for (let value = 0; value < 4; value += 1) {
        paintRectangle(image, 374 + value * 104, y + 15, 28 + random() % 55, 12, [45 + random() % 185, 55 + random() % 175, 65 + random() % 165]);
      }
    }
  } else if (style === 6) {
    paintRectangle(image, 0, 0, width, height, [214, 207, 194]);
    paintRectangle(image, 20, 20, width - 40, height - 40, [249, 246, 237]);
    paintRectangle(image, 20, 20, 96, height - 40, [31, 37, 48]);
    for (let glyph = 0; glyph < 7; glyph += 1) {
      paintRectangle(image, 47, 70 + glyph * 128, 42, 42, [45 + random() % 190, 55 + random() % 180, 65 + random() % 170]);
    }
    paintRectangle(image, 140, 50, width - 190, 96, [43 + random() % 185, 48 + random() % 180, 55 + random() % 170]);
    paintRectangle(image, 168, 78, 250 + random() % 260, 16, [242, 236, 220]);
    paintRectangle(image, 168, 108, 100 + random() % 230, 9, [198, 193, 180]);
    paintRectangle(image, 140, 172, width - 190, 452, [38 + random() % 190, 42 + random() % 185, 48 + random() % 180]);
    for (let panel = 0; panel < 9; panel += 1) {
      const x = 160 + (panel % 3) * 202;
      const y = 194 + Math.floor(panel / 3) * 136;
      paintRectangle(image, x, y, 180, 112, [30 + random() % 210, 35 + random() % 205, 40 + random() % 200]);
      paintRectangle(image, x + 18, y + 18, 35 + random() % 90, 13 + random() % 35, [35 + random() % 200, 40 + random() % 195, 45 + random() % 190]);
    }
    paintRectangle(image, 140, 650, width - 190, 90, [35, 40, 50]);
    for (let stat = 0; stat < 4; stat += 1) {
      paintRectangle(image, 166 + stat * 154, 674, 58 + random() % 58, 14, [48 + random() % 185, 58 + random() % 175, 68 + random() % 165]);
      paintRectangle(image, 166 + stat * 154, 704, 85 + random() % 38, 7, [207, 211, 215]);
    }
    paintRectangle(image, 140, 764, width - 190, 314, [234, 229, 216]);
    for (let paragraph = 0; paragraph < 4; paragraph += 1) {
      for (let line = 0; line < 3; line += 1) {
        paintRectangle(image, 168, 792 + paragraph * 66 + line * 17, 180 + random() % 390, 7, [52 + paragraph * 8, 50, 47]);
      }
    }
  } else if (style === 5 && domain === 'screenshot') {
    paintRectangle(image, 0, 0, width, height, [242, 245, 249]);
    paintRectangle(image, 0, 0, width, 68, [20, 27, 39]);
    paintRectangle(image, 28, 20, 112 + random() % 150, 20, [220, 229, 239]);
    paintRectangle(image, width - 260, 17, 205, 30, [46 + random() % 160, 62 + random() % 150, 82 + random() % 140]);
    paintRectangle(image, 0, 68, width, 58, [255, 255, 255]);
    for (let tab = 0; tab < 6; tab += 1) {
      paintRectangle(image, 36 + tab * 166, 91, 70 + random() % 65, 9, [70, 84 + tab * 5, 106]);
    }
    paintRectangle(image, 34, 154, 690, 250, [255, 255, 255]);
    for (let point = 0; point < 12; point += 1) {
      const x = 58 + point * 52;
      const value = 32 + random() % 155;
      paintRectangle(image, x, 372 - value, 24, value, [45 + random() % 180, 65 + random() % 160, 85 + random() % 150]);
    }
    paintRectangle(image, 752, 154, 314, 250, [31, 39, 55]);
    for (let metric = 0; metric < 4; metric += 1) {
      paintRectangle(image, 780, 184 + metric * 51, 46, 27, [45 + random() % 180, 55 + random() % 170, 75 + random() % 155]);
      paintRectangle(image, 844, 187 + metric * 51, 80 + random() % 100, 8, [205, 214, 226]);
    }
    for (let row = 0; row < 5; row += 1) {
      const y = 438 + row * 58;
      paintRectangle(image, 34, y, 1032, 45, row % 2 === 0 ? [255, 255, 255] : [234, 239, 245]);
      paintRectangle(image, 54, y + 10, 28, 25, [55 + random() % 175, 60 + random() % 165, 80 + random() % 150]);
      paintRectangle(image, 100, y + 14, 110 + random() % 170, 8, [65, 79, 101]);
      for (let cell = 0; cell < 5; cell += 1) {
        paintRectangle(image, 405 + cell * 124, y + 13, 34 + random() % 68, 9, [70 + random() % 150, 75 + random() % 145, 85 + random() % 135]);
      }
    }
  } else if (style === 5) {
    paintRectangle(image, 0, 0, width, height, [231, 226, 216]);
    paintRectangle(image, 24, 24, width - 48, height - 48, [24, 28, 35]);
    paintRectangle(image, 52, 52, width - 104, 112, [218 + random() % 30, 205 + random() % 35, 174 + random() % 45]);
    paintRectangle(image, 78, 78, 310 + random() % 280, 18, [42, 39, 36]);
    paintRectangle(image, 78, 112, 150 + random() % 250, 10, [82, 72, 60]);
    for (let badge = 0; badge < 4; badge += 1) {
      paintRectangle(image, width - 224 + badge * 38, 82, 24, 24, [35 + random() % 205, 40 + random() % 195, 45 + random() % 185]);
    }
    paintRectangle(image, 52, 188, width - 104, 418, [35 + random() % 195, 35 + random() % 195, 40 + random() % 190]);
    for (let band = 0; band < 8; band += 1) {
      const bandWidth = 70 + random() % 270;
      paintRectangle(image, 76 + (band % 2) * 285, 214 + band * 44, bandWidth, 24, [35 + random() % 200, 35 + random() % 200, 35 + random() % 200]);
    }
    paintRectangle(image, 52, 630, width - 104, 72, [206 + random() % 42, 194 + random() % 42, 166 + random() % 50]);
    for (let stat = 0; stat < 5; stat += 1) {
      paintRectangle(image, 78 + stat * 137, 651, 62 + random() % 48, 12, [52 + random() % 130, 48, 42]);
    }
    paintRectangle(image, 52, 728, width - 104, 336, [224, 218, 202]);
    for (let paragraph = 0; paragraph < 3; paragraph += 1) {
      for (let line = 0; line < 4; line += 1) {
        paintRectangle(image, 80, 760 + paragraph * 94 + line * 18, 220 + random() % 420, 7, [49 + paragraph * 7, 47, 43]);
      }
    }
    paintRectangle(image, 80, 1032, 130 + random() % 460, 11, [70 + random() % 120, 55, 49]);
  } else if (style === 4 && domain === 'screenshot') {
    paintRectangle(image, 0, 0, width, height, [30, 34, 42]);
    paintRectangle(image, 0, 0, width, 94, [238, 242, 246]);
    paintRectangle(image, 24, 24, 210 + random() % 120, 22, [62, 76, 96]);
    paintRectangle(image, 0, 94, 190, height - 94, [45, 50, 62]);
    for (let item = 0; item < 7; item += 1) {
      paintRectangle(image, 26, 130 + item * 78, 26, 26, [75 + random() % 150, 65 + random() % 150, 85 + random() % 140]);
      paintRectangle(image, 66, 134 + item * 78, 65 + random() % 45, 9, [185, 194, 204]);
      paintRectangle(image, 66, 151 + item * 78, 38 + random() % 75, 6, [110, 124, 142]);
    }
    paintRectangle(image, 222, 126, 844, 190, [247, 248, 250]);
    for (let column = 0; column < 7; column += 1) {
      const barHeight = 35 + random() % 115;
      paintRectangle(image, 260 + column * 108, 286 - barHeight, 58, barHeight, [45 + random() % 190, 55 + random() % 180, 65 + random() % 170]);
    }
    for (let row = 0; row < 7; row += 1) {
      const y = 350 + row * 52;
      paintRectangle(image, 222, y, 844, 42, row % 2 === 0 ? [245, 247, 249] : [232, 236, 241]);
      paintRectangle(image, 246, y + 12, 75 + random() % 130, 8, [68, 82, 104]);
      for (let cell = 0; cell < 4; cell += 1) {
        paintRectangle(image, 470 + cell * 135, y + 11, 35 + random() % 78, 10, [75 + random() % 145, 70 + random() % 145, 80 + random() % 145]);
      }
    }
  } else if (style === 4) {
    paintRectangle(image, 0, 0, width, height, [18, 22, 28]);
    paintRectangle(image, 30, 30, width - 60, height - 60, [198 + seed % 38, 185 + random() % 38, 158 + random() % 48]);
    paintRectangle(image, 58, 58, width - 116, 78, [235, 230, 212]);
    paintRectangle(image, 78, 82, 250 + random() % 270, 14, [40, 42, 38]);
    for (let symbol = 0; symbol < 5; symbol += 1) {
      paintRectangle(image, width - 220 + symbol * 30, 79, 18, 18, [45 + random() % 190, 45 + random() % 190, 45 + random() % 190]);
    }
    paintRectangle(image, 58, 154, width - 116, 470, [30 + random() % 205, 30 + random() % 205, 30 + random() % 205]);
    for (let tile = 0; tile < 12; tile += 1) {
      const x = 72 + (tile % 4) * 168;
      const y = 172 + Math.floor(tile / 4) * 142;
      paintRectangle(image, x, y, 142, 118, [35 + random() % 200, 35 + random() % 200, 35 + random() % 200]);
      paintRectangle(image, x + 18, y + 18, 55 + random() % 65, 14 + random() % 42, [35 + random() % 200, 35 + random() % 200, 35 + random() % 200]);
    }
    paintRectangle(image, 58, 650, width - 116, 48, [225, 218, 195]);
    paintRectangle(image, 76, 668, 180 + random() % 330, 11, [48, 45, 40]);
    paintRectangle(image, 58, 716, width - 116, 330, [232, 226, 205]);
    for (let line = 0; line < 10; line += 1) {
      paintRectangle(image, 82, 748 + line * 25, 180 + random() % 465, 8, [50 + line, 48, 43]);
    }
    paintRectangle(image, 82, 1012, 170 + random() % 420, 13, [60 + random() % 130, 52, 48]);
  } else if (domain === 'screenshot') {
    paintRectangle(image, 0, 0, width, height, [246, 241, 234]);
    paintRectangle(image, 0, 0, width, 76, [28, 38 + seed % 40, 62]);
    paintRectangle(image, 0, 76, 248, height - 76, [218, 226, 232]);
    for (let section = 0; section < 8; section += 1) {
      paintRectangle(image, 30, 112 + section * 72, 110 + random() % 85, 12, [82, 102, 122]);
      paintRectangle(image, 30, 134 + section * 72, 65 + random() % 120, 7, [150, 165, 178]);
    }
    for (let panel = 0; panel < 9; panel += 1) {
      const x = 280 + (panel % 3) * 265;
      const y = 108 + Math.floor(panel / 3) * 205;
      paintRectangle(image, x, y, 232, 174, [255, 255, 255]);
      paintRectangle(image, x + 16, y + 16, 52, 52, [50 + random() % 180, 50 + random() % 180, 50 + random() % 180]);
      for (let line = 0; line < 5; line += 1) {
        paintRectangle(image, x + 82, y + 18 + line * 23, 70 + random() % 120, 8, [90 + line * 12, 105, 125]);
      }
      paintRectangle(image, x + 16, y + 132, 70 + random() % 135, 18, [35 + random() % 180, 110, 95]);
    }
  } else {
    paintRectangle(image, 0, 0, width, height, [25, 30, 42]);
    paintRectangle(image, 34, 34, width - 68, height - 68, [225 + seed % 20, 218, 194]);
    paintRectangle(image, 76, 80, width - 152, 126, [45 + random() % 160, 45 + random() % 160, 65 + random() % 150]);
    paintRectangle(image, 92, 236, width - 184, 420, [35 + random() % 200, 45 + random() % 190, 55 + random() % 180]);
    for (let marker = 0; marker < 7; marker += 1) {
      paintRectangle(image, 112 + marker * 86, 680, 48, 48, [55 + random() % 180, 65 + random() % 170, 75 + random() % 160]);
    }
    for (let line = 0; line < 11; line += 1) {
      paintRectangle(image, 92, 770 + line * 25, 250 + random() % 390, 9, [50, 47 + line * 2, 44]);
    }
    paintRectangle(image, 92, 1062, 190 + random() % 390, 15, [85 + random() % 100, 62, 58]);
  }
  return PNG.sync.write(image, { colorType: 6 });
};
