// Drawing a rank badge or the twelve pieces of a level badge, as RGBA pixels. Pure: settings and
// colours in, frozen pixel buffers out; no canvas. Same pixels as the legacy rank generator's canvas.
import { dilate, GLYPHS, normalize, textMask } from './font';
import { advanceOf, CELL, HEIGHT, type Advance } from './geometry';
import { checkColours, hex, mix, rgb, type BadgeColours } from './palette';

/** Background effects: plain, gradients, a bulge (second colour at the edges), a gloss (top half plain). */
export type BgMode = 'flat' | 'vertical' | 'horizontal' | 'diagonal' | 'bulge' | 'gloss';
export const BG_MODES: readonly BgMode[] = Object.freeze(['flat', 'vertical', 'horizontal', 'diagonal', 'bulge', 'gloss']);

/** What the form sets, with the ranges its controls allow. */
export interface BadgeSettings {
  /** 1 thin, 2 bold. */
  readonly weight: number;
  /** Columns between letters, 0-3. */
  readonly spacing: number;
  /** Letter height in rows, 5-14. */
  readonly rows: number;
  /** 1 normal, 2 double width. */
  readonly wide: number;
  readonly outlineOn: boolean;
  readonly shadowOn: boolean;
  /** Shadow offset: (1,1), (0,1) or (1,0). */
  readonly sx: number;
  readonly sy: number;
  /** Border thickness, 0-3. */
  readonly border: number;
  readonly innerOn: boolean;
  /** 0 square, 1 rounded, 2 very rounded. */
  readonly corners: number;
  /** Left and right margin, 0-8. */
  readonly padX: number;
  readonly bgMode: BgMode;
  readonly bevelOn: boolean;
  /** Bevel strength slider, 1-5 (tenths). */
  readonly bevel: number;
}

/** The legacy form's initial values. */
export const DEFAULT_SETTINGS: BadgeSettings = Object.freeze({
  weight: 1, spacing: 1, rows: 9, wide: 1, outlineOn: false, shadowOn: true, sx: 1, sy: 1, border: 1,
  innerOn: false, corners: 0, padX: 2, bgMode: 'flat', bevelOn: false, bevel: 2,
});

export const DEFAULT_COLOURS: BadgeColours = Object.freeze({
  fg: '#ffffff', bg: '#2b0f0f', bg2: '#140707', border: '#952525', inner: '#5a1515', shadow: '#491a1a', outline: '#000000',
});

export class BadgeSettingsError extends Error {
  override readonly name = 'BadgeSettingsError';
}

function inRange(name: string, v: number, min: number, max: number): void {
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new BadgeSettingsError(`Réglage « ${name} » hors limites : entier de ${String(min)} à ${String(max)} attendu (reçu ${String(v)})`);
  }
}

/** Fails fast on a value the form cannot produce: every later step relies on these ranges. */
export function checkSettings(s: BadgeSettings): void {
  inRange('weight', s.weight, 1, 2);
  inRange('spacing', s.spacing, 0, 3);
  inRange('rows', s.rows, 5, 14);
  inRange('wide', s.wide, 1, 2);
  inRange('border', s.border, 0, 3);
  inRange('corners', s.corners, 0, 2);
  inRange('padX', s.padX, 0, 8);
  inRange('bevel', s.bevel, 1, 5);
  const dir = String(s.sx) + ',' + String(s.sy);
  if (!['1,1', '0,1', '1,0'].includes(dir)) throw new BadgeSettingsError(`Direction d'ombre invalide : ${dir}`);
  if (!BG_MODES.includes(s.bgMode)) throw new BadgeSettingsError(`Effet de fond inconnu : ${s.bgMode}`);
}

/** RGBA pixels, row-major, 4 bytes per pixel. */
export interface BadgeImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** A width x 16 RGBA buffer with the few canvas operations the drawing uses, clipped like a canvas. */
class Raster {
  readonly data: Uint8ClampedArray;
  constructor(readonly width: number) {
    this.data = new Uint8ClampedArray(width * HEIGHT * 4);
  }

  fill(x: number, y: number, w: number, h: number, colour: string): void {
    const [r, g, b] = rgb(colour);
    this.each(x, y, w, h, (i) => {
      this.data[i] = r;
      this.data[i + 1] = g;
      this.data[i + 2] = b;
      this.data[i + 3] = 255;
    });
  }

  clear(x: number, y: number, w: number, h: number): void {
    this.each(x, y, w, h, (i) => this.data.fill(0, i, i + 4));
  }

  /** '#rrggbb' of a pixel; outside the buffer, transparent black reads as #000000, as on a canvas. */
  colourAt(x: number, y: number): string {
    if (x < 0 || y < 0 || x >= this.width || y >= HEIGHT) return '#000000';
    const i = (y * this.width + x) * 4;
    return hex([this.data[i] ?? 0, this.data[i + 1] ?? 0, this.data[i + 2] ?? 0]);
  }

  private each(x: number, y: number, w: number, h: number, f: (i: number) => void): void {
    // A canvas draws a rectangle of negative size towards the other side.
    if (w < 0) { x += w; w = -w; }
    if (h < 0) { y += h; h = -h; }
    const x0 = Math.max(0, x), x1 = Math.min(this.width, x + w);
    const y0 = Math.max(0, y), y1 = Math.min(HEIGHT, y + h);
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) f((yy * this.width + xx) * 4);
  }

  image(): BadgeImage {
    return Object.freeze({ width: this.width, height: HEIGHT, data: this.data });
  }
}

/** The letters of a text, and the room they take outline and shadow included. */
export interface LetterBlock {
  readonly letters: readonly (readonly boolean[])[];
  readonly halo: readonly (readonly boolean[])[] | null;
  readonly shape: readonly (readonly boolean[])[];
  readonly width: number;
  readonly height: number;
}

/** `text` must already be normalised: a character the font lacks is a programming error. */
export function letterBlock(s: BadgeSettings, text: string): LetterBlock {
  const glyphs = text.split('').map((c) => {
    const g = GLYPHS.get(c);
    if (!g) throw new RangeError(`Caractère absent de la police : ${JSON.stringify(c)}`);
    return g;
  });
  const letters = textMask(glyphs, s.weight, s.spacing, s.rows, s.wide);
  const halo = s.outlineOn ? dilate(letters) : null;
  const shape = halo ?? letters;
  const shapeW = shape.length ? (shape[0]?.length ?? 0) : 0;
  return { letters, halo, shape, width: shapeW + (s.shadowOn ? s.sx : 0), height: shape.length + (s.shadowOn ? s.sy : 0) };
}

/** Border plus inner line thickness, in pixels. */
export function frameOf(s: BadgeSettings): number {
  return s.border + (s.innerOn ? 1 : 0);
}

/**
 * One badge strip: background, border, bevel, letters, corners. A rank has both edges; a level
 * piece has only its own (left, right, or none for a digit), and its border and bevel rows run to
 * its open sides to join the next piece.
 */
function drawStrip(s: BadgeSettings, c: BadgeColours, width: number, block: LetterBlock | null, x0: number, left: boolean, right: boolean): BadgeImage {
  const frame = frameOf(s);
  const room = HEIGHT - 2 * frame;
  const r = new Raster(width);
  const px = (x: number, y: number, colour: string) => { r.fill(x, y, 1, 1, colour); };

  const amount = (x: number, y: number): number => {
    const v = y / (HEIGHT - 1);
    const h = width > 1 ? x / (width - 1) : 0;
    switch (s.bgMode) {
      case 'vertical': return v;
      case 'horizontal': return h;
      case 'diagonal': return (v + h) / 2;
      case 'bulge': return Math.abs(v - 0.5) * 2;
      case 'gloss': return y < HEIGHT / 2 ? 0 : 1;
      default: return 0;
    }
  };
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < width; x++) px(x, y, mix(c.bg, c.bg2, amount(x, y)));

  const ring = (inset: number, colour: string) => {
    const from = left ? inset : 0;
    const to = right ? width - 1 - inset : width - 1;
    if (to >= from) {
      r.fill(from, inset, to - from + 1, 1, colour);
      r.fill(from, HEIGHT - 1 - inset, to - from + 1, 1, colour);
    }
    if (left) r.fill(inset, inset, 1, HEIGHT - 2 * inset, colour);
    if (right) r.fill(width - 1 - inset, inset, 1, HEIGHT - 2 * inset, colour);
  };
  for (let i = 0; i < s.border; i++) ring(i, c.border);
  if (s.innerOn) ring(s.border, c.inner);

  // Bevel: light from the top left, as on the game's buttons.
  if (s.bevelOn) {
    const k = s.bevel / 10;
    const shade = (x: number, y: number, toward: string, amountK: number) => { px(x, y, mix(r.colourAt(x, y), toward, amountK)); };
    const top = frame;
    const bottom = HEIGHT - 1 - frame;
    const first = left ? frame : 0;
    const last = right ? width - 1 - frame : width - 1;
    for (let x = first; x <= last; x++) {
      shade(x, top, '#ffffff', k);
      shade(x, bottom, '#000000', k * 1.4);
    }
    for (let y = top + 1; y < bottom; y++) {
      if (left) shade(first, y, '#ffffff', k);
      if (right) shade(last, y, '#000000', k * 1.4);
    }
  }

  // Letters: shadow, outline, then letters, the block centred vertically in the room left.
  if (block) {
    const y0 = frame + Math.floor((room - block.height) / 2);
    const paint = (mask: readonly (readonly boolean[])[], dx: number, dy: number, colour: string) => {
      for (let y = 0; y < mask.length; y++) {
        const row = mask[y] ?? [];
        for (let x = 0; x < row.length; x++) if (row[x]) px(x0 + x + dx, y0 + y + dy, colour);
      }
    };
    const inset = block.halo ? 1 : 0;
    if (s.shadowOn) paint(block.shape, s.sx, s.sy, c.shadow);
    if (block.halo) paint(block.halo, 0, 0, c.outline);
    paint(block.letters, inset, inset, c.fg);
  }

  // Corners: corner pixels become transparent, only on the edges present.
  const cut: [number, number][] = [[0, 0], ...(s.corners >= 2 ? ([[1, 0], [0, 1]] as [number, number][]) : [])];
  const sides = (x: number): number[] => [...(left ? [x] : []), ...(right ? [width - 1 - x] : [])];
  if (s.corners >= 1) {
    for (const [cx, cy] of cut) {
      for (const x of sides(cx)) {
        r.clear(x, cy, 1, 1);
        r.clear(x, HEIGHT - 1 - cy, 1, 1);
      }
    }
    if (s.corners >= 2 && s.border > 0) {
      for (const x of sides(1)) {
        px(x, 1, c.border);
        px(x, HEIGHT - 2, c.border);
      }
    }
  }
  return r.image();
}

/** A rank badge at its real size, and what the screen says about it. */
export interface RankBadge {
  readonly image: BadgeImage;
  /** The text as drawn (normalised); '' when nothing in it is drawable. */
  readonly text: string;
  readonly width: number;
  /** The letter block fits in the rows the border leaves. */
  readonly fits: boolean;
  readonly blockH: number;
  readonly room: number;
  readonly advance: Advance;
}

export function renderRank(s: BadgeSettings, colours: BadgeColours, rawText: string): RankBadge {
  checkSettings(s);
  checkColours(colours);
  const text = normalize(rawText);
  const block = letterBlock(s, text);
  const frame = frameOf(s);
  const width = Math.max(1, 2 * frame + 2 * s.padX + block.width);
  const room = HEIGHT - 2 * frame;
  const image = drawStrip(s, colours, width, block, frame + s.padX, true, true);
  return { image, text, width, fits: block.height <= room, blockH: block.height, room, advance: advanceOf(width) };
}

/** Columns where a rank image changes cell. */
export function rankCuts(width: number): number[] {
  const cuts: number[] = [];
  for (let x = CELL; x < width; x += CELL) cuts.push(x);
  return cuts;
}

/** Names of the twelve pieces, in order. */
export const PIECE_NAMES: readonly string[] = Object.freeze(['left', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'right']);

export interface LevelPiece {
  readonly name: string;
  readonly width: number;
  readonly image: BadgeImage;
}

export interface LevelPieces {
  readonly pieces: readonly LevelPiece[];
  readonly fits: boolean;
  readonly blockH: number;
  readonly room: number;
}

/**
 * The twelve pieces of a level badge. Each piece has an even width (whole interface pixels: the
 * client truncates each advance, so an odd piece would lose its last column to the next); the
 * letter spacing is shared between both sides of each digit; the right edge is sized so the
 * margins around the digit 0 are equal.
 */
export function renderLevel(s: BadgeSettings, colours: BadgeColours): LevelPieces {
  checkSettings(s);
  checkColours(colours);
  const frame = frameOf(s);
  const room = HEIGHT - 2 * frame;
  const even = (n: number) => n + (n % 2);
  const lead = Math.ceil(s.spacing / 2);
  const left = even(Math.max(1, frame + s.padX));
  const pieces: LevelPiece[] = [{ name: 'left', width: left, image: drawStrip(s, colours, left, null, 0, true, false) }];
  let blockH = 0;
  for (let d = 0; d <= 9; d++) {
    const block = letterBlock(s, String(d));
    const width = even(lead + block.width + Math.floor(s.spacing / 2));
    blockH = block.height;
    pieces.push({ name: String(d), width, image: drawStrip(s, colours, width, block, lead, false, false) });
  }
  const zeroTrail = (pieces[1]?.width ?? 0) - lead - letterBlock(s, '0').width;
  const right = even(Math.max(1, left + lead - zeroTrail));
  pieces.push({ name: 'right', width: right, image: drawStrip(s, colours, right, null, 0, false, true) });
  return { pieces, fits: blockH <= room, blockH, room };
}

export interface AssembledLevel {
  readonly image: BadgeImage;
  readonly width: number;
  /** Columns where the image changes piece. */
  readonly cuts: readonly number[];
}

/** The badge of one level as the client shows it: the pieces end to end. `level` holds digits only. */
export function assembleLevel(level: string, pieces: readonly LevelPiece[]): AssembledLevel {
  const byName = new Map(pieces.map((p) => [p.name, p] as const));
  const seq = ['left', ...level.split(''), 'right'].map((n) => {
    const p = byName.get(n);
    if (!p) throw new RangeError(`Pièce de niveau absente : ${JSON.stringify(n)}`);
    return p;
  });
  const width = seq.reduce((sum, p) => sum + p.width, 0);
  const data = new Uint8ClampedArray(width * HEIGHT * 4);
  const cuts: number[] = [];
  let x = 0;
  for (const p of seq) {
    if (x > 0) cuts.push(x);
    for (let y = 0; y < HEIGHT; y++) {
      const from = y * p.width * 4;
      data.set(p.image.data.subarray(from, from + p.width * 4), (y * width + x) * 4);
    }
    x += p.width;
  }
  return { image: Object.freeze({ width, height: HEIGHT, data }), width, cuts };
}

/** Archive entry names of the level pieces: <style>_<piece>/texture.png. */
export function levelEntryNames(style: string, pieces: readonly LevelPiece[]): string[] {
  return pieces.map((p) => `${style}_${p.name}/texture.png`);
}
