// Checks run where untrusted input enters the sprites screen (file bytes, decoded sizes, typed ids and
// sizes), before the rules see it, and the one writer of .mcmeta text. Each limit is here with its reason;
// the rules themselves are left as they are (their old-page defects stay pinned there).
import { exportProblem, exportProblemText, type ExportNames } from '../../src/rules/textures/names';
import type { McmetaObject } from '../../src/rules/textures/mcmeta';

/**
 * Limits. The old pages had none: a big file froze or crashed the tab. They are set for the memory of one
 * browser tab and the canvas limits, far above any Minecraft 1.8 texture (16 to 512 px a side).
 */
export const LIMITS = Object.freeze({
  /** Any dropped or picked file: read whole into memory before decoding. */
  maxFileBytes: 32 * 1024 * 1024,
  /** GIF logical screen and frame side. */
  gifMaxSide: 2048,
  /** GIF frames: each one becomes a full RGBA frame. */
  gifMaxFrames: 512,
  /** GIF frames x width x height: the composited frames held in memory (64 MiB of RGBA). */
  gifMaxPixels: 16 * 1024 * 1024,
  /** Output strip: area (64 MiB of RGBA) and side, within what every browser canvas encodes. */
  stripMaxPixels: 16 * 1024 * 1024,
  stripMaxSide: 16384,
  /** Item animated by the forge: the frames are generated on the page thread at every setting change. */
  forgeMaxSide: 512,
  /** Texture checked by the validator. */
  verifyMaxPixels: 16 * 1024 * 1024,
  verifyMaxSide: 16384,
  /** A .mcmeta is a few dozen bytes; 1 MiB leaves room for long frame lists. */
  mcmetaMaxBytes: 1024 * 1024,
});

const mib = (bytes: number): string => String(Math.round(bytes / (1024 * 1024)));

/** Why a file is refused for its size, or null. */
export function fileSizeProblem(name: string, size: number): string | null {
  if (size <= LIMITS.maxFileBytes) return null;
  return `« ${name} » : ${mib(size)} Mo, au plus ${mib(LIMITS.maxFileBytes)} Mo.`;
}

/** Width and height from a PNG header (IHDR), read before any decoding; null when it is not a PNG. */
export function pngSize(bytes: Uint8Array): { readonly width: number; readonly height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return null;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

/** Why an image of this size is refused, or null. */
export function imageSizeProblem(name: string, width: number, height: number, maxSide: number, maxPixels = Infinity): string | null {
  if (width <= maxSide && height <= maxSide && width * height <= maxPixels) return null;
  const area = maxPixels === Infinity ? '' : ` et ${String(maxPixels)} pixels`;
  return `« ${name} » : ${String(width)}×${String(height)} px, au plus ${String(maxSide)} px de côté${area}.`;
}

/** The old page's own message when the strip is too large, now given before drawing anything. */
export function stripSizeProblem(width: number, height: number): string | null {
  if (width <= LIMITS.stripMaxSide && height <= LIMITS.stripMaxSide && width * height <= LIMITS.stripMaxPixels) return null;
  return `Erreur : SpriteSheet trop grand (${String(width)}x${String(height)} px). Réduisez la taille.`;
}

/** Why an id made only of dots is refused (it would name "." or ".." as a folder), or null. */
export function dotsIdProblem(cat: string, id: string): string | null {
  if (id === '' || !/^\.+$/.test(id)) return null;
  return `« ${id} » : un identifiant fait seulement de points désignerait un dossier spécial (${cat}/${id}/) ; renommez-le.`;
}

/** What blocks the entry zip, in French: an id of dots first, then the rules' own checks. */
export function entryProblemText(cat: string, id: string, names: ExportNames): string | null {
  const dots = dotsIdProblem(cat, id);
  if (dots) return dots;
  const p = exportProblem(cat, id, names);
  return p ? exportProblemText(p) : null;
}

export class McmetaWriteError extends Error {
  override readonly name = 'McmetaWriteError';
}

/** The only writer of .mcmeta text on this screen: every number must be finite, or nothing is written. */
export function mcmetaText(obj: McmetaObject | { readonly animation: { readonly frametime: number; readonly interpolate: boolean } }, pretty: boolean): string {
  const walk = (v: unknown, path: string): void => {
    if (typeof v === 'number' && !Number.isFinite(v)) throw new McmetaWriteError(`.mcmeta refusé : ${path} vaut ${String(v)}.`);
    if (v !== null && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, path + '.' + k);
  };
  walk(obj, 'mcmeta');
  return pretty ? JSON.stringify(obj, null, 2) : JSON.stringify(obj);
}
