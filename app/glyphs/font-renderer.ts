// A port of the 1.8.9 client's text drawing (renderStringAtPos, renderDefaultChar, renderUnicodeChar)
// over an abstract drawing surface, so that the pixel logic is testable without a browser. The canvas
// adapter lives in preview-canvas.ts. Our font pages are drawn exactly; Latin text is exact when the
// client's ascii.png is loaded, otherwise drawn with a fallback web font (the surface's `text`).
import type { Atlas } from '../../src/rules/glyphs/atlas';
import { SIZES_LENGTH } from '../../src/rules/glyphs/atlas';
import { asciiIndex, javaStart, mcColorTable, STYLE_CODES, unicodeCharWidth } from '../../src/rules/glyphs/font-metrics';

/** A textured quad already rasterised at one scale; `ox` is its left offset in device pixels. */
export interface QuadImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  readonly ox: number;
}

/** Where the renderer draws. Coordinates are device pixels (GUI pixels × scale). */
export interface Surface {
  /** Draws `q` with source-over blending, its top-left at (x + q.ox, y). */
  blit(q: QuadImage, x: number, y: number): void;
  /** Fills a rectangle with an ARGB colour. */
  fill(x: number, y: number, w: number, h: number, argb: number): void;
  /** Draws one character of the fallback font, GUI position (gx, gy), at scale s. */
  text(ch: string, gx: number, gy: number, rgb: number, italic: boolean, s: number): void;
}

export interface FontPageData {
  readonly data: ArrayLike<number>;
  readonly dim: number;
  readonly side: number;
}

export interface AsciiData {
  readonly size: number;
  readonly data: ArrayLike<number>;
  readonly widths: readonly number[];
}

export interface FontSetup {
  /** The generated width table (only our pages are filled). */
  readonly sizes: Uint8Array;
  readonly pages: ReadonlyMap<number, FontPageData>;
  readonly ascii: AsciiData | null;
  /** Advance of one fallback-font character, in GUI pixels. */
  readonly webCharWidth: (ch: string) => number;
}

/** The width table and pages of the generated font, as the client would load them. */
export function fontOf(atlas: Atlas | null): Pick<FontSetup, 'sizes' | 'pages'> {
  const sizes = new Uint8Array(SIZES_LENGTH);
  const pages = new Map<number, FontPageData>();
  if (atlas?.sizes) {
    for (const pg of atlas.pages) {
      pages.set(pg.page, pg);
      const first = pg.page << 8;
      sizes.set(atlas.sizes.subarray(first, first + 256), first);
    }
  }
  return { sizes, pages };
}

interface Style {
  x: number;
  y: number;
  rgb: number;
  bold: boolean;
  italic: boolean;
  under: boolean;
  strike: boolean;
}

const COLORS = mcColorTable();
const SECTION = 167;
const QUAD_HEIGHT = 7.99;

/**
 * One textured quad as GL draws it: a pixel is covered when its centre falls inside the (italic-sheared)
 * quad, and samples the nearest texel at its interpolated UV. `k` = UV units per GUI pixel (2 for unicode
 * pages, 1 for ascii.png); `texPerUnit` = texture pixels per UV unit. Returns null when nothing is drawn.
 */
export function rasterQuad(
  tex: ArrayLike<number>, texDim: number, texPerUnit: number, u0: number, v0: number, k: number,
  quadW: number, italic: boolean, rgb: number, s: number,
): QuadImage | null {
  if (quadW <= 0) return null;
  const f5 = italic ? 1 : 0;
  const x0 = Math.floor(-f5 * s) - 1;
  const x1 = Math.ceil((quadW + f5) * s) + 1;
  const H = Math.ceil(QUAD_HEIGHT * s);
  const W = x1 - x0;
  const d = new Uint8ClampedArray(W * H * 4);
  const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
  let any = false;
  for (let py = 0; py < H; py++) {
    const gy = (py + 0.5) / s;
    if (gy >= QUAD_HEIGHT) continue;
    const xl = f5 - 2 * f5 * (gy / QUAD_HEIGHT);
    const ty = Math.min(texDim - 1, Math.floor((v0 + gy * k) * texPerUnit));
    for (let px = 0; px < W; px++) {
      const gx = (x0 + px + 0.5) / s;
      if (gx < xl || gx >= xl + quadW) continue;
      const tx = Math.min(texDim - 1, Math.floor((u0 + (gx - xl) * k) * texPerUnit));
      const si = (ty * texDim + tx) * 4;
      const a = tex[si + 3] ?? 0;
      if (!a) continue;
      const di = (py * W + px) * 4;
      d[di] = ((tex[si] ?? 0) * r) / 255;
      d[di + 1] = ((tex[si + 1] ?? 0) * g) / 255;
      d[di + 2] = ((tex[si + 2] ?? 0) * b) / 255;
      d[di + 3] = a;
      any = true;
    }
  }
  return any ? { width: W, height: H, data: d, ox: x0 } : null;
}

/**
 * The preview's FontRenderer. Quads are cached per (character, colour, scale, italic) in this instance
 * (Flyweight): a new font (new icons, new ascii.png) means a new renderer, so the cache never goes stale.
 */
export class FontRenderer {
  private readonly quads = new Map<string, QuadImage | null>();

  constructor(private readonly font: FontSetup) {}

  private isOurs(c: number): boolean {
    return this.font.pages.has(c >> 8);
  }

  private asciiWidth(j: number, c: number): number {
    return this.font.ascii ? this.font.ascii.widths[j] ?? 0 : this.font.webCharWidth(String.fromCharCode(c));
  }

  /** getCharWidth: our pages exact, ascii.png exact when loaded, other text approximated. */
  charWidth(c: number): number {
    if (c === SECTION) return -1;
    if (c === 32) return 4;
    const j = asciiIndex(c);
    if (c > 0 && j !== -1) return this.asciiWidth(j, c);
    if (this.isOurs(c)) return unicodeCharWidth(this.font.sizes[c] ?? 0);
    return this.font.webCharWidth(String.fromCharCode(c));
  }

  /** getStringWidth with the preview's widths. */
  stringWidth(text: string): number {
    let w = 0;
    let bold = false;
    for (let i = 0; i < text.length; i++) {
      let k = this.charWidth(text.charCodeAt(i));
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

  private quad(key: string, make: () => QuadImage | null): QuadImage | null {
    const hit = this.quads.get(key);
    if (hit !== undefined) return hit;
    const q = make();
    this.quads.set(key, q);
    return q;
  }

  /** renderChar: draws at (st.x, st.y) in GUI pixels and returns the float advance. */
  private renderChar(out: Surface, code: number, j: number, st: Style, s: number): number {
    if (code === 32) return 4;
    if (j !== -1) {
      const a = this.font.ascii;
      if (!a) return this.webChar(out, code, st, s);
      // renderDefaultChar
      const l = a.widths[j] ?? 0;
      const f1 = l - 0.01;
      const key = 'a' + String(j) + '|' + String(st.rgb) + '|' + String(s) + '|' + String(st.italic);
      const q = this.quad(key, () =>
        rasterQuad(a.data, a.size, a.size / 128, (j % 16) * 8, ((j / 16) | 0) * 8, 1, f1 - 1, st.italic, st.rgb, s));
      if (q) out.blit(q, st.x * s, st.y * s);
      return l;
    }
    const pg = this.font.pages.get(code >> 8);
    if (!pg) return this.webChar(out, code, st, s);
    // renderUnicodeChar
    const b = this.font.sizes[code] ?? 0;
    if (b === 0) return 0;
    const start = javaStart(b);
    const f1 = (b & 15) + 1;
    const f4 = f1 - start - 0.02;
    const u0 = (code % 16) * 16 + start;
    const v0 = ((code & 255) >> 4) * 16;
    const key = 'u' + String(code) + '|' + String(st.rgb) + '|' + String(s) + '|' + String(st.italic);
    const q = this.quad(key, () => rasterQuad(pg.data, pg.dim, pg.side / 16, u0, v0, 2, f4 / 2, st.italic, st.rgb, s));
    if (q) out.blit(q, st.x * s, st.y * s);
    return (f1 - start) / 2 + 1;
  }

  private webChar(out: Surface, code: number, st: Style, s: number): number {
    const ch = String.fromCharCode(code);
    out.text(ch, st.x, st.y, st.rgb, st.italic, s);
    return this.font.webCharWidth(ch);
  }

  /** renderStringAtPos. Returns the final x, in GUI pixels. */
  renderString(out: Surface, text: string, x: number, y: number, color: number, shadow: boolean, s: number): number {
    const rgb0 = (shadow ? (color & 0xfcfcfc) >> 2 : color) & 0xffffff;
    const st: Style = { x, y, rgb: rgb0, bold: false, italic: false, under: false, strike: false };
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code === SECTION && i + 1 < text.length) {
        let k = STYLE_CODES.indexOf((text[i + 1] ?? '').toLowerCase());
        if (k < 16) {
          st.bold = st.italic = st.under = st.strike = false;
          if (k < 0) k = 15;
          if (shadow) k += 16;
          st.rgb = COLORS[k] ?? rgb0;
        } else if (k === 17) st.bold = true;
        else if (k === 18) st.strike = true;
        else if (k === 19) st.under = true;
        else if (k === 20) st.italic = true;
        else if (k === 21) {
          st.bold = st.italic = st.under = st.strike = false;
          st.rgb = rgb0;
        }
        i++;
        continue;
      }
      const j = asciiIndex(code);
      const flag = (code === 0 || j === -1) && shadow;
      if (flag) { st.x -= 1; st.y -= 1; }
      let f = this.renderChar(out, code, j, st, s);
      if (flag) { st.x += 1; st.y += 1; }
      if (st.bold) {
        st.x += 1;
        if (flag) { st.x -= 1; st.y -= 1; }
        this.renderChar(out, code, j, st, s);
        st.x -= 1;
        if (flag) { st.x += 1; st.y += 1; }
        f++;
      }
      const argb = (0xff000000 | st.rgb) >>> 0;
      if (st.strike) out.fill(st.x * s, (st.y + 3) * s, f * s, s, argb);
      if (st.under) out.fill((st.x - 1) * s, (st.y + 8) * s, (f + 1) * s, s, argb);
      st.x += Math.trunc(f);
    }
    return st.x;
  }

  /** drawString: the shadow pass at (+1, +1), then the text. Returns the final x. */
  drawString(out: Surface, text: string, x: number, y: number, color: number, shadow: boolean, s: number): number {
    if (shadow) this.renderString(out, text, x + 1, y + 1, color, true, s);
    return this.renderString(out, text, x, y, color, false, s);
  }
}
