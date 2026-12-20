/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- the oracle is untyped legacy JavaScript driven through a fake DOM */
// Test oracle: the palette page's whole inline script, run as is in Node against a small fake DOM.
// Its DOMContentLoaded handler is run too, so the oracle is driven like the page: clicks, slider
// input, colour inputs, canvas clicks at a pixel, file imports (decoding replaced by RGBA bytes).
// The page is read, never modified; internals are exposed by appending one return statement.
import palettePage from '../../../pixelpalette_studio.html?raw';
import { FakeImageData, PixelCanvas, type Legacy } from './legacy-textures';

export { FakeImageData };

/** The page's inline script (the last <script> element without a src). */
export function legacyPaletteSource(): string {
  const start = palettePage.lastIndexOf('<script>');
  const end = palettePage.indexOf('</script>', start);
  if (start < 0 || end < 0) throw new Error('pixelpalette_studio.html : script introuvable');
  return palettePage.slice(start + '<script>'.length, end);
}

type Handler = (e: Legacy) => void;

/** An element that absorbs what the page writes and keeps what tests read back. */
export class FakeElement {
  readonly children: FakeElement[] = [];
  parent: FakeElement | null = null;
  readonly listeners = new Map<string, Handler[]>();
  readonly classes = new Set<string>();
  readonly style: Record<string, string> = {};
  readonly attrs: Record<string, string> = {};
  readonly bySelector = new Map<string, FakeElement>();
  private html = '';
  private text: string | null = null;
  title = '';
  type = '';
  value = '';
  checked = false;
  disabled = false;
  width = 0;
  height = 0;
  /** Last image put on this element's 2D context (display canvases). */
  shown: FakeImageData | null = null;
  constructor(readonly id: string, readonly tag = 'div', private readonly box = 0) {}

  get clientWidth(): number { return this.box; }
  get clientHeight(): number { return this.box; }

  get className(): string { return [...this.classes].join(' '); }
  set className(v: string) { this.classes.clear(); for (const c of v.split(/\s+/)) if (c) this.classes.add(c); }
  get classList(): Legacy {
    return { add: (c: string) => this.classes.add(c), remove: (c: string) => this.classes.delete(c), contains: (c: string) => this.classes.has(c) };
  }
  get innerHTML(): string { return this.html; }
  set innerHTML(v: string) { this.html = v; this.text = null; this.children.length = 0; this.bySelector.clear(); }
  get textContent(): string { return this.text ?? this.html.replace(/<[^>]*>/g, '').trim(); }
  set textContent(v: unknown) { this.text = String(v); }

  addEventListener(type: string, fn: Handler): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  dispatch(type: string, e: Legacy = {}): void {
    for (const fn of this.listeners.get(type) ?? []) fn({ target: this, preventDefault: () => undefined, stopPropagation: () => undefined, ...e });
  }
  appendChild(child: FakeElement): FakeElement { child.parent = this; this.children.push(child); return child; }
  remove(): void { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  querySelector(sel: string): FakeElement {
    let el = this.bySelector.get(sel);
    if (!el) { el = new FakeElement(sel, 'input'); this.bySelector.set(sel, el); }
    return el;
  }
  click(): void { this.dispatch('click'); }
  getContext(): Legacy {
    return { imageSmoothingEnabled: true, putImageData: (img: FakeImageData) => { this.shown = img; } };
  }
  getBoundingClientRect(): Legacy {
    return { left: 0, top: 0, width: parseFloat(this.style['width'] ?? '0') || 0, height: parseFloat(this.style['height'] ?? '0') || 0 };
  }
}

/** Display canvases measure their CSS width as their client width (the zoom buttons read it). */
class FakeCanvasElement extends FakeElement {
  override get clientWidth(): number { return parseFloat(this.style['width'] ?? '0') || 0; }
}

/** A PNG the page downloaded: the link's file name and the export canvas's bytes. */
export interface Download {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** The off-screen canvases (import, export): drawImage copies the decoded bytes, toDataURL keeps a copy. */
class DecodeCanvas extends PixelCanvas {
  constructor(private readonly exported: Omit<Download, 'name'>[]) { super(); }
  override getContext(): any {
    const ctx: any = super.getContext();
    ctx.drawImage = (img: FakeImage): void => {
      const src = img.decoded;
      if (!src) throw new Error('drawImage : image non décodée');
      this.data.set(src.data.subarray(0, this.data.length));
    };
    return ctx;
  }
  toDataURL(): string {
    this.exported.push({ width: this.width, height: this.height, data: new Uint8ClampedArray(this.data) });
    return `export:${String(this.exported.length - 1)}`;
  }
}

/** The download link: its click records the file name and the bytes its href points to. */
class FakeLink extends FakeElement {
  download = '';
  href = '';
  constructor(private readonly exported: Omit<Download, 'name'>[], private readonly downloads: Download[]) { super('', 'a'); }
  override click(): void {
    const png = this.exported[Number(this.href.slice('export:'.length))];
    if (!png) throw new Error(`lien sans export : ${this.href}`);
    this.downloads.push({ name: this.download, ...png });
  }
}

/** A file handed to the page's import: its MIME type, name and the bytes a browser would decode. */
export interface FakeFile {
  readonly type: string;
  readonly name: string;
  /** Decoded pixels; null makes the image fail to decode. */
  readonly image: { width: number; height: number; data: Uint8ClampedArray } | null;
  /** Declared size when it differs from the bytes (refusal of huge images without allocating them). */
  readonly natural?: { width: number; height: number };
}

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 0;
  naturalHeight = 0;
  width = 0;
  height = 0;
  decoded: FakeFile['image'] = null;
  set src(file: FakeFile) {
    if (!file.image) { this.onerror?.(); return; }
    this.decoded = file.image;
    this.naturalWidth = file.natural?.width ?? file.image.width;
    this.naturalHeight = file.natural?.height ?? file.image.height;
    this.onload?.();
  }
}

class FakeFileReader {
  onload: ((e: Legacy) => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(file: FakeFile): void { this.onload?.({ target: { result: file } }); }
}

// Initial values of the page's form fields, as written in its HTML.
const FIELD_DEFAULTS: Record<string, Partial<FakeElement>> = {
  rngTolerance1: { value: '0' },
  rngLightness: { value: '0' },
  rngSaturation: { value: '0' },
  rngContrast: { value: '100' },
  rngHueShift: { value: '6' },
  selMappingMode: { value: 'preserve_contrast' },
  selDownloadName: { value: 'original' },
  inputCustomColor2: { value: '#d946ef' },
};

/** Display box of the three scroll areas (CSS px), so the auto zoom has something to fit. */
export const ORACLE_BOX = 300;

export interface PaletteOracle {
  readonly state: Legacy;
  readonly fns: Legacy;
  /** Every toast shown, with its style read from its classes (emerald: success, amber: warn, else info). */
  readonly toasts: { text: string; kind: string }[];
  readonly downloads: Download[];
  el(id: string): FakeElement;
  click(id: string): void;
  /** Sets a field's value then fires its event (sliders: 'input', selects and colour inputs: 'change'). */
  set(id: string, value: string, event?: 'input' | 'change'): void;
  /** Clicks the swatch whose title starts with the hex, in paletteContainer1 or 2. */
  swatch(slot: 1 | 2, hex: string): void;
  /** Clicks the family chip whose text starts with the name, in familyChipsImg1 or 2. */
  chip(slot: 1 | 2, name: string): void;
  chipTexts(slot: 1 | 2): string[];
  swatchTitles(slot: 1 | 2): string[];
  /** Clicks image pixel (x, y) of canvasImg1 or 2 at its centre. */
  canvasClick(slot: 1 | 2, x: number, y: number): void;
  importFile(slot: 1 | 2, file: FakeFile): void;
  /** [{src, dst}] of the mapping table in display order. */
  mappingRows(): { src: string; dst: string }[];
  /** Types a colour into the mapping table's n-th colour input. */
  override(n: number, hex: string): void;
  /** Runs the blink timer once (the page's 450 ms interval). */
  tick(): void;
}

const INTERNALS = [
  'state', 'clamp', 'rgbToHex', 'hexToRgb', 'rgbToHsl', 'hslToRgb', 'rgbToLab', 'labToRgb', 'deltaE', 'classifyColorFamily',
  'extractPaletteFromImageData', 'getActiveTargetSeeds', 'computeColorMapping', 'updateResultAndUI', 'renderPalette1UI', 'renderPalette2UI',
  'autoSelectMainFamilyOnImg1', 'autoSelectMainRampOnImg2', 'exportFileName', 'createDemoScytheImageData', 'createDemoSanguineSwordImageData',
  'loadDefaultDemo', 'applyCurrentStepSilently', 'runThreePassDemo', 'renderDisplayCanvas',
];

/** A fresh page each call (the page keeps everything in one mutable `state`), demo loaded. */
export function legacyPalette(): PaletteOracle {
  const elements = new Map<string, FakeElement>();
  const toasts: { text: string; kind: string }[] = [];
  const exported: Omit<Download, 'name'>[] = [];
  const downloads: Download[] = [];
  const el =(id: string): FakeElement => {
    let e = elements.get(id);
    if (!e) {
      e = id.startsWith('canvas') ? new FakeCanvasElement(id, 'canvas') : new FakeElement(id, 'div', id.startsWith('scrollWrap') ? ORACLE_BOX : 0);
      Object.assign(e, FIELD_DEFAULTS[id] ?? {});
      elements.set(id, e);
    }
    return e;
  };
  const toastContainer = el('toastContainer');
  const appendToast = toastContainer.appendChild.bind(toastContainer);
  toastContainer.appendChild = (child: FakeElement): FakeElement => {
    const kind = child.className.includes('emerald') ? 'success' : child.className.includes('amber') ? 'warn' : 'info';
    toasts.push({ text: child.textContent, kind });
    return appendToast(child);
  };

  const windowListeners = new Map<string, Handler>();
  const window = { addEventListener: (type: string, fn: Handler) => windowListeners.set(type, fn) };
  const document = {
    getElementById: el,
    querySelector: (sel: string) => el(`query:${sel}`),
    createElement: (tag: string): unknown =>
      tag === 'canvas' ? new DecodeCanvas(exported) : tag === 'a' ? new FakeLink(exported, downloads) : new FakeElement('', tag),
  };
  let blink: (() => void) | null = null;
  const setInterval = (fn: () => void): number => { blink = fn; return 1; };
  const setTimeout = (): number => 0;

  const src = legacyPaletteSource() + `;return { ${INTERNALS.join(', ')} };`;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the legacy page is the point of the oracle
  const run = new Function('window', 'document', 'ImageData', 'Image', 'FileReader', 'setInterval', 'setTimeout', src) as (...a: unknown[]) => Legacy;
  const fns = run(window, document, FakeImageData, FakeImage, FakeFileReader, setInterval, setTimeout);
  const ready = windowListeners.get('DOMContentLoaded');
  if (!ready) throw new Error('pixelpalette_studio.html : DOMContentLoaded absent');
  ready({});

  const container = (slot: 1 | 2, kind: 'palette' | 'chips'): FakeElement => el(kind === 'palette' ? `paletteContainer${String(slot)}` : `familyChipsImg${String(slot)}`);
  const chipText = (b: FakeElement): string => b.textContent;

  return {
    state: fns['state'],
    fns,
    toasts,
    downloads,
    el,
    click: (id) => { el(id).dispatch('click'); },
    set: (id, value, event = 'input') => { const e = el(id); e.value = value; e.dispatch(event); },
    swatch: (slot, hex) => {
      const b = container(slot, 'palette').children.find((c) => c.title.startsWith(hex));
      if (!b) throw new Error(`pastille absente : ${hex}`);
      b.dispatch('click');
    },
    chip: (slot, name) => {
      const b = container(slot, 'chips').children.find((c) => chipText(c).startsWith(name));
      if (!b) throw new Error(`famille absente : ${name}`);
      b.dispatch('click');
    },
    chipTexts: (slot) => container(slot, 'chips').children.map(chipText),
    swatchTitles: (slot) => container(slot, 'palette').children.map((c) => c.title),
    canvasClick: (slot, x, y) => {
      const c = el(`canvasImg${String(slot)}`);
      const r = c.getBoundingClientRect();
      c.dispatch('click', { clientX: ((x + 0.5) * r.width) / c.width, clientY: ((y + 0.5) * r.height) / c.height });
    },
    importFile: (slot, file) => { el(`fileInput${String(slot)}`).dispatch('change', { target: { files: [file] } }); },
    mappingRows: () => el('mappingListContainer').children.map((card) => {
      const src = /Couleur d'origine : (#[0-9A-Fa-f]{6})/.exec(card.innerHTML)?.[1] ?? '';
      const dst = /<span class="st-mono[^"]*">([^<]*)<\/span>/.exec(card.innerHTML)?.[1] ?? '';
      return { src, dst };
    }),
    override: (n, hex) => {
      const card = el('mappingListContainer').children[n];
      if (!card) throw new Error(`ligne absente : ${String(n)}`);
      const input = card.querySelector('input[type="color"]');
      input.value = hex;
      input.dispatch('input');
    },
    tick: () => { blink?.(); },
  };
}

/** A FakeFile from RGBA bytes. */
export function fakeFile(name: string, width: number, height: number, data: Uint8ClampedArray, type = 'image/png'): FakeFile {
  return { type, name, image: { width, height, data } };
}
