// Input checks of the palette page (file type, decoded size, slider text) and the boundary
// functions the port adds for untrusted input. The page's own checks are kept as they are.
// Every refusal text is shown as a 'warn' toast; a decoder failure shows TOASTS.decodeError.
import type { RgbaImage } from '../textures/strip';
import type { MappingSettings } from './mapping';
import { TOASTS, tooBig } from './labels';

/** Largest pixel count the page accepts (4096 x 4096). */
export const MAX_PIXELS = 16777216;

/** The page's first refusal: a MIME type that does not start with "image/". */
export function fileTypeRefusal(mimeType: string): string | null {
  return mimeType.startsWith('image/') ? null : TOASTS.notAnImage;
}

/**
 * The page's size refusal after decoding (`!w || !h || w * h > 16777216`), message or null.
 * Kept as on the page: negative or fractional sizes pass (a browser decoder never reports them).
 */
export function sizeRefusal(w: number, h: number): string | null {
  return !w || !h || w * h > MAX_PIXELS ? tooBig(w, h) : null;
}

/**
 * Boundary for images that do not come from a browser decoder: positive integer sizes, at most
 * MAX_PIXELS, and exactly width * height * 4 bytes. Returns the reason of a refusal, or null.
 * Call it before any palette function, which trusts its image.
 */
export function imageRefusal(img: RgbaImage): string | null {
  const { width: w, height: h } = img;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0 || w * h > MAX_PIXELS) return tooBig(w, h);
  if (img.data.length !== w * h * 4) return `Image incohérente : ${String(img.data.length)} octets pour ${String(w)}×${String(h)} px.`;
  return null;
}

/** Ranges of the page's sliders (min, max, default), as written in its HTML. */
export const SLIDERS = {
  tolerance: { min: 0, max: 45, value: 0 },
  lightnessOffset: { min: -40, max: 40, value: 0 },
  saturationOffset: { min: -50, max: 50, value: 0 },
  contrastScale: { min: 40, max: 180, value: 100 },
  hueShiftDeg: { min: 0, max: 30, value: 6 },
} as const;

/** What the page reads from a slider's text: parseInt, anything unparseable is 0. */
export function sliderNumber(text: string): number {
  return parseInt(text, 10) || 0;
}

/**
 * Boundary for settings that do not come from the page's sliders: a non-finite value becomes the
 * slider's default, then each value is rounded and clamped to its slider's range. The core
 * `computeMapping` trusts its settings: a NaN there yields "#NANNANNAN" targets (black pixels).
 */
export function boundedSettings(s: MappingSettings): MappingSettings {
  const fix = (v: number, r: { min: number; max: number; value: number }): number =>
    Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, Math.round(v))) : r.value;
  return {
    mappingMode: s.mappingMode,
    invertGradient: s.invertGradient,
    lightnessOffset: fix(s.lightnessOffset, SLIDERS.lightnessOffset),
    saturationOffset: fix(s.saturationOffset, SLIDERS.saturationOffset),
    contrastScale: fix(s.contrastScale, SLIDERS.contrastScale),
    hueShiftDeg: fix(s.hueShiftDeg, SLIDERS.hueShiftDeg),
  };
}
