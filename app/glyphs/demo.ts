// The example set, painted in code (no file shipped): vip (16 px), admin (48×16 with transparent
// margins) and the twelve pieces of a level-badge style "or". Pure pixels; the screen encodes them to PNG.
import type { RgbaImage } from '../../src/rules/glyphs/atlas';

const FONT_3X5: Readonly<Record<string, readonly string[]>> = {
  A: ['010', '101', '111', '101', '101'], D: ['110', '101', '101', '101', '110'], M: ['101', '111', '111', '101', '101'],
  I: ['111', '010', '010', '010', '111'], N: ['110', '101', '101', '101', '101'], V: ['101', '101', '101', '101', '010'],
  P: ['110', '101', '110', '100', '100'],
  0: ['111', '101', '101', '101', '111'], 1: ['010', '110', '010', '010', '111'], 2: ['111', '001', '111', '100', '111'],
  3: ['111', '001', '111', '001', '111'], 4: ['101', '101', '111', '001', '001'], 5: ['111', '100', '111', '001', '111'],
  6: ['111', '100', '111', '101', '111'], 7: ['111', '001', '010', '010', '010'], 8: ['111', '101', '111', '101', '111'],
  9: ['111', '101', '111', '001', '111'],
};

type Rgba = readonly [number, number, number, number];
const CLEAR: Rgba = [0, 0, 0, 0];

class Painter {
  readonly data: Uint8ClampedArray;
  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
  rect(x: number, y: number, w: number, h: number, c: Rgba): void {
    for (let j = Math.max(0, y); j < Math.min(this.height, y + h); j++) {
      for (let i = Math.max(0, x); i < Math.min(this.width, x + w); i++) this.data.set(c, (j * this.width + i) * 4);
    }
  }
  letters(text: string, x: number, y: number, k: number, c: Rgba): void {
    let cx = x;
    for (const ch of text) {
      (FONT_3X5[ch] ?? []).forEach((row, j) => {
        for (let i = 0; i < 3; i++) if (row[i] === '1') this.rect(cx + i * k, y + j * k, k, k, c);
      });
      cx += 4 * k;
    }
  }
  image(): RgbaImage {
    return { width: this.width, height: this.height, data: this.data };
  }
}

const hex = (h: string): Rgba => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 255];

/** The example icons as (path, pixels), in the order they are offered. */
export function demoImages(): { readonly path: string; readonly image: RgbaImage }[] {
  const out: { path: string; image: RgbaImage }[] = [];
  const vip = new Painter(16, 16);
  vip.rect(0, 2, 16, 12, hex('#1f8f3a'));
  vip.rect(1, 3, 14, 10, hex('#2fbf55'));
  vip.letters('VIP', 2, 6, 1, hex('#ffffff'));
  out.push({ path: 'glyphs/vip/texture.png', image: vip.image() });
  const admin = new Painter(48, 16);
  admin.rect(1, 1, 46, 14, hex('#7f1010'));
  admin.rect(2, 2, 44, 12, hex('#d42424'));
  admin.letters('ADMIN', 5, 3, 2, hex('#ffffff'));
  out.push({ path: 'glyphs/admin/texture.png', image: admin.image() });
  const piece = (name: string, w: number, draw: (p: Painter) => void) => {
    const p = new Painter(w, 16);
    p.rect(0, 2, w, 12, hex('#8a5a00'));
    p.rect(0, 3, w, 10, hex('#e0a800'));
    draw(p);
    out.push({ path: 'glyphs/or_' + name + '/texture.png', image: p.image() });
  };
  piece('left', 4, (p) => { p.rect(0, 2, 1, 1, CLEAR); p.rect(0, 13, 1, 1, CLEAR); p.rect(0, 3, 1, 10, hex('#8a5a00')); });
  for (let d = 0; d <= 9; d++) piece(String(d), 8, (p) => { p.letters(String(d), 1, 3, 2, hex('#3a2400')); });
  piece('right', 4, (p) => { p.rect(3, 2, 1, 1, CLEAR); p.rect(3, 13, 1, 1, CLEAR); p.rect(3, 3, 1, 10, hex('#8a5a00')); });
  return out;
}

export const DEMO_STATUS = ' — vip (16 px), admin (48×16, marges transparentes), badge « or » (12 pièces).';
