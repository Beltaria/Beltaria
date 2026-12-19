// The 1.8.9 client's text metrics: how wide it thinks a string is, and how far its pen really moves.
// Used to predict where icons land in chat, tab and above heads. Pure arithmetic over byte tables.
import { BACKSPACE_SIZE, size } from './atlas';

/** The client's ascii.png lookup string (256 characters), verbatim. */
export const ASCII_TABLE =
  "ÀÁÂÈÊËÍÓÔÕÚßãõğİıŒœŞşŴŵžȇ\u0000\u0000\u0000\u0000\u0000\u0000\u0000 !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~\u0000ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αβΓπΣσμτΦΘΩδ∞∅∈∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u0000";
/** Colour and style codes after the section sign, in the client's order. */
export const STYLE_CODES = '0123456789abcdefklmnor';

/** Width byte of character `c` in the width table. */
export type SizeOf = (c: number) => number;
/** Width of ascii.png entry `index` for character `c`. */
export type AsciiWidth = (index: number, c: number) => number;

/** Index of `c` in ASCII_TABLE, or -1. */
export function asciiIndex(c: number): number {
  return ASCII_TABLE.indexOf(String.fromCharCode(c));
}

/** Start column of a width byte: the table is signed bytes, so the high nibble is sign-extended before the shift. */
export function javaStart(b: number): number {
  return ((b << 24) >> 24) >>> 4;
}

/** Width the client reports for a unicode-page character; an end past 7 counts as 15 from column 0. */
export function unicodeCharWidth(byte: number): number {
  const b = byte & 255;
  if (b === 0) return 0;
  let j = javaStart(b);
  let k = b & 15;
  if (k > 7) {
    k = 15;
    j = 0;
  }
  k++;
  return Math.trunc((k - j) / 2) + 1;
}

/** Width the client draws for a unicode-page character (a float). */
export function unicodeRenderWidth(byte: number): number {
  const b = byte & 255;
  if (b === 0) return 0;
  return ((b & 15) + 1 - javaStart(b)) / 2 + 1;
}

/** What the pen really moves: the drawn width truncated. */
export function unicodeAdvance(byte: number): number {
  return Math.trunc(unicodeRenderWidth(byte));
}

/** Reported width of one character: -1 for the section sign, 4 for a space. */
export function charWidth(c: number, sizeOf: SizeOf, asciiWidth: AsciiWidth): number {
  if (c === 167) return -1;
  if (c === 32) return 4;
  const j = asciiIndex(c);
  if (c > 0 && j !== -1) return asciiWidth(j, c);
  return unicodeCharWidth(sizeOf(c));
}

/** Reported width of a string: a negative width is taken as a code and the next character skipped; bold adds one. */
export function stringWidth(text: string, sizeOf: SizeOf, asciiWidth: AsciiWidth): number {
  let w = 0;
  let bold = false;
  for (let i = 0; i < text.length; i++) {
    let k = charWidth(text.charCodeAt(i), sizeOf, asciiWidth);
    if (k < 0 && i < text.length - 1) {
      const c = text.charCodeAt(++i);
      if (c !== 108 && c !== 76) {
        if (c === 114 || c === 82) bold = false;
      } else bold = true;
      k = 0;
    }
    w += k;
    if (bold && k > 0) w++;
  }
  return w;
}

/**
 * Where the pen ends after drawing `text`, without drawing. A colour code (or an unknown one) clears
 * bold, `l` sets it, `r` clears it.
 */
export function drawnAdvance(text: string, sizeOf: SizeOf, asciiWidth: AsciiWidth): number {
  let x = 0;
  let bold = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 167 && i + 1 < text.length) {
      const k = STYLE_CODES.indexOf(text.charAt(i + 1).toLowerCase());
      if (k < 16) bold = false;
      else if (k === 17) bold = true;
      else if (k === 21) bold = false;
      i++;
      continue;
    }
    const j = asciiIndex(c);
    let f = c === 32 ? 4 : j !== -1 ? asciiWidth(j, c) : unicodeRenderWidth(sizeOf(c));
    if (bold) f++;
    x += Math.trunc(f);
  }
  return x;
}

/** The client's 32 text colours as 0xRRGGBB: 0-15 normal, 16-31 their shadows. */
export function mcColorTable(): number[] {
  const t: number[] = [];
  for (let i = 0; i < 32; i++) {
    const j = ((i >> 3) & 1) * 85;
    let k = ((i >> 2) & 1) * 170 + j;
    let l = ((i >> 1) & 1) * 170 + j;
    let m = (i & 1) * 170 + j;
    if (i === 6) k += 85;
    if (i >= 16) {
      k = (k / 4) | 0;
      l = (l / 4) | 0;
      m = (m / 4) | 0;
    }
    t.push(((k & 255) << 16) | ((l & 255) << 8) | (m & 255));
  }
  return t;
}

/** Per-character widths read from ascii.png pixels (RGBA, w x h): rightmost drawn column, scaled to 8. */
export function asciiWidths(rgba: ArrayLike<number>, w: number, h: number): number[] {
  const cw = w / 16;
  const ch = h / 16;
  const f = 8 / cw;
  const out: number[] = [];
  for (let c = 0; c < 256; c++) {
    const cx = c % 16;
    const cy = (c / 16) | 0;
    let col: number;
    for (col = cw - 1; col >= 0; col--) {
      let empty = true;
      for (let y = 0; y < ch && empty; y++) if (rgba[((cy * ch + y) * w + cx * cw + col) * 4 + 3] !== 0) empty = false;
      if (!empty) break;
    }
    col++;
    out.push(Math.trunc(0.5 + col * f) + 1);
  }
  return out;
}

/** Where the next piece starts after a piece `width` x `height` and its join. */
export function joinAdvance(width: number, height: number): number {
  return unicodeAdvance(size(width, height)) + unicodeAdvance(BACKSPACE_SIZE) + unicodeAdvance(0);
}
