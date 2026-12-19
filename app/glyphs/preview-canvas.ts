// The canvas side of the preview: a Surface over a 2D context (Adapter), and the in-game places the
// 1.8.9 client draws text in (chat, tab list, nametag, scoreboard, item tooltip), with their sizes and
// background colours. Every coordinate is in GUI pixels times the chosen GUI scale.
import type { RgbaImage } from '../../src/rules/glyphs/atlas';
import { NAMETAG_PREFIX_MAX } from '../../src/rules/glyphs/placeholders';
import type { FontRenderer, QuadImage, Surface } from './font-renderer';
import type { SubjectTexts } from './wording';

const SECTION = '\u00a7';
const FALLBACK_FONT = 'monospace';

/** Draws the renderer's quads and fills on a canvas. Quad bitmaps are cached per quad (the renderer caches quads). */
export class CanvasSurface implements Surface {
  private readonly bitmaps = new WeakMap<QuadImage, HTMLCanvasElement>();

  constructor(private readonly ctx: CanvasRenderingContext2D) {}

  blit(q: QuadImage, x: number, y: number): void {
    let c = this.bitmaps.get(q);
    if (!c) {
      c = document.createElement('canvas');
      c.width = q.width;
      c.height = q.height;
      c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(q.data), q.width, q.height), 0, 0);
      this.bitmaps.set(q, c);
    }
    this.ctx.drawImage(c, x + q.ox, y);
  }

  fill(x: number, y: number, w: number, h: number, argb: number): void {
    this.ctx.fillStyle = rgba(argb);
    this.ctx.fillRect(x, y, w, h);
  }

  text(ch: string, gx: number, gy: number, rgb: number, italic: boolean, s: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(gx * s, gy * s);
    if (italic) ctx.transform(1, 0, -0.25, 1, s, 0);
    ctx.fillStyle = '#' + rgb.toString(16).padStart(6, '0');
    ctx.font = String(8 * s) + 'px ' + FALLBACK_FONT;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(ch, 0, 7 * s);
    ctx.restore();
  }
}

function rgba(argb: number): string {
  const a = ((argb >>> 24) & 255) / 255;
  return 'rgba(' + String((argb >> 16) & 255) + ',' + String((argb >> 8) & 255) + ',' + String(argb & 255) + ',' + String(a) + ')';
}

const measure = (() => {
  let ctx: CanvasRenderingContext2D | null = null;
  return (ch: string): number => {
    ctx ??= document.createElement('canvas').getContext('2d');
    if (!ctx) return 6;
    ctx.font = '8px ' + FALLBACK_FONT;
    return Math.max(1, Math.round(ctx.measureText(ch).width));
  };
})();

/** Advance of a fallback-font character, in GUI pixels. */
export const webCharWidth = (ch: string): number => measure(ch);

/** Sizes the canvas to w × h GUI pixels at scale s and clears it. */
function prepare(canvas: HTMLCanvasElement, w: number, h: number, s: number): { ctx: CanvasRenderingContext2D; out: CanvasSurface } | null {
  canvas.width = Math.max(1, Math.ceil(w * s));
  canvas.height = Math.max(1, Math.ceil(h * s));
  canvas.style.width = String(canvas.width) + 'px';
  canvas.style.height = String(canvas.height) + 'px';
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  return { ctx, out: new CanvasSurface(ctx) };
}

function rect(out: Surface, s: number, x0: number, y0: number, x1: number, y1: number, argb: number): void {
  out.fill(Math.min(x0, x1) * s, Math.min(y0, y1) * s, Math.abs(x1 - x0) * s, Math.abs(y1 - y0) * s, argb);
}

export function clearCanvas(canvas: HTMLCanvasElement): void {
  prepare(canvas, 1, 1, 1);
}

/**
 * The subject's text alone, no shadow, on a transparent canvas 9 GUI pixels high, drawn from x = 0: the
 * exact pixels the client lays down. Returns renderString's final x and getStringWidth.
 */
export function drawAlone(canvas: HTMLCanvasElement, font: FontRenderer, text: string, s: number): { end: number; width: number } {
  const width = font.stringWidth(text);
  const p = prepare(canvas, Math.max(1, width + 16), 9, s);
  if (!p) return { end: 0, width };
  return { end: font.renderString(p.out, text, 0, 0, 0xffffff, false, s), width };
}

/** GuiNewChat: background alpha 127, text with shadow. */
export function drawChat(canvas: HTMLCanvasElement, font: FontRenderer, t: SubjectTexts, s: number): void {
  const w = Math.max(200, ...t.chat.map((x) => font.stringWidth(x) + 4));
  const p = prepare(canvas, w, t.chat.length * 9, s);
  if (!p) return;
  t.chat.forEach((line, i) => {
    rect(p.out, s, 0, i * 9, w, (i + 1) * 9, 0x7f000000);
    font.drawString(p.out, line, 2, i * 9 + 1, 0xffffff, true, s);
  });
}

function drawHead(ctx: CanvasRenderingContext2D, s: number, x: number, y: number): void {
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      let c = '#c8936e';
      if (j < 2) c = '#6b4a2f';
      else if (j === 4 && (i === 1 || i === 6)) c = i === 1 ? '#fff' : '#3b3bb5';
      else if (j === 4 && (i === 2 || i === 5)) c = i === 2 ? '#3b3bb5' : '#fff';
      else if (j === 6 && i > 1 && i < 6) c = '#7a4a33';
      ctx.fillStyle = c;
      ctx.fillRect((x + i) * s, (y + j) * s, s, s);
    }
  }
}

function drawPing(ctx: CanvasRenderingContext2D, s: number, x: number, y: number): void {
  for (let i = 0; i < 5; i++) {
    const h = 2 + i;
    ctx.fillStyle = '#1f9d1f';
    ctx.fillRect((x + i * 2) * s, (y + 8 - h) * s, s, h * s);
  }
}

/** GuiPlayerTabOverlay: background 0x80000000, entry 0x20FFFFFF, 8×8 head, name with shadow, ping. */
export function drawTab(canvas: HTMLCanvasElement, font: FontRenderer, t: SubjectTexts, s: number): void {
  const entryW = 9 + font.stringWidth(t.tab) + 13 + 2;
  const w = entryW + 4;
  const p = prepare(canvas, w, 12, s);
  if (!p) return;
  rect(p.out, s, 0, 0, w, 12, 0x80000000);
  rect(p.out, s, 2, 2, 2 + entryW, 10, 0x20ffffff);
  drawHead(p.ctx, s, 2, 2);
  font.drawString(p.out, t.tab, 11, 2, 0xffffff, true, s);
  drawPing(p.ctx, s, 2 + entryW - 11, 2);
}

/** renderLivingLabel: background 0x40000000, centred, no shadow; the 1.8 team prefix is cut at 16 characters. */
export function drawNametag(canvas: HTMLCanvasElement, font: FontRenderer, t: SubjectTexts, s: number): void {
  const shown = t.tagPrefix.length > NAMETAG_PREFIX_MAX ? t.tagPrefix.slice(0, NAMETAG_PREFIX_MAX) : t.tagPrefix;
  const text = shown + t.tagName;
  const w = font.stringWidth(text);
  const half = Math.trunc(w / 2);
  const pad = 6;
  const p = prepare(canvas, 2 * half + 2 + pad * 2, 12, s);
  if (!p) return;
  const cx = pad + half + 1;
  rect(p.out, s, cx - half - 1, 1, cx + half + 1, 10, 0x40000000);
  font.drawString(p.out, text, cx + Math.trunc(-w / 2), 2, 0xffffff, false, s);
}

/** GuiIngame.renderScoreboard. */
export function drawBoard(canvas: HTMLCanvasElement, font: FontRenderer, t: SubjectTexts, s: number): void {
  const title = SECTION + 'e' + SECTION + 'lBELTARIA';
  let bw = font.stringWidth(title);
  for (const [n, sc] of t.board) bw = Math.max(bw, font.stringWidth(n + ': ' + SECTION + 'c' + sc));
  const bh = 9 * (t.board.length + 1) + 1;
  const w = bw + 4;
  const p = prepare(canvas, w, bh, s);
  if (!p) return;
  rect(p.out, s, 0, 0, w, 9, 0x60000000);
  rect(p.out, s, 0, 9, w, 10, 0x50000000);
  font.drawString(p.out, title, 2 + Math.trunc(bw / 2) - Math.trunc(font.stringWidth(title) / 2), 1, 0xffffff, false, s);
  t.board.forEach(([n, sc], i) => {
    const y = 10 + i * 9;
    rect(p.out, s, 0, y, w, y + 9, 0x50000000);
    font.drawString(p.out, n, 2, y, 0xffffff, false, s);
    const sv = SECTION + 'c' + sc;
    font.drawString(p.out, sv, w - font.stringWidth(sv), y, 0xffffff, false, s);
  });
}

/** GuiScreen.drawHoveringText; lore lines carry the §5§o the client adds. */
export function drawLore(canvas: HTMLCanvasElement, font: FontRenderer, t: SubjectTexts, s: number): void {
  let lw = 0;
  for (const x of t.lore) lw = Math.max(lw, font.stringWidth(x));
  const th = 8 + (t.lore.length - 1) * 10 + 2;
  const ox = 4;
  const oy = 4;
  const p = prepare(canvas, lw + 8, th + 8, s);
  if (!p) return;
  const o = p.out;
  const bg = 0xf0100010, b1 = 0x505000ff, b2 = 0x5028007f;
  rect(o, s, ox - 3, oy - 4, ox + lw + 3, oy - 3, bg);
  rect(o, s, ox - 3, oy + th + 3, ox + lw + 3, oy + th + 4, bg);
  rect(o, s, ox - 3, oy - 3, ox + lw + 3, oy + th + 3, bg);
  rect(o, s, ox - 4, oy - 3, ox - 3, oy + th + 3, bg);
  rect(o, s, ox + lw + 3, oy - 3, ox + lw + 4, oy + th + 3, bg);
  rect(o, s, ox - 3, oy - 2, ox - 2, oy + th + 2, b1);
  rect(o, s, ox + lw + 2, oy - 2, ox + lw + 3, oy + th + 2, b1);
  rect(o, s, ox - 3, oy - 3, ox + lw + 3, oy - 2, b1);
  rect(o, s, ox - 3, oy + th + 2, ox + lw + 3, oy + th + 3, b2);
  let ly = oy;
  t.lore.forEach((line, i) => {
    font.drawString(o, line, ox, ly, 0xffffff, true, s);
    ly += i === 0 ? 12 : 10;
  });
}

/** An icon thumbnail, zoomed to fit 64 px high and 260 px wide (at most ×4). */
export function drawThumb(canvas: HTMLCanvasElement, image: RgbaImage): void {
  const zoom = Math.max(1, Math.min(4, Math.floor(64 / image.height), Math.floor(260 / image.width)));
  canvas.width = image.width * zoom;
  canvas.height = image.height * zoom;
  const off = document.createElement('canvas');
  off.width = image.width;
  off.height = image.height;
  off.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
}
