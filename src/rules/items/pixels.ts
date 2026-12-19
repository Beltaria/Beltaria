// Pixel rules on plain RGBA data: the 1.8 client's skin conversion, armor layer proportions, and the
// voxel viewer's cells. Decoding images is the caller's job (no DOM here).
import { fail } from './common';

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  /** width * height * 4 bytes, row-major, RGBA. */
  readonly data: Uint8ClampedArray;
}

function checkImage(img: RgbaImage, what: string): void {
  if (!Number.isInteger(img.width) || !Number.isInteger(img.height) || img.width < 0 || img.height < 0) {
    fail(`${what} : dimensions ${String(img.width)} × ${String(img.height)} invalides`);
  }
  if (img.data.length !== img.width * img.height * 4) fail(`${what} : ${String(img.data.length)} octets pour ${String(img.width)} × ${String(img.height)} pixels RGBA`);
}

/** The left limbs a 64x32 skin receives, mirrored from the right ones: dx1, dy1, dx2, dy2, sx1, sy1, sx2, sy2. */
const LEGACY_SKIN_COPIES: readonly (readonly [number, number, number, number, number, number, number, number])[] = [
  [24, 48, 20, 52, 4, 16, 8, 20], [28, 48, 24, 52, 8, 16, 12, 20], [20, 52, 16, 64, 8, 20, 12, 32],
  [24, 52, 20, 64, 4, 20, 8, 32], [28, 52, 24, 64, 0, 20, 4, 32], [32, 52, 28, 64, 12, 20, 16, 32],
  [40, 48, 36, 52, 44, 16, 48, 20], [44, 48, 40, 52, 48, 16, 52, 20], [36, 52, 32, 64, 48, 20, 52, 32],
  [40, 52, 36, 64, 44, 20, 48, 32], [44, 52, 40, 64, 40, 20, 44, 32], [48, 52, 44, 64, 52, 20, 56, 32],
];

/**
 * A loaded skin as the 1.8 client stores it: 64x64. A 64x32 skin gets its left limbs mirrored from
 * the right ones; then fixed areas are forced opaque, and the overlay areas are cleared only when
 * they hold no transparency at all. Returns a new 64x64 image; the input is not changed.
 */
export function convertSkin(img: RgbaImage): RgbaImage {
  checkImage(img, 'peau');
  if (img.width !== 64 || (img.height !== 64 && img.height !== 32)) {
    fail(`peau ${String(img.width)} × ${String(img.height)} refusée : le client 1.8 attend 64 × 64 ou 64 × 32`);
  }
  const px = new Uint8ClampedArray(64 * 64 * 4);
  px.set(img.data);
  // Mirrored copy: dx1 > dx2 flips horizontally. The source area is read in full before writing.
  const copy = (dx1: number, dy1: number, dx2: number, dy2: number, sx1: number, sy1: number): void => {
    const w = Math.abs(dx2 - dx1);
    const h = Math.abs(dy2 - dy1);
    const src: Uint8ClampedArray[] = [];
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const k = ((sy1 + j) * 64 + sx1 + i) * 4;
        src.push(px.slice(k, k + 4));
      }
    }
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const x = dx1 < dx2 ? dx1 + i : dx1 - 1 - i;
        const y = dy1 < dy2 ? dy1 + j : dy1 - 1 - j;
        px.set(src[j * w + i] as Uint8ClampedArray, (y * 64 + x) * 4);
      }
    }
  };
  if (img.height === 32) LEGACY_SKIN_COPIES.forEach((a) => { copy(a[0], a[1], a[2], a[3], a[4], a[5]); });
  const area = (x1: number, y1: number, x2: number, y2: number, fn: (k: number) => void): void => {
    for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) fn((y * 64 + x) * 4);
  };
  const opaque = (x1: number, y1: number, x2: number, y2: number): void => {
    area(x1, y1, x2, y2, (k) => {
      px[k + 3] = 255;
    });
  };
  const transparent = (x1: number, y1: number, x2: number, y2: number): void => {
    const seen = { translucent: false };
    area(x1, y1, x2, y2, (k) => {
      if ((px[k + 3] as number) < 128) seen.translucent = true;
    });
    if (!seen.translucent) {
      area(x1, y1, x2, y2, (k) => {
        px[k + 3] = 0;
      });
    }
  };
  opaque(0, 0, 32, 16);
  transparent(32, 0, 64, 32);
  opaque(0, 16, 64, 32);
  transparent(0, 32, 16, 48);
  transparent(16, 32, 40, 48);
  transparent(40, 32, 56, 48);
  transparent(0, 48, 16, 64);
  opaque(16, 48, 48, 64);
  transparent(48, 48, 64, 64);
  return { width: 64, height: 64, data: px };
}

export interface ArmorLayerProblem {
  readonly which: string;
  readonly width: number;
  readonly height: number;
  /** French text for the screen. */
  readonly text: string;
}

/** The client reads armor layers with normalised 64x32 UVs: any 2:1 size works, anything else is distorted. */
export function armorProblem(width: number, height: number, which: string): ArmorLayerProblem | null {
  if (width === height * 2) return null;
  return { which, width, height, text: `${which} : ${String(width)} × ${String(height)}, rapport 2:1 attendu (64 × 32, 128 × 64, 512 × 256…), aperçu déformé` };
}

/** Frames of a single image in the voxel viewer: a vertical strip of squares when taller than wide and a multiple. */
export function voxelFrameCount(width: number, height: number): number {
  return height > width && height % width === 0 ? height / width : 1;
}

/** Height of one frame: the width for a strip, the full height for a single (possibly non-square) image. */
export function voxelFrameHeight(width: number, height: number): number {
  return voxelFrameCount(width, height) > 1 ? width : height;
}

export interface VoxelCell {
  readonly x: number;
  readonly y: number;
  /** 0xRRGGBB. */
  readonly color: number;
}

/**
 * Cells of one voxel frame: one per pixel with alpha above 10, centred on the frame (Y up).
 * sx, sy, width, height: the frame's area in the image; pixels outside the image count as transparent.
 */
export function voxelCells(img: RgbaImage, sx: number, sy: number, width: number, height: number): VoxelCell[] {
  checkImage(img, 'image');
  const out: VoxelCell[] = [];
  const ox = width / 2;
  const oy = height / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ix = sx + x;
      const iy = sy + y;
      if (ix < 0 || iy < 0 || ix >= img.width || iy >= img.height) continue;
      const k = (iy * img.width + ix) * 4;
      const a = img.data[k + 3] as number;
      if (a > 10) {
        const color = ((img.data[k] as number) << 16) | ((img.data[k + 1] as number) << 8) | (img.data[k + 2] as number);
        out.push({ x: x - ox + 0.5, y: -(y - oy + 0.5), color });
      }
    }
  }
  return out;
}

/** In-game preview scale: 0.8 for a 16 px item, smaller for larger textures. */
export function voxelInGameScale(baseItemSize: number): number {
  return 0.8 * (16 / baseItemSize);
}

/** Order of a sequence of frame files. */
export function sortFrameFiles(names: readonly string[]): string[] {
  return [...names].sort((a, b) => a.localeCompare(b));
}
