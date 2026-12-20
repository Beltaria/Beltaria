// The default mannequin skin (64 × 64), painted with flat colours as the legacy page did: skin-coloured
// head and arms, hair, eyes and mouth, a teal shirt with sleeves, blue trousers and grey shoes. Pure.
import type { RgbaImage } from '../../../src/rules/items/pixels';

type Rect = readonly [number, number, number, number];

/** A model box's unfolded texture area at (u, v) for a w × h × d box. */
const part = (u: number, v: number, w: number, h: number, d: number): Rect => [u, v, 2 * (d + w), d + h];

const PAINT: readonly (readonly [number, readonly Rect[]])[] = [
  [0xb4845a, [part(0, 0, 8, 8, 8), part(40, 16, 4, 12, 4), part(32, 48, 4, 12, 4)]],
  [0x3b2a1a, [[8, 0, 8, 8], [0, 8, 32, 2], [24, 8, 8, 8]]],
  [0xffffff, [[9, 12, 2, 1], [13, 12, 2, 1]]],
  [0x4a3a9a, [[10, 12, 1, 1], [13, 12, 1, 1]]],
  [0x6a4030, [[11, 14, 2, 1]]],
  [0x2f9e9e, [part(16, 16, 8, 12, 4), [40, 16, 16, 8], [32, 48, 16, 8]]],
  [0x3b3a8f, [part(0, 16, 4, 12, 4), part(16, 48, 4, 12, 4)]],
  [0x555555, [[0, 29, 16, 3], [16, 61, 16, 3]]],
];

export function defaultSkin(): RgbaImage {
  const width = 64, height = 64;
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [color, rects] of PAINT) {
    for (const [x0, y0, w, h] of rects) {
      for (let y = y0; y < y0 + h; y++) {
        for (let x = x0; x < x0 + w; x++) {
          const i = (y * width + x) * 4;
          data[i] = (color >> 16) & 255;
          data[i + 1] = (color >> 8) & 255;
          data[i + 2] = color & 255;
          data[i + 3] = 255;
        }
      }
    }
  }
  return { width, height, data };
}

/** The client's missing texture: a 2 × 2 magenta and black checker. */
export function missingTexture(): RgbaImage {
  const data = new Uint8ClampedArray(16);
  const mag = [0xf8, 0x00, 0xf8, 255], blk = [0, 0, 0, 255];
  [mag, blk, blk, mag].forEach((c, i) => { data.set(c, i * 4); });
  return { width: 2, height: 2, data };
}
