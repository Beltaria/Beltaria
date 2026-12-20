// Palette extraction of the palette page: the unique opaque colours of an image, counted, classified
// by hue family and sorted by CIE L* (dark to light). Pixels are plain RGBA bytes.
import { classifyColorFamilyForPalette, rgbToHex, rgbToHsl, rgbToLab, hexToRgb, type ColourFamily, type Hsl, type Lab } from '../../core/colour';
import type { RgbaImage } from '../textures/strip';

/** Pixels with an alpha below this are transparent for every rule of the page. */
export const ALPHA_MIN = 16;

export interface PaletteColour {
  /** "#RRGGBB", upper case: the key every selection, mapping and override uses. */
  readonly hex: string;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly hsl: Hsl;
  readonly lab: Lab;
  /** Pixels of this colour (1 for a colour added by hand). */
  readonly count: number;
  readonly family: ColourFamily;
}

/** Hex to colour, in the page's order (iteration order is meaningful). */
export type Palette = ReadonlyMap<string, PaletteColour>;

/** 24-bit key of an RGB triple (no allocation, a small integer). */
export const packRgb = (r: number, g: number, b: number): number => (r << 16) | (g << 8) | b;

/**
 * The packed key of a hex string only when the page's string comparison would match a pixel: a pixel
 * reads as rgbToHex(r, g, b), so a key such as "#ff0000" (lower case) or "#F00" never matches one.
 */
export function pixelKeyOfHex(hex: string): number | null {
  const { r, g, b } = hexToRgb(hex);
  return rgbToHex(r, g, b) === hex ? packRgb(r, g, b) : null;
}

/** A palette entry for one colour, as the page builds it (extraction, or a colour added by hand). */
export function paletteColour(r: number, g: number, b: number, count: number): PaletteColour {
  const hex = rgbToHex(r, g, b);
  return { hex, r, g, b, hsl: rgbToHsl(r, g, b), lab: rgbToLab(r, g, b), count, family: classifyColorFamilyForPalette(hex) };
}

/**
 * Unique colours of the pixels with alpha >= 16, counted, sorted by L* ascending; colours with the
 * same L* keep the order of their first pixel (stable sort, as the page).
 * Hot loop: one pass over the bytes keyed by a packed integer; allocation happens per new colour only.
 */
export function extractPalette(img: RgbaImage): Palette {
  const d = img.data;
  const slotOf = new Map<number, number>();
  const keys: number[] = [];
  const counts: number[] = [];
  for (let i = 0; i < d.length; i += 4) {
    if ((d[i + 3] ?? 0) < ALPHA_MIN) continue;
    const key = packRgb(d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0);
    const slot = slotOf.get(key);
    if (slot === undefined) {
      slotOf.set(key, keys.length);
      keys.push(key);
      counts.push(1);
    } else {
      counts[slot] = (counts[slot] ?? 0) + 1;
    }
  }
  const colours = keys.map((key, slot) => paletteColour((key >> 16) & 255, (key >> 8) & 255, key & 255, counts[slot] ?? 0));
  colours.sort((a, b) => a.lab.L - b.lab.L);
  return new Map(colours.map((c) => [c.hex, c]));
}

/**
 * The page's "+ Couleur": the colour input's value upper-cased; the palette gets it (count 1, at the
 * end, not re-sorted) unless the key is already there. The value is not validated (kept as on the
 * page): an unparseable value becomes a black entry under the raw upper-cased key.
 */
export function addCustomColour(palette: Palette, inputValue: string): { palette: Palette; hex: string } {
  const hex = inputValue.toUpperCase();
  if (palette.has(hex)) return { palette, hex };
  const { r, g, b } = hexToRgb(hex);
  const entry: PaletteColour = { ...paletteColour(r, g, b, 1), hex, family: classifyColorFamilyForPalette(hex) };
  const next = new Map(palette);
  next.set(hex, entry);
  return { palette: next, hex };
}

export interface FamilyGroup {
  readonly family: ColourFamily;
  /** Member hexes in palette order. */
  readonly hexes: readonly string[];
}

/** Families present in the palette, sorted by the family's order (the chips of both images). */
export function familyGroups(palette: Palette): FamilyGroup[] {
  const groups = new Map<string, { family: ColourFamily; hexes: string[] }>();
  for (const col of palette.values()) {
    let g = groups.get(col.family.id);
    if (!g) {
      g = { family: col.family, hexes: [] };
      groups.set(col.family.id, g);
    }
    g.hexes.push(col.hex);
  }
  return [...groups.values()].sort((a, b) => a.family.order - b.family.order);
}
