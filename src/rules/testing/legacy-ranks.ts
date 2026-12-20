// Test oracle: the legacy rank generator's script, run as is in Node with a minimal fake DOM and
// a pixel-exact fake 2D canvas (only the operations the badge drawing uses). The page is read,
// never modified. Its internals are exposed by appending one assignment to the evaluated copy.
// The page left the site once the Grades tab replaced it; its last version is kept here, frozen, as
// the reference (never shipped).
import page from './reference/rank-generator.html?raw';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the oracle is plain JS evaluated at run time
export type LegacyRank = Record<string, any>;

const INTERNALS = [
  'normalize', 'resizeGlyph', 'textMask', 'dilate', 'letterBlock', 'frameOf', 'settings', 'render', 'renderLevel',
  'assembleLevel', 'drawStrip', 'advanceOf', 'glyphIdProblem', 'rankId', 'styleId', 'sampleLevel', 'facts',
  'levelFacts', 'update', 'rgb', 'hex', 'scale', 'mix', 'tone', 'MC', 'PRESETS', 'GLYPHS', 'GLYPH_ROWS',
  'HEIGHT', 'CELL', 'MAX_CELLS', 'MAX_PIECE',
];

/** The inline script of the page, from its only `<script>` to `</script>`. */
export function legacyRankSource(): string {
  const start = page.indexOf('<script>');
  const end = page.indexOf('</script>', start);
  if (start < 0 || end < 0) throw new Error('rank-generator.html : script introuvable');
  return page.slice(start + '<script>'.length, end);
}

/** A canvas holding RGBA bytes. `inert` canvases (the page's preview and zoom) keep no pixels. */
export class FakeCanvas {
  private w = 300;
  private h = 150;
  data: Uint8ClampedArray;
  constructor(readonly inert = false) {
    this.data = new Uint8ClampedArray(inert ? 0 : this.w * this.h * 4);
  }
  get width(): number { return this.w; }
  set width(v: number) { this.w = v; this.reset(); }
  get height(): number { return this.h; }
  set height(v: number) { this.h = v; this.reset(); }
  private reset(): void {
    this.data = new Uint8ClampedArray(this.inert ? 0 : this.w * this.h * 4);
  }

  getContext(): FakeContext {
    return new FakeContext(this);
  }

  toBlob(): void {
    throw new Error('toBlob non simulé');
  }
}

class FakeContext {
  private colour: [number, number, number] | null = null;
  imageSmoothingEnabled = true;
  strokeStyle = '';
  constructor(private readonly c: FakeCanvas) {}

  set fillStyle(v: string) {
    const m = /^#([0-9a-f]{6})$/i.exec(v);
    const h = m?.[1];
    this.colour = h ? [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)] : null;
  }
  get fillStyle(): string { return ''; }

  private rect(x: number, y: number, w: number, h: number, f: (i: number) => void): void {
    if (this.c.inert) return;
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(w) || !Number.isInteger(h)) {
      throw new Error(`rectangle non entier : ${String([x, y, w, h])}`);
    }
    if (w < 0) { x += w; w = -w; }
    if (h < 0) { y += h; h = -h; }
    const x0 = Math.max(0, x), x1 = Math.min(this.c.width, x + w);
    const y0 = Math.max(0, y), y1 = Math.min(this.c.height, y + h);
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) f((yy * this.c.width + xx) * 4);
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    const col = this.colour;
    if (!col) return;
    this.rect(x, y, w, h, (i) => { this.c.data.set([col[0], col[1], col[2], 255], i); });
  }

  clearRect(x: number, y: number, w: number, h: number): void {
    this.rect(x, y, w, h, (i) => { this.c.data.fill(0, i, i + 4); });
  }

  getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const sx = x + xx, sy = y + yy;
        if (sx < 0 || sy < 0 || sx >= this.c.width || sy >= this.c.height) continue;
        const from = (sy * this.c.width + sx) * 4;
        out.set(this.c.data.subarray(from, from + 4), (yy * w + xx) * 4);
      }
    }
    return { data: out };
  }

  putImageData(img: { data: Uint8ClampedArray }, x: number, y: number): void {
    if (this.c.inert || x !== 0 || y !== 0 || img.data.length !== this.c.data.length) return;
    this.c.data.set(img.data);
  }

  /** Unscaled copies only; scaled draws feed the preview and zoom, which keep no pixels. */
  drawImage(src: FakeCanvas, x: number, y: number, w?: number): void {
    if (this.c.inert || w !== undefined) return;
    for (let yy = 0; yy < src.height; yy++) {
      for (let xx = 0; xx < src.width; xx++) {
        const dx = x + xx, dy = y + yy;
        if (dx < 0 || dy < 0 || dx >= this.c.width || dy >= this.c.height) continue;
        const from = (yy * src.width + xx) * 4;
        this.c.data.set(src.data.subarray(from, from + 4), (dy * this.c.width + dx) * 4);
      }
    }
  }

  setLineDash(): void { /* zoom only */ }
  beginPath(): void { /* zoom only */ }
  moveTo(): void { /* zoom only */ }
  lineTo(): void { /* zoom only */ }
  stroke(): void { /* zoom only */ }
}

interface FakeElement {
  value: string;
  checked: boolean;
  hidden: boolean;
  textContent: string;
  innerHTML: string;
  addEventListener(): void;
  add(): void;
}

/** The form controls with the page's initial values. */
export const FORM_DEFAULTS: Readonly<Record<string, string | boolean>> = Object.freeze({
  mode: 'rank', text: 'Légendaire', rankId: '', style: 'niveau', sample: '475', preset: '',
  fg: '#ffffff', bg: '#2b0f0f', bgMode: 'flat', bg2: '#140707', bevelOn: false, bevel: '2',
  rows: '9', wide: '1', weight: '1', spacing: '1', outlineOn: false, outline: '#000000', shadowOn: true,
  shadow: '#491a1a', shadowDir: '1,1', borderWidth: '1', border: '#952525', innerOn: false, inner: '#5a1515',
  corners: '0', padX: '2', gui: '3', cuts: false,
});

export interface LegacyRankPage {
  readonly api: LegacyRank;
  /** Sets form controls: strings for values, booleans for checkboxes. */
  set(values: Readonly<Record<string, string | boolean>>): void;
  html(id: string): string;
}

function element(): FakeElement {
  return {
    value: '', checked: false, hidden: false, textContent: '', innerHTML: '',
    addEventListener() { /* events are not simulated */ }, add() { /* preset options */ },
  };
}

/** A fresh copy of the page, form at its defaults. */
export function legacyRankPage(): LegacyRankPage {
  const elements = new Map<string, FakeElement | FakeCanvas>();
  for (const id of ['game', 'zoom']) elements.set(id, new FakeCanvas(true));
  const set = (values: Readonly<Record<string, string | boolean>>) => {
    for (const [id, v] of Object.entries(values)) {
      let e = elements.get(id);
      if (!e) { e = element(); elements.set(id, e); }
      if (e instanceof FakeCanvas) throw new Error(`${id} est un canvas`);
      if (typeof v === 'boolean') e.checked = v; else e.value = v;
    }
  };
  set(FORM_DEFAULTS);
  const document = {
    getElementById(id: string) {
      let e = elements.get(id);
      if (!e) { e = element(); elements.set(id, e); }
      return e;
    },
    createElement(tag: string) {
      return tag === 'canvas' ? new FakeCanvas() : { click() { /* downloads are not simulated */ } };
    },
  };
  const window: Record<string, unknown> = {};
  const src = legacyRankSource() + `\n;window.__rank = { ${INTERNALS.join(', ')} };`;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs the legacy page's own script, read from the repo
  const run = new Function('window', 'document', 'Option', 'Blob', 'URL', 'setTimeout', src) as (...args: unknown[]) => void;
  run(window, document, function Option() { /* preset options */ }, Blob, { createObjectURL: () => '' }, () => 0);
  return {
    api: window.__rank as LegacyRank,
    set,
    html(id: string) {
      const e = elements.get(id);
      return e && !(e instanceof FakeCanvas) ? e.innerHTML : '';
    },
  };
}
