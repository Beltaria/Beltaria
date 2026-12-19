/**
 * Colour helpers extracted verbatim (same formulas, same rounding) from the tool pages.
 * Where pages had the same name with different bodies, each variant keeps its own explicit name.
 * All functions are pure and take 8-bit sRGB channels unless stated.
 */

export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** Hue 0..360, saturation 0..100, lightness 0..100. */
export interface Hsl {
  readonly h: number;
  readonly s: number;
  readonly l: number;
}

export interface Lab {
  readonly L: number;
  readonly a: number;
  readonly b: number;
}

export interface ColourFamily {
  readonly id: string;
  readonly name: string;
  readonly badge: string;
  readonly order: number;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** "#RRGGBB" upper case; channels are rounded then clamped to 0..255. */
export function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/**
 * Variant used by the fusion page: no rounding, no clamping. Channels must already be integers in
 * 0..255, otherwise the output is not a valid colour (kept as on the page).
 */
export function rgbToHexUnchecked(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/**
 * Parses hex with parseInt(…, 16): leading "#" dropped once, whitespace trimmed, no 3-digit expansion
 * ("#FFF" reads as 0x000FFF), trailing junk ignored, anything unparseable gives black, bits above 24 ignored.
 */
export function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '').trim();
  const n = parseInt(clean, 16) || 0;
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHsl(r: number, g: number, b: number): Hsl {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

/** HSL (degrees, percent, percent; hue wraps, s and l clamped) to rounded 8-bit RGB. */
export function hslToRgb(h: number, s: number, l: number): Rgb {
  h = ((h % 360) + 360) % 360;
  s = clamp(s, 0, 100) / 100;
  l = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) {
    r = c;
    g = x;
  } else if (h < 120) {
    r = x;
    g = c;
  } else if (h < 180) {
    g = c;
    b = x;
  } else if (h < 240) {
    g = x;
    b = c;
  } else if (h < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

/** Fusion-page variant of rgbToHsl: tuple [h, s, l], every component in 0..1. */
export function rgbToHslUnit(r: number, g: number, b: number): readonly [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, l];
}

/** Fusion-page variant of hslToRgb: inputs in 0..1 (no clamping), returns the tuple [r, g, b] rounded. */
export function hslUnitToRgb(h: number, s: number, l: number): readonly [number, number, number] {
  let r: number;
  let g: number;
  let b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const hue2rgb = (p: number, q: number, t: number): number => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

/**
 * Family classification of the animation page: used to separate blade/head from handle colours.
 * Grey threshold is s <= 15; ids, names, badges and orders differ from the palette variant.
 */
export function classifyColorFamilyForAnimation(hex: string): ColourFamily {
  const { r, g, b } = hexToRgb(hex);
  const { h, s, l } = rgbToHsl(r, g, b);
  if (l <= 12) return { id: 'outline', name: 'Contours Noirs', badge: '#1e293b', order: 99 };
  if (s <= 15) return { id: 'metal', name: 'Gris / Métal', badge: '#94a3b8', order: 50 };
  if (h >= 340 || h < 18) return { id: 'red', name: 'Rouge / Sanguin', badge: '#ef4444', order: 2 };
  if (h >= 18 && h < 68) return { id: 'gold', name: 'Or / Bois', badge: '#f59e0b', order: 3 };
  if (h >= 68 && h < 165) return { id: 'green', name: 'Vert / Viridium', badge: '#22c55e', order: 4 };
  if (h >= 165 && h < 255) return { id: 'blue', name: 'Bleu / Cryolithe', badge: '#38bdf8', order: 5 };
  return { id: 'purple', name: 'Violet / Améthyste', badge: '#d946ef', order: 1 };
}

/** Family classification of the palette page: grey threshold s <= 14, other ids, badges and orders. */
export function classifyColorFamilyForPalette(hex: string): ColourFamily {
  const { r, g, b } = hexToRgb(hex);
  const { h, s, l } = rgbToHsl(r, g, b);
  if (l <= 12) return { id: 'dark_outline', name: 'Contours / Noir', badge: '#1e293b', order: 99 };
  if (s <= 14) return { id: 'neutral_grey', name: 'Gris / Métal', badge: '#94a3b8', order: 90 };
  if (h >= 340 || h < 18) return { id: 'red_sanguine', name: 'Rouge / Sanguin', badge: '#ef4444', order: 1 };
  if (h >= 18 && h < 68) return { id: 'gold_amber', name: 'Or / Ambre', badge: '#f59e0b', order: 2 };
  if (h >= 68 && h < 165) return { id: 'green_poison', name: 'Vert / Émeraude', badge: '#22c55e', order: 3 };
  if (h >= 165 && h < 255) return { id: 'blue_cryo', name: 'Bleu / Azur', badge: '#3b82f6', order: 4 };
  return { id: 'purple_amethyst', name: 'Violet / Magenta', badge: '#d946ef', order: 5 };
}

// ---- Oklab (fusion page) ----

/** One 8-bit sRGB channel to linear light, 0..1. */
export function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** Linear light (clamped to 0..1) to a rounded 8-bit sRGB channel. */
export function linearToSrgb(v: number): number {
  const clamped = Math.max(0, Math.min(1, v));
  const s = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(255, s * 255)));
}

/** sRGB (0..255) to Oklab [L, a, b]. */
export function rgbToOklab(r: number, g: number, b: number): readonly [number, number, number] {
  const rl = srgbToLinear(r);
  const gl = srgbToLinear(g);
  const bl = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
  const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
  const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Oklab to rounded, clamped 8-bit sRGB [r, g, b]. */
export function oklabToRgb(L: number, a: number, b: number): readonly [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const rl = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gl = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return [linearToSrgb(rl), linearToSrgb(gl), linearToSrgb(bl)];
}

// ---- CIE L*a*b* (D65, palette page) ----

/** sRGB (0..255) to CIE L*a*b*, D65 white point, with the page's 4-digit matrix constants. */
export function rgbToLab(r: number, g: number, b: number): Lab {
  let rn = r / 255;
  let gn = g / 255;
  let bn = b / 255;
  rn = rn > 0.04045 ? Math.pow((rn + 0.055) / 1.055, 2.4) : rn / 12.92;
  gn = gn > 0.04045 ? Math.pow((gn + 0.055) / 1.055, 2.4) : gn / 12.92;
  bn = bn > 0.04045 ? Math.pow((bn + 0.055) / 1.055, 2.4) : bn / 12.92;
  const x = (rn * 0.4124 + gn * 0.3576 + bn * 0.1805) / 0.95047;
  const y = (rn * 0.2126 + gn * 0.7152 + bn * 0.0722) / 1.0;
  const z = (rn * 0.0193 + gn * 0.1192 + bn * 0.9505) / 1.08883;
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

/** CIE L*a*b* to rounded, clamped 8-bit sRGB. */
export function labToRgb(L: number, a: number, b: number): Rgb {
  let y = (L + 16) / 116;
  let x = a / 500 + y;
  let z = y - b / 200;
  const fInv = (t: number): number => {
    const t3 = t * t * t;
    return t3 > 0.008856 ? t3 : (t - 16 / 116) / 7.787;
  };
  x = 0.95047 * fInv(x);
  y = 1.0 * fInv(y);
  z = 1.08883 * fInv(z);
  const r = x * 3.2406 + y * -1.5372 + z * -0.4986;
  const g = x * -0.9689 + y * 1.8758 + z * 0.0415;
  const bl = x * 0.0557 + y * -0.204 + z * 1.057;
  const toSrgb = (c: number): number => (c > 0.0031308 ? 1.055 * Math.pow(c, 1 / 2.4) - 0.055 : 12.92 * c);
  return {
    r: clamp(Math.round(toSrgb(r) * 255), 0, 255),
    g: clamp(Math.round(toSrgb(g) * 255), 0, 255),
    b: clamp(Math.round(toSrgb(bl) * 255), 0, 255),
  };
}

/** Euclidean distance in L*a*b* (CIE76). */
export function deltaE(lab1: Lab, lab2: Lab): number {
  const dL = lab1.L - lab2.L;
  const da = lab1.a - lab2.a;
  const db = lab1.b - lab2.b;
  return Math.sqrt(dL * dL + da * da + db * db);
}
