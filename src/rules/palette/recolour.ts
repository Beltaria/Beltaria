// Pixel operations of the palette page on plain RGBA bytes: the recoloured result, the blink
// highlight of the selection, and the pipette's pixel under the pointer.
import { hexToRgb, rgbToHex } from '../../core/colour';
import type { RgbaImage } from '../textures/strip';
import { ALPHA_MIN, packRgb, pixelKeyOfHex } from './extract';

/** Packed source key to packed target colour; keys that no pixel can match are left out. */
function packedMapping(mapping: ReadonlyMap<string, string>): Map<number, number> {
  const out = new Map<number, number>();
  for (const [src, dst] of mapping) {
    const key = pixelKeyOfHex(src);
    if (key === null) continue;
    const { r, g, b } = hexToRgb(dst);
    out.set(key, packRgb(r, g, b));
  }
  return out;
}

/**
 * The result image: a copy of the source where every pixel with alpha >= 16 whose colour is a
 * mapping key takes the mapped RGB (alpha kept). With `comparing` (the "hold to compare" button) or
 * an empty mapping the copy is unchanged. A target value that does not parse reads as black, as
 * on the page. Hot loop: one Map<number, number> lookup per pixel, no allocation.
 */
export function applyMapping(src: RgbaImage, mapping: ReadonlyMap<string, string>, comparing = false): RgbaImage {
  const data = new Uint8ClampedArray(src.data);
  const out: RgbaImage = { width: src.width, height: src.height, data };
  if (comparing || mapping.size === 0) return out;
  const map = packedMapping(mapping);
  if (map.size === 0) return out;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < ALPHA_MIN) continue;
    const target = map.get(packRgb(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0));
    if (target === undefined) continue;
    data[i] = (target >> 16) & 255;
    data[i + 1] = (target >> 8) & 255;
    data[i + 2] = target & 255;
  }
  return out;
}

/**
 * The image 1 display during the blink's white phase: selected colours (alpha >= 16) painted white.
 * The page does this only when the blink box is checked, the phase is on and the selection is not
 * empty; otherwise it shows the image as is (return `src` unchanged then).
 */
export function highlightSelection(src: RgbaImage, selection: ReadonlySet<string>): RgbaImage {
  const data = new Uint8ClampedArray(src.data);
  const keys = new Set<number>();
  for (const hex of selection) {
    const key = pixelKeyOfHex(hex);
    if (key !== null) keys.add(key);
  }
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < ALPHA_MIN) continue;
    if (!keys.has(packRgb(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0))) continue;
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
  }
  return { width: src.width, height: src.height, data };
}

/** Whether the page paints the highlight on this render (blink box, phase, non-empty selection). */
export function shouldHighlight(blinkChecked: boolean, blinkPhase: boolean, selectionSize: number): boolean {
  return selectionSize > 0 && blinkChecked && blinkPhase;
}

/** Period of the page's blink timer, in ms. */
export const BLINK_MS = 450;

/**
 * The blink timer's tick: the phase flips only while the box is checked and something is selected
 * (the page then re-renders image 1). Unticking the box sets the phase to false at once.
 */
export function blinkTick(blinkChecked: boolean, blinkPhase: boolean, selectionSize: number): boolean {
  return blinkChecked && selectionSize > 0 ? !blinkPhase : blinkPhase;
}

/** On-screen box of the displayed canvas (getBoundingClientRect). */
export interface ScreenRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Image pixel under a pointer position, or null outside the image or for an empty box. */
export function pointerToPixel(img: { readonly width: number; readonly height: number }, rect: ScreenRect, clientX: number, clientY: number): { x: number; y: number } | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = Math.floor(((clientX - rect.left) / rect.width) * img.width);
  const y = Math.floor(((clientY - rect.top) / rect.height) * img.height);
  if (x < 0 || x >= img.width || y < 0 || y >= img.height) return null;
  return { x, y };
}

/** The pipette's colour at a pixel: "#RRGGBB", or null when its alpha is below 16. */
export function colourAt(img: RgbaImage, x: number, y: number): string | null {
  const idx = (y * img.width + x) * 4;
  if ((img.data[idx + 3] ?? 0) < ALPHA_MIN) return null;
  return rgbToHex(img.data[idx] ?? 0, img.data[idx + 1] ?? 0, img.data[idx + 2] ?? 0);
}

/** Pointer to colour, as the page's hover badge and canvas clicks read it. */
export function hexAtPointer(img: RgbaImage, rect: ScreenRect, clientX: number, clientY: number): string | null {
  const p = pointerToPixel(img, rect, clientX, clientY);
  return p ? colourAt(img, p.x, p.y) : null;
}
