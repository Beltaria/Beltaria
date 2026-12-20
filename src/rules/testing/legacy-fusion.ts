// Test oracle: the legacy armour and ingot fusion page's colour engine (palette extraction, transfer,
// adjustments), evaluated from the page's own function bodies with the canvas and DOM stubbed out.
// The page is read, never modified.
import page from '../../../armor_and_ingot_fusion.html?raw';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the oracle is plain JS evaluated at run time
type Loose = any;

const FUNCTIONS = [
  'srgbToLinear', 'linearToSrgb', 'rgbToOklab', 'oklabToRgb', 'rgbToHex', 'rgbToHsl', 'hslToRgb',
  'extractPaletteFromIngot', 'buildSmoothRamp', 'sampleSmoothRamp', 'findNearestExactPaletteColor',
  'processImages', 'applyFilters',
] as const;

/** The source of `function <name>(...) { ... }` in the page, found by brace matching. */
export function legacyFunction(name: string): string {
  const start = page.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`armor_and_ingot_fusion.html : fonction ${name} introuvable`);
  let depth = 0;
  for (let i = page.indexOf('{', start); i < page.length; i++) {
    if (page[i] === '{') depth++;
    else if (page[i] === '}' && --depth === 0) return page.slice(start, i + 1);
  }
  throw new Error(`armor_and_ingot_fusion.html : fonction ${name} non fermée`);
}

export interface LegacyImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface LegacyPaletteColor {
  r: number;
  g: number;
  b: number;
  L: number;
  a: number;
  b_: number;
  hex: string;
  count: number;
  enabled: boolean;
}

export interface LegacyFusion {
  fns: Record<(typeof FUNCTIONS)[number], (...args: Loose[]) => Loose>;
  extract(image: LegacyImage): LegacyPaletteColor[];
  process(source: LegacyImage, palette: LegacyPaletteColor[], mode: string, normalize: boolean, invert: boolean): LegacyImage | null;
  filters(base: LegacyImage, hue: number, sat: number, bri: number, con: number): LegacyImage;
}

const BODY = `
const noop = () => {};
const classes = { add: noop, remove: noop, toggle: noop };
const el = () => ({ classList: classes, textContent: '', disabled: true, checked: false, width: 0, height: 0 });
const els = { canvas: el(), sizeText: el(), optNormalize: el(), optInvert: el(), placeholder: el(), controls: el(), btnDownload: el(), btnCompare: el() };
const sliders = { hue: { value: '0' }, sat: { value: '0' }, bri: { value: '0' }, con: { value: '0' } };
const displays = { hue: el(), sat: el(), bri: el(), con: el() };
const ctx = { putImageData: noop };
let ingotPixels = null;
const imgIngot = { get naturalWidth() { return ingotPixels ? ingotPixels.width : 0; }, get width() { return ingotPixels.width; }, get height() { return ingotPixels.height; } };
const document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: noop, getImageData: () => ({ data: ingotPixels.data }) }) }) };
class ImageData { constructor(data, width, height) { this.data = data; this.width = width; this.height = height; } }
function setStatus() {}
let extractedPalette = [];
let armorSourceData = null;
let baseImageData = null;
let finalImageData = null;
let currentMode = 'palette';
let showingOriginal = false;
${FUNCTIONS.map(legacyFunction).join('\n')}
return {
  fns: { ${FUNCTIONS.join(', ')} },
  extract(image) { ingotPixels = image; extractPaletteFromIngot(); return extractedPalette; },
  process(source, palette, mode, normalize, invert) {
    armorSourceData = source; extractedPalette = palette; currentMode = mode;
    els.optNormalize.checked = normalize; els.optInvert.checked = invert; baseImageData = null;
    processImages();
    return baseImageData;
  },
  filters(base, hue, sat, bri, con) {
    baseImageData = base;
    sliders.hue.value = String(hue); sliders.sat.value = String(sat); sliders.bri.value = String(bri); sliders.con.value = String(con);
    applyFilters();
    return finalImageData;
  },
};`;

let cached: LegacyFusion | undefined;

export function legacyFusion(): LegacyFusion {
  if (cached) return cached;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the legacy page is the point of the oracle
  cached = (new Function(BODY) as () => LegacyFusion)();
  return cached;
}
