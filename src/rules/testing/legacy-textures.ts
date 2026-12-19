// Test oracle: the legacy texture pages' scripts, run as is in Node. The GIF page's naming and
// .mcmeta modules are evaluated against a bare `window`; the animation forge's pure sections
// (utilities, naming, state, palette and mask, frame generator, demo items, presets) are evaluated
// with a pixel-exact fake canvas and stubs for its screen updates. The pages are read, never
// modified; internals are exposed by appending one assignment to the evaluated copy.
import gifPage from '../../../gif_to_spritesheet.html?raw';
import forgePage from '../../../animforge.html?raw';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the oracle is plain JS evaluated at run time
export type Legacy = Record<string, any>;

function between(html: string, from: string, to: string, what: string): string {
  const start = html.indexOf(from);
  const end = html.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`${what} : bloc introuvable (${from})`);
  return html.slice(start, end);
}

/** The GIF page's BcTex and Mcmeta modules (its checker screen is left out). */
export function legacyGifSource(): string {
  return between(gifPage, 'const BcTex = (() => {', '/* ---------- (4) Vérifier une texture animée', 'gif_to_spritesheet.html');
}

let gifCache: { BcTex: Legacy; Mcmeta: Legacy } | undefined;

export function legacyGif(): { BcTex: Legacy; Mcmeta: Legacy } {
  if (gifCache) return gifCache;
  const window: Legacy = {};
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the legacy page is the point of the oracle
  const run = new Function('window', legacyGifSource() + ';window.BcTex = BcTex; window.Mcmeta = Mcmeta;') as (w: Legacy) => void;
  run(window);
  gifCache = { BcTex: window['BcTex'] as Legacy, Mcmeta: window['Mcmeta'] as Legacy };
  return gifCache;
}

/** A field as the screen functions read it. */
const field = (value: string): Legacy => ({ value });

/**
 * The GIF page's screen functions that only compute from form fields: the output geometry and
 * the download names. Their source is cut from the module script and given plain field objects.
 */
export function legacyGifScreen(): {
  frameGeometry: (widthText: string, heightText: string, mode: string, ow: number, oh: number) => Legacy;
  exportNames: (cat: string, mode: string, n: string, gifFileName: string) => Legacy;
} {
  const geo = between(gifPage, 'function frameGeometry() {', '// Résumé : nombre de frames', 'gif_to_spritesheet.html');
  const names = between(gifPage, 'function exportNames() {', 'function currentMcmeta() {', 'gif_to_spritesheet.html');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the legacy page is the point of the oracle
  const runGeo = new Function('widthInput', 'heightInput', 'frameMode', 'originalWidth', 'originalHeight', geo + ';return frameGeometry();') as (...a: unknown[]) => Legacy;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the legacy page is the point of the oracle
  const runNames = new Function('bcCategory', 'bcName', 'bcN', 'BcTex', 'gifFileName', names + ';return exportNames();') as (...a: unknown[]) => Legacy;
  const { BcTex } = legacyGif();
  return {
    frameGeometry: (w, h, mode, ow, oh) => runGeo(field(w), field(h), field(mode), ow, oh),
    exportNames: (cat, mode, n, gifFileName) => runNames(field(cat), field(mode), field(n), BcTex, gifFileName),
  };
}

/** The forge's download names, from its form fields and item name. */
export function legacyForgeNames(): (cat: string, mode: string, n: string, itemName: string) => Legacy {
  const src = between(forgePage, 'function bcNames() {', 'function updateBcUI() {', 'animforge.html');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the legacy page is the point of the oracle
  const run = new Function('document', 'BcTex', 'state', src + ';return bcNames();') as (...a: unknown[]) => Legacy;
  const BcTex = legacyForge()['BcTex'] as Legacy;
  return (cat, mode, n, itemName) => {
    const fields: Record<string, Legacy> = { selBcCategory: field(cat), selBcName: field(mode), numBcN: field(n) };
    return run({ getElementById: (id: string) => fields[id] }, BcTex, { itemName });
  };
}

/** Minimal ImageData: the browser class clamps writes through its Uint8ClampedArray. */
export class FakeImageData {
  readonly data: Uint8ClampedArray;
  constructor(dataOrWidth: Uint8ClampedArray | number, widthOrHeight: number, height?: number) {
    if (typeof dataOrWidth === 'number') {
      this.width = dataOrWidth;
      this.height = widthOrHeight;
      this.data = new Uint8ClampedArray(dataOrWidth * widthOrHeight * 4);
    } else {
      this.data = dataOrWidth;
      this.width = widthOrHeight;
      this.height = height ?? dataOrWidth.length / 4 / widthOrHeight;
    }
  }
  readonly width: number;
  readonly height: number;
}

/** A canvas holding RGBA bytes: opaque `#rrggbb` fillRect, getImageData, putImageData at any offset. */
export class PixelCanvas {
  private w = 300;
  private h = 150;
  data = new Uint8ClampedArray(this.w * this.h * 4);
  get width(): number { return this.w; }
  set width(v: number) { this.w = v; this.data = new Uint8ClampedArray(this.w * this.h * 4); }
  get height(): number { return this.h; }
  set height(v: number) { this.h = v; this.data = new Uint8ClampedArray(this.w * this.h * 4); }

  getContext(): PixelContext {
    return new PixelContext(this);
  }
}

class PixelContext {
  private colour: [number, number, number] | null = null;
  imageSmoothingEnabled = true;
  constructor(private readonly c: PixelCanvas) {}

  set fillStyle(v: string) {
    const m = /^#([0-9a-f]{6})$/i.exec(v);
    const h = m?.[1];
    if (!h) throw new Error(`couleur non simulée : ${v}`);
    this.colour = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  get fillStyle(): string { return ''; }

  fillRect(x: number, y: number, w: number, h: number): void {
    const col = this.colour;
    if (!col || w !== 1 || h !== 1) throw new Error('fillRect : seul un pixel opaque est simulé');
    if (x < 0 || y < 0 || x >= this.c.width || y >= this.c.height) return;
    this.c.data.set([col[0], col[1], col[2], 255], (y * this.c.width + x) * 4);
  }

  getImageData(x: number, y: number, w: number, h: number): FakeImageData {
    const out = new FakeImageData(w, h);
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const sx = x + xx, sy = y + yy;
        if (sx < 0 || sy < 0 || sx >= this.c.width || sy >= this.c.height) continue;
        const from = (sy * this.c.width + sx) * 4;
        out.data.set(this.c.data.subarray(from, from + 4), (yy * w + xx) * 4);
      }
    }
    return out;
  }

  /** Raw copy, no blending, like the browser's putImageData. */
  putImageData(img: FakeImageData, x: number, y: number): void {
    for (let yy = 0; yy < img.height; yy++) {
      for (let xx = 0; xx < img.width; xx++) {
        const dx = x + xx, dy = y + yy;
        if (dx < 0 || dy < 0 || dx >= this.c.width || dy >= this.c.height) continue;
        const from = (yy * img.width + xx) * 4;
        this.c.data.set(img.data.subarray(from, from + 4), (dy * this.c.width + dx) * 4);
      }
    }
  }
}

/** Sections 1 to 2, 4 to 5, and 9 to 10 of the forge's script. */
export function legacyForgeSource(): string {
  const what = 'animforge.html';
  return [
    between(forgePage, '// --- 1. Utilitaires', '// --- 3. Notifications', what),
    between(forgePage, '// --- 4. Extraction', '// --- 6. Mise à jour', what),
    between(forgePage, '// --- 9. Générateurs', '// --- 11. Boucle', what),
  ].join('\n');
}

const FORGE_INTERNALS = [
  'state', 'clamp', 'rgbToHex', 'hexToRgb', 'rgbToHsl', 'mulberry32', 'classifyColorFamily', 'extractPalette',
  'autoSelectHeadColors', 'buildTargetMask', 'generateAllFrames', 'createDemoPickaxeImageData',
  'createDemoSwordImageData', 'loadBuiltinItem', 'applyEffectPreset', 'BcTex',
];

/** A fresh evaluation each call: the forge keeps its settings in one mutable `state` object. */
export function legacyForge(): Legacy {
  const window: Legacy = {};
  const document = {
    createElement: (tag: string): PixelCanvas => {
      if (tag !== 'canvas') throw new Error(`élément non simulé : ${tag}`);
      return new PixelCanvas();
    },
    // The preset's control sync writes into form fields: plain objects absorb it.
    getElementById: (): Legacy => ({ style: {} }),
  };
  const noop = (): void => undefined;
  const src = legacyForgeSource() + `;window.__forge = { ${FORGE_INTERNALS.join(', ')} };`;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the legacy page is the point of the oracle
  const run = new Function(
    'window', 'document', 'ImageData', 'showToast', 'updateDimensionsAndStripUI', 'renderCurrentLiveFrame', 'renderMaskColorUI', src,
  ) as (...args: unknown[]) => void;
  run(window, document, FakeImageData, noop, noop, noop, noop);
  return window['__forge'] as Legacy;
}
