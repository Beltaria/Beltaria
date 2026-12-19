// The preview renderer on a plain RGBA raster: the same facts the old page's rasteriser pinned
// (cells meet across the 1 px backspace, a last cell over half a cell advances a full 8 GUI px).
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assemble, type GlyphFolder } from '../../src/rules/glyphs/assemble';
import type { RgbaImage } from '../../src/rules/glyphs/atlas';
import { levelRender } from '../../src/rules/glyphs/placeholders';
import { FontRenderer, fontOf, rasterQuad, type QuadImage, type Surface } from './font-renderer';

/** Source-over compositing into an RGBA buffer; fallback text draws nothing (Latin text is not under test). */
class RasterSurface implements Surface {
  readonly data: Uint8ClampedArray;
  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
  blit(q: QuadImage, x: number, y: number): void {
    for (let py = 0; py < q.height; py++) {
      for (let px = 0; px < q.width; px++) {
        const a = q.data[(py * q.width + px) * 4 + 3] ?? 0;
        const dx = Math.round(x + q.ox + px), dy = Math.round(y + py);
        if (!a || dx < 0 || dy < 0 || dx >= this.width || dy >= this.height) continue;
        const di = (dy * this.width + dx) * 4 + 3;
        this.data[di] = Math.max(this.data[di] ?? 0, a);
      }
    }
  }
  fill(x: number, y: number, w: number, h: number, argb: number): void {
    for (let dy = Math.round(y); dy < Math.round(y + h); dy++) {
      for (let dx = Math.round(x); dx < Math.round(x + w); dx++) {
        if (dx >= 0 && dy >= 0 && dx < this.width && dy < this.height) this.data[(dy * this.width + dx) * 4 + 3] = argb >>> 24;
      }
    }
  }
  text(): void { /* fallback font not drawn */ }
  cols(): number[] {
    const out: number[] = [];
    for (let x = 0; x < this.width; x++) {
      let a = 0;
      for (let y = 0; y < this.height; y++) a = Math.max(a, this.data[(y * this.width + x) * 4 + 3] ?? 0);
      out.push(a);
    }
    return out;
  }
}

function band(w: number, h: number, x0: number, x1: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; data[i + 3] = 255; }
  return { width: w, height: h, data };
}
const solid = (w: number, h: number): RgbaImage => band(w, h, 0, w);

function rendererFor(images: Record<string, RgbaImage>) {
  const folders: GlyphFolder[] = Object.entries(images).map(([id, image]) => ({ id, hasTexture: true, image, unreadable: null }));
  const result = assemble({ folders, packJson: null, charsJson: null, assetPaths: [], vanillaSizes: null });
  const font = new FontRenderer({ ...fontOf(result.atlas), ascii: null, webCharWidth: () => 6 });
  return { result, font };
}

/** The old page's rasterize(text, scale): no shadow, from x = 0, canvas 16 GUI px wider than the text. */
function rasterize(font: FontRenderer, text: string, s: number) {
  const width = font.stringWidth(text);
  const surface = new RasterSurface(Math.ceil(Math.max(1, width + 16) * s), Math.ceil(9 * s));
  const end = font.renderString(surface, text, 0, 0, 0xffffff, false, s);
  return { end, cols: surface.cols(), width };
}

describe('preview renderer', () => {
  it('a 40x16 icon: three cells meet across the backspace, advance 21, string width 23', () => {
    const { result, font } = rendererFor({ wide: solid(40, 16) });
    const raw = result.glyphs.get('wide')?.raw ?? '';
    const r1 = rasterize(font, raw, 1);
    expect(r1.cols.slice(0, 20).every((a) => a === 255)).toBe(true);
    expect(r1.cols[20]).toBe(0);
    expect(r1.end).toBe(21);
    expect(r1.width).toBe(23);
    expect(rasterize(font, raw, 2).cols.slice(0, 40).every((a) => a === 255)).toBe(true);
  });

  it('a 25x16 icon: the last cell over half a cell is declared full and advances 8 GUI px', () => {
    const { result, font } = rendererFor({ gap: solid(25, 16) });
    const r = rasterize(font, result.glyphs.get('gap')?.raw ?? '', 1);
    expect(r.cols.slice(0, 12).every((a) => a === 255)).toBe(true);
    expect(r.cols.slice(12, 17).every((a) => a === 0)).toBe(true);
    expect(r.end).toBe(17);
  });

  it('a level badge 475 is drawn seamlessly over 16 GUI px, then the 1 px spacing', () => {
    const images: Record<string, RgbaImage> = { or_left: band(4, 16, 0, 4), or_right: band(4, 16, 0, 4) };
    for (let d = 0; d <= 9; d++) images['or_' + String(d)] = band(d === 3 ? 7 : 8, 16, 0, d === 3 ? 7 : 8);
    const { result, font } = rendererFor(images);
    const badge = levelRender(result.glyphs, 'or', '475');
    expect(badge).not.toBeNull();
    const r = rasterize(font, badge ?? '', 1);
    expect(r.cols.slice(0, 16).every((a) => a === 255)).toBe(true);
    expect(r.cols[16]).toBe(0);
    expect(r.end).toBe(17);
  });

  it('section codes take no width; bold adds one pixel per character', () => {
    const { font } = rendererFor({});
    expect(font.stringWidth('§a')).toBe(0);
    expect(font.stringWidth('ab')).toBe(12);
    expect(font.stringWidth('§lab')).toBe(14);
    expect(font.stringWidth('§lab§rab')).toBe(26);
    expect(font.charWidth(32)).toBe(4);
  });

  it('strike-through and underline are filled in the current colour', () => {
    const { font } = rendererFor({});
    const surface = new RasterSurface(40, 12);
    font.renderString(surface, '§m§nab', 2, 0, 0xffffff, false, 1);
    expect(surface.cols().slice(2, 14).every((a) => a === 255)).toBe(true);
  });

  it('property: a quad never covers more columns than its width (plus the italic shear, 1 px each side) allows', async () => {
    await fc.assert(fc.property(fc.integer({ min: 1, max: 15 }), fc.integer({ min: 1, max: 4 }), fc.boolean(), (w, s, italic) => {
      const tex = band(16, 16, 0, 16).data;
      const q = rasterQuad(tex, 16, 1, 0, 0, 1, w, italic, 0xffffff, s);
      expect(q).not.toBeNull();
      if (!q) return;
      let covered = 0;
      for (let px = 0; px < q.width; px++) {
        let a = 0;
        for (let py = 0; py < q.height; py++) a = Math.max(a, q.data[(py * q.width + px) * 4 + 3] ?? 0);
        if (a) covered++;
      }
      expect(covered).toBeLessThanOrEqual(Math.ceil((w + (italic ? 2 : 0)) * s) + 1);
      if (!italic) expect(covered).toBe(w * s);
    }));
    expect(rasterQuad(band(16, 16, 0, 16).data, 16, 1, 0, 0, 1, 0, false, 0xffffff, 1)).toBeNull();
  });
});
