// Unit tests of the palette rules. Every computed value the palette page's end-to-end spec pins is
// asserted here on the port; each test names the spec test it covers ("spec: <group> > <test>").
// Page defects kept by the port are pinned with a one-line "Page defect:" comment.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { classifyColorFamilyForPalette, deltaE, hexToRgb, hslToRgb, labToRgb, rgbToHex, rgbToHsl, rgbToLab } from '../../core/colour';
import type { RgbaImage } from '../textures/strip';
import { ALPHA_MIN, extractPalette, pixelKeyOfHex, type Palette } from './extract';
import {
  chipText, dimensionsLabel, EMPTY_MAPPING, mappingSummary, sliderLabel, swatchTitle1, swatchTitle2, TOAST_FADE_MS, TOAST_SHOW_MS, TOASTS,
  toleranceLabel, tooManyColours, totalColours, variationInfo,
} from './labels';
import { boundedSettings, fileTypeRefusal, imageRefusal, MAX_PIXELS, SLIDERS, sizeRefusal, sliderNumber } from './limits';
import { activeSeeds, computeMapping, computeMappingBounded, DEFAULT_SETTINGS, gradientPreview, MAX_SEEDS } from './mapping';
import { downloadNameOption, exportFileName } from './names';
import { applyMapping, BLINK_MS, blinkTick, colourAt, hexAtPointer, highlightSelection, pointerToPixel, shouldHighlight } from './recolour';
import { familyChips1, familyChips2, invertSelection, pickWithTolerance, selectAll, toggle } from './select';
import {
  addCustom2, applyStep, autoMode2, chooseFamily2, clear2, customColourRefusal, deselectAll1, download, EMPTY_SESSION, importImage, invert1, loadDemo, manualMode2,
  mappingOf, pick1, refresh, reloadDemo, resetImage1, resetSliders, runThreePassDemo, selectAll1, setComparing, setMappingMode, setOverride,
  setSlider, setZoom, toggle1, toggle2, toggleFamily1, toggleInvertGradient, undo, zoomStep, type PaletteSession,
} from './session';
import { cssSize, currentScale, displayScale, zoomIn, zoomLabel, zoomOut } from './zoom';

// ---------------------------------------------------------------- fixtures (the spec's, invented)

const img = (width: number, height: number, px: number[][]): RgbaImage => ({
  width, height, data: Uint8ClampedArray.from(px.flatMap((p) => (p.length === 3 ? [...p, 255] : p))),
});
/** Fixture A, 5x2: three reds, a transparent pixel, blue, an alpha-15 and an alpha-16 red. */
const A = img(5, 2, [[60, 0, 0], [150, 0, 0], [255, 100, 100], [0, 0, 0, 0], [0, 0, 255], [0, 0, 255], [0, 0, 255], [255, 0, 0, 15], [255, 0, 0, 16], [0, 0, 255]]);
/** Fixture B, 3x1: a purple ramp. */
const B = img(3, 1, [[64, 0, 128], [128, 0, 255], [208, 160, 255]]);
const RED3 = ['#960000', '#FF6464', '#FF0000'];
const DEMO_TITLES = [
  '#12131A (112 px) — L*:6', '#3F3F5A (27 px) — L*:28', '#646482 (13 px) — L*:43', '#15803D (16 px) — L*:47',
  '#16A34A (16 px) — L*:59', '#8E8EA8 (18 px) — L*:60', '#22C55E (12 px) — L*:70', '#84CC16 (18 px) — L*:75',
  '#B8B8D1 (4 px) — L*:75', '#4ADE80 (11 px) — L*:79', '#A3E635 (18 px) — L*:84', '#ECFCCB (14 px) — L*:97'];

function fnv(d: ArrayLike<number>): number {
  let h = 2166136261;
  for (let i = 0; i < d.length; i++) {
    h ^= d[i] ?? 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}
const sorted = (s: Iterable<string>): string[] => [...s].sort();
const px = (im: RgbaImage | null, i: number): number[] => Array.from(im?.data.subarray(i * 4, i * 4 + 4) ?? []);
const demo = (): PaletteSession => loadDemo(EMPTY_SESSION);
const withA = (): PaletteSession => importImage(demo(), 1, 'blade.PNG', A).session;
const withAB = (): PaletteSession => importImage(withA(), 2, 'ramp.png', B).session;
/** The spec's setSel1 / setSel2: a selection set directly, then the page's update. */
const sel = (s: PaletteSession, one: string[] | null, two: string[] | null = null): PaletteSession =>
  refresh({ ...s, ...(one ? { selected1: new Set(one) } : {}), ...(two ? { selected2: new Set(two) } : {}) });
const targets = (s: PaletteSession): string[] => [...mappingOf(s).values()];
const chips1 = (s: PaletteSession): string[] => familyChips1(s.palette1, s.selected1).map((c) => chipText(c.family.name, c.hexes.length));
const chips2 = (s: PaletteSession): string[] => familyChips2(s.palette2, s.selected2).map((c) => chipText(c.family.name, c.hexes.length));
const familyId = (p: Palette, name: string): string => {
  const f = [...p.values()].find((c) => c.family.name === name)?.family.id;
  if (f === undefined) throw new Error(`no family ${name}`);
  return f;
};
const resultBytesRed3 = [60, 0, 0, 255, 54, 14, 114, 255, 215, 170, 245, 255, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 15, 177, 98, 252, 16, 0, 0, 255, 255];

// ---------------------------------------------------------------- start-up

describe('start-up', () => {
  it('spec: start-up > loads the built-in demo (sizes, counts, chips, selections, rows, hashes, bar, defaults)', () => {
    const s = demo();
    expect([s.image1, s.image2, s.result].map((i) => dimensionsLabel(i?.width ?? 0, i?.height ?? 0))).toEqual(['32×32 px', '32×32 px', '32×32 px']);
    expect(totalColours(s.palette1.size)).toBe('12 couleurs uniques');
    expect([s.selected1.size, s.selected2.size]).toEqual([7, 6]);
    expect(mappingSummary(s.selected1.size, mappingOf(s).size)).toBe('7 sélectionnée(s) ➔ 7 générée(s)');
    expect(variationInfo(s.selected1.size, s.selected2.size)).toBe('6 choisie(s) ➔ 7 variation(s)');
    expect(chips1(s)).toEqual(['Vert / Émeraude (7)', 'Bleu / Azur (2)', 'Gris / Métal (2)', 'Contours / Noir (1)']);
    expect(chips2(s)).toEqual(['Rouge / Sanguin (3)', 'Or / Ambre (4)', 'Bleu / Azur (2)', 'Violet / Magenta (6)']);
    expect(sorted(s.selected1)).toEqual(['#15803D', '#16A34A', '#22C55E', '#4ADE80', '#84CC16', '#A3E635', '#ECFCCB']);
    expect(sorted(s.selected2)).toEqual(['#4A156B', '#6B1D99', '#8E24C2', '#B52BE0', '#D946EF', '#F075FF']);
    expect([...mappingOf(s)]).toEqual([
      ['#15803D', '#411E62'], ['#16A34A', '#69229B'], ['#22C55E', '#9C27CE'], ['#84CC16', '#B22FDA'], ['#4ADE80', '#C439E3'], ['#A3E635', '#D64CE7'],
      ['#ECFCCB', '#EF84F0']]);
    expect([fnv(s.image1?.data ?? []), fnv(s.image2?.data ?? []), fnv(s.result?.data ?? [])]).toEqual([3274813126, 625841631, 1814421290]);
    expect(gradientPreview(activeSeeds(s.palette2, s.selected2, s.settings.invertGradient))).toBe(
      'linear-gradient(90deg, #4A156B 0%, #6B1D99 20%, #8E24C2 40%, #B52BE0 60%, #D946EF 80%, #F075FF 100%)');
    expect(SLIDERS).toEqual({
      tolerance: { min: 0, max: 45, value: 0 }, lightnessOffset: { min: -40, max: 40, value: 0 }, saturationOffset: { min: -50, max: 50, value: 0 },
      contrastScale: { min: 40, max: 180, value: 100 }, hueShiftDeg: { min: 0, max: 30, value: 6 },
    });
    expect([toleranceLabel(0), sliderLabel(0, ''), sliderLabel(0, ''), sliderLabel(100, '%'), sliderLabel(6, '°')]).toEqual(['Exact (0)', '0', '0', '100%', '6°']);
    expect(s.settings).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.mappingMode).toBe('preserve_contrast');
    expect([s.history.length, s.mode2, s.zoom.image1, s.zoom.image2, s.zoom.result].map(String)).toEqual(['0', 'auto', 'null', 'null', 'null']);
    expect(zoomLabel(null)).toBe('Auto');
    expect(downloadNameOption(s.fileName1)).toEqual({ text: "Nom d'origine (image 1 chargée depuis un fichier)", disabled: true, value: 'dims' });
  });

  it('spec: start-up > the demo palette is sorted by L* and swatch titles carry hex, count and L*', () => {
    const s = demo();
    expect([...s.palette1.values()].map(swatchTitle1)).toEqual(DEMO_TITLES);
    expect(s.palette2.size).toBe(17);
    expect(swatchTitle2([...s.palette2.keys()][0] ?? '')).toMatch(/^#[0-9A-F]{6} — Cliquez pour activer\/désactiver cette couleur source$/);
  });

  it('spec: start-up > "Charger démo par défaut" restores the demo and says so', () => {
    const st = reloadDemo(deselectAll1(demo()));
    expect(st.session.selected1.size).toBe(7);
    expect(fnv(st.session.result?.data ?? [])).toBe(1814421290);
    expect(st.toast).toEqual({ text: 'Sprites de démonstration rechargés.', kind: 'info' });
  });
});

// ---------------------------------------------------------------- colour functions (core, reused by the port)

describe('colour functions (the port reuses core: the page computes the same, see the parity test)', () => {
  it('spec: colour functions > hex <-> rgb, clamping and upper case', () => {
    expect(rgbToHex(300, -5, 127.5)).toBe('#FF0080');
    expect(rgbToHex(10.4, 10.5, 10.6)).toBe('#0A0B0B');
    expect(hexToRgb(' #123456 ')).toEqual({ r: 18, g: 52, b: 86 });
  });
  it('spec: colour functions > hsl conversions: primaries, greys, hue wrap and clamps', () => {
    expect(rgbToHsl(128, 128, 128)).toEqual({ h: 0, s: 0, l: 50.19607843137255 });
    expect(hslToRgb(-120, 100, 50)).toEqual({ r: 0, g: 0, b: 255 });
    expect(hslToRgb(480, 100, 50)).toEqual({ r: 0, g: 255, b: 0 });
    expect(hslToRgb(0, 200, 50)).toEqual(hslToRgb(0, 100, 50));
    expect(hslToRgb(0, 100, 150)).toEqual({ r: 255, g: 255, b: 255 });
    expect(hslToRgb(0, 100, -10)).toEqual({ r: 0, g: 0, b: 0 });
  });
  it('spec: colour functions > Lab conversion: known values, round trip, out-of-gamut clamp, deltaE', () => {
    expect(Math.round(rgbToLab(255, 255, 255).L)).toBe(100);
    const red = rgbToLab(255, 0, 0);
    expect([red.L, red.a, red.b].map((v) => Math.round(v * 10) / 10)).toEqual([53.2, 80.1, 67.2]);
    let worst = 0;
    for (let v = 0; v < 256; v += 15) {
      const lab = rgbToLab(v, 255 - v, (v * 7) & 255);
      const back = labToRgb(lab.L, lab.a, lab.b);
      worst = Math.max(worst, Math.abs(back.r - v), Math.abs(back.g - (255 - v)), Math.abs(back.b - ((v * 7) & 255)));
    }
    expect(worst).toBe(0);
    expect(labToRgb(50, 120, 120)).toEqual({ r: 255, g: 0, b: 0 });
    expect(deltaE({ L: 0, a: 5, b: 12 }, { L: 0, a: 0, b: 0 })).toBe(13);
  });
  it('spec: colour functions > family classification: thresholds on lightness, saturation and hue', () => {
    const id = (hex: string): string => classifyColorFamilyForPalette(hex).id;
    expect(id('#3D0000')).toBe(id('#000000'));
    expect(id('#3E0000')).toBe(id('#FF0000'));
    expect(id('#8F7070')).toBe(id('#808080'));
    expect(id('#9A6666')).toBe(id('#FF0000'));
    const byHue = (h: number): string => { const c = hslToRgb(h, 100, 50); return classifyColorFamilyForPalette(rgbToHex(c.r, c.g, c.b)).name; };
    expect([0, 10, 350].map(byHue)).toEqual(Array(3).fill('Rouge / Sanguin'));
    expect([30, 60].map(byHue)).toEqual(Array(2).fill('Or / Ambre'));
    expect([90, 120].map(byHue)).toEqual(Array(2).fill('Vert / Émeraude'));
    expect([180, 240].map(byHue)).toEqual(Array(2).fill('Bleu / Azur'));
    expect([270, 300, 335].map(byHue)).toEqual(Array(3).fill('Violet / Magenta'));
    const f = (hex: string): [string, string, number] => { const c = classifyColorFamilyForPalette(hex); return [c.name, c.badge, c.order]; };
    expect([f('#000000'), f('#808080'), f('#FF0000'), f('#FFC000'), f('#00FF00'), f('#0000FF'), f('#8000FF')]).toEqual([
      ['Contours / Noir', '#1e293b', 99], ['Gris / Métal', '#94a3b8', 90], ['Rouge / Sanguin', '#ef4444', 1], ['Or / Ambre', '#f59e0b', 2],
      ['Vert / Émeraude', '#22c55e', 3], ['Bleu / Azur', '#3b82f6', 4], ['Violet / Magenta', '#d946ef', 5]]);
  });
});

// ---------------------------------------------------------------- import

describe('import', () => {
  it('spec: import > image 1: native size kept, palette extracted, alpha below 16 ignored, name and toast', () => {
    const st = importImage(demo(), 1, 'blade.PNG', A);
    const s = st.session;
    expect([s.image1?.width, s.image1?.height]).toEqual([5, 2]);
    expect([...s.palette1.values()].map(swatchTitle1)).toEqual([
      '#3C0000 (1 px) — L*:9', '#960000 (1 px) — L*:31', '#0000FF (4 px) — L*:32', '#FF0000 (1 px) — L*:53', '#FF6464 (1 px) — L*:63']);
    expect(chips1(s)).toEqual(['Rouge / Sanguin (3)', 'Bleu / Azur (1)', 'Contours / Noir (1)']);
    expect([...s.selected1]).toEqual(['#0000FF']);
    expect(st.toast).toEqual({ text: 'Image 1 importée (5×2 px — 5 couleurs)', kind: 'success' });
    expect(downloadNameOption(s.fileName1)).toEqual({ text: "Nom d'origine (blade.png)", disabled: false, value: 'original' });
    expect(ALPHA_MIN).toBe(16);
  });
  it('spec: import > image 1: pixels are not altered by loading', () => {
    const s = withA();
    expect(Array.from(s.image1?.data ?? [])).toEqual(Array.from(A.data));
    expect(Array.from(A.data.subarray(12, 16))).toEqual([0, 0, 0, 0]);
  });
  it('spec: import > image 2: palette, mode back to auto, purple ramp preferred', () => {
    const st = importImage(clear2(withA()), 2, 'ramp.png', B);
    expect(st.toast).toEqual({ text: 'Image 2 importée (3×1 px — 3 couleurs)', kind: 'success' });
    expect(chips2(st.session)).toEqual(['Violet / Magenta (3)']);
    expect(st.session.mode2).toBe('auto');
    expect(sorted(st.session.selected2)).toEqual(['#400080', '#8000FF', '#D0A0FF']);
  });
  it('spec: import > image 2 without purple: biggest non-grey family, then grey, dark never auto-picked', () => {
    const two = (im: RgbaImage): PaletteSession => importImage(withA(), 2, 'x.png', im).session;
    expect(sorted(two(img(6, 1, [[0, 255, 0], [255, 192, 0], [255, 160, 0], [128, 128, 128], [100, 100, 100], [200, 200, 200]])).selected2)).toEqual(['#FFA000', '#FFC000']);
    expect(sorted(two(img(3, 1, [[128, 128, 128], [100, 100, 100], [0, 0, 0]])).selected2)).toEqual(['#646464', '#808080']);
    const dark = two(img(2, 1, [[0, 0, 0], [10, 10, 10]]));
    expect([...dark.selected2]).toEqual([]);
    expect(chips2(dark)).toEqual(['Contours / Noir (2)']);
    expect(variationInfo(dark.selected1.size, dark.selected2.size)).toBe('Auto (Rampe dominante)');
  });
  it('spec: import > image 1 with only dark colours selects nothing', () => {
    const s = importImage(withAB(), 1, 'd.png', img(2, 1, [[0, 0, 0], [10, 10, 10]])).session;
    expect([...s.selected1]).toEqual([]);
    expect(mappingSummary(s.selected1.size, mappingOf(s).size)).toBe('0 sélectionnée(s) ➔ 0 générée(s)');
    expect(EMPTY_MAPPING).toBe("Sélectionnez des couleurs sur l'Image 1 pour générer les variations.");
  });
  it('spec: import > file names: extension replaced by .png, kept dots, no extension, upper case', () => {
    expect(['a.b.jpg', 'noext', 'X.PNG'].map((n) => exportFileName(n, 'original', 1, 1))).toEqual(['a.b.png', 'noext.png', 'X.png']);
  });
  it('spec: import > refusals: not an image, undecodable, too large (the screen leaves the session unchanged)', () => {
    expect(fileTypeRefusal('text/plain')).toBe(TOASTS.notAnImage);
    expect(fileTypeRefusal('image/png')).toBeNull();
    expect(TOASTS.decodeError).toBe('Impossible de décoder cette image.');
    expect(sizeRefusal(4097, 4096)).toBe('Image trop grande ou sans dimensions (4097×4096 px, max 4096×4096 px).');
    expect(sizeRefusal(4096, 4096)).toBeNull();
    expect(sizeRefusal(0, 3)).not.toBeNull();
    expect(MAX_PIXELS).toBe(4096 * 4096);
  });
  it('spec: import > a new image 1 clears history, zoom and manual colours', () => {
    let s = applyStep(demo()).session;
    s = zoomStep(s, 'image1', 'in', 32, 96);
    s = setOverride(s, [...mappingOf(s).keys()][0] ?? '', '#00ff00');
    expect([s.history.length, s.zoom.image1]).toEqual([1, 5]); // fitted 3x (96 px for 32), "+" -> 5x
    const next = importImage(s, 1, 'blade.PNG', A).session;
    expect([next.history.length, next.zoom.image1, next.zoom.result, next.overrides.size]).toEqual([0, null, null, 0]);
  });
});

// ---------------------------------------------------------------- selection on image 1

describe('selection on image 1', () => {
  it('spec: selection on image 1 > swatch click toggles one colour; family chip toggles the whole family', () => {
    let s = deselectAll1(withAB());
    s = toggle1(s, '#960000');
    expect([...s.selected1]).toEqual(['#960000']);
    expect([...toggle1(s, '#960000').selected1]).toEqual([]);
    const red = familyId(s.palette1, 'Rouge / Sanguin');
    s = toggleFamily1(deselectAll1(s), red);
    expect(sorted(s.selected1)).toEqual(sorted(RED3));
    expect([...toggleFamily1(s, red).selected1]).toEqual([]);
  });
  it('spec: selection on image 1 > select all, invert, deselect all', () => {
    const s = withAB();
    expect(selectAll1(deselectAll1(s)).selected1.size).toBe(5);
    expect(invert1(deselectAll1(s)).selected1.size).toBe(5);
    expect(sorted(invert1(sel(s, ['#0000FF', '#960000'])).selected1)).toEqual(['#3C0000', '#FF0000', '#FF6464']);
    expect(deselectAll1(s).selected1.size).toBe(0);
  });

  /** Pointer at the middle of pixel (x, y) of image 1 shown at scale 10. */
  const at = (s: PaletteSession, x: number, y: number): string | null => {
    const im = s.image1 ?? A;
    const rect = { left: 0, top: 0, width: im.width * 10, height: im.height * 10 };
    return hexAtPointer(im, rect, (x + 0.5) * 10, (y + 0.5) * 10);
  };
  it('spec: selection on image 1 > canvas click toggles the colour under the pointer; transparent pixels do nothing', () => {
    let s = deselectAll1(withAB());
    s = pick1(s, at(s, 1, 0), 0);
    expect([...s.selected1]).toEqual(['#960000']);
    s = pick1(s, at(s, 1, 0), 0);
    expect([...s.selected1]).toEqual([]);
    expect(at(s, 3, 0)).toBeNull();
    expect(at(s, 2, 1)).toBeNull();
    expect(pick1(s, null, 0)).toBe(s);
    expect([...pick1(s, at(s, 3, 1), 0).selected1]).toEqual(['#FF0000']);
  });
  it('spec: selection on image 1 > tolerance slider: label text and delta-E neighbourhood', () => {
    expect([toleranceLabel(20), toleranceLabel(0)]).toEqual(['ΔE ≤ 20', 'Exact (0)']);
    const p = withAB().palette1;
    const lab = (h: string) => p.get(h)?.lab ?? { L: 0, a: 0, b: 0 };
    const r1 = (v: number): number => Math.round(v * 10) / 10;
    expect([deltaE(lab('#FF0000'), lab('#FF6464')), deltaE(lab('#FF0000'), lab('#960000')), deltaE(lab('#960000'), lab('#3C0000')), deltaE(lab('#0000FF'), lab('#FF0000'))].map(r1))
      .toEqual([42.8, 41.5, 45.5, 176.3]);
    expect(deltaE(lab('#960000'), lab('#FF6464'))).toBeLessThanOrEqual(45);
    let s = deselectAll1(withAB());
    const click = (x: number, y: number, tol: number): string[] => { s = pick1(s, at(s, x, y), tol); return sorted(s.selected1); };
    expect(click(3, 1, 41)).toEqual(['#FF0000']);
    expect(click(3, 1, 41)).toEqual([]);
    expect(click(3, 1, 42)).toEqual(['#960000', '#FF0000']);
    expect(click(3, 1, 42)).toEqual([]);
    expect(click(3, 1, 43)).toEqual(['#960000', '#FF0000', '#FF6464']);
    s = deselectAll1(s);
    expect(click(1, 0, 45)).toEqual(['#960000', '#FF0000', '#FF6464']);
  });
  it('spec: selection on image 1 > hover badge shows the hex under the pointer, hidden on transparent pixels', () => {
    const s = withA();
    expect([at(s, 2, 0), at(s, 0, 0), at(s, 3, 0)]).toEqual(['#FF6464', '#3C0000', null]);
    expect(pointerToPixel(A, { left: 0, top: 0, width: 50, height: 20 }, 50, 5)).toBeNull();
    expect(colourAt(A, 7, 1)).toBeNull();
  });
  it('spec: selection on image 1 > selecting changes the result: only selected colours, alpha untouched', () => {
    const s = sel(withAB(), ['#960000']);
    const rows = [...mappingOf(s)];
    expect(rows.length).toBe(1);
    const dst = hexToRgb(rows[0]?.[1] ?? '');
    expect(px(s.result, 1)).toEqual([dst.r, dst.g, dst.b, 255]);
    expect(px(s.result, 0)).toEqual(px(A, 0));
    expect(Array.from(s.result?.data.subarray(8) ?? [])).toEqual(Array.from(A.data.subarray(8)));
  });
});

// ---------------------------------------------------------------- mapping

describe('colour mapping', () => {
  const red3 = (): PaletteSession => sel(withAB(), RED3);
  it('spec: colour mapping > default: single blue source colour gets the middle of the ramp', () => {
    const s = withAB();
    expect([...mappingOf(s)]).toEqual([['#0000FF', '#9020FF']]);
    expect(Array.from(s.result?.data ?? [])).toEqual([60, 0, 0, 255, 150, 0, 0, 255, 255, 100, 100, 255, 0, 0, 0, 0, 144, 32, 255, 255, 144, 32, 255, 255, 144, 32, 255, 255, 255, 0, 0, 15, 255, 0, 0, 16, 144, 32, 255, 255]);
    expect(variationInfo(s.selected1.size, s.selected2.size)).toBe('3 choisie(s) ➔ 1 variation(s)');
  });
  it('spec: colour mapping > three modes on three red source colours', () => {
    const s = red3();
    expect(targets(s)).toEqual(['#360E72', '#B162FC', '#D7AAF5']);
    expect(Array.from(s.result?.data ?? [])).toEqual(resultBytesRed3);
    expect(targets(setMappingMode(s, 'source_range'))[1]).toBe('#AD59FC');
    expect(targets(setMappingMode(s, 'uniform'))[1]).toBe('#8000FF');
  });
  it('spec: colour mapping > the mapping table is sorted by source L* and the summary counts match', () => {
    const s = sel(withAB(), ['#FF6464', '#3C0000', '#960000']);
    expect([...mappingOf(s).keys()]).toEqual(['#3C0000', '#960000', '#FF6464']);
    expect(mappingSummary(s.selected1.size, mappingOf(s).size)).toBe('3 sélectionnée(s) ➔ 3 générée(s)');
  });
  it('spec: colour mapping > invert gradient reverses the ramp; reset un-inverts', () => {
    const s = toggleInvertGradient(red3());
    expect(targets(s)).toEqual(['#C8AAF5', '#7C04E0', '#4A0E72']);
    const r = resetSliders(s);
    expect([r.settings.invertGradient, targets(r)[0]]).toEqual([false, '#360E72']);
  });
  it('spec: colour mapping > sliders change the result; labels follow', () => {
    const s = red3();
    const t = (k: Parameters<typeof setSlider>[1], v: number): string[] => targets(setSlider(s, k, v));
    expect(t('lightnessOffset', 20)).toEqual(['#651AD6', '#CB97FD', '#EEDBFB']);
    expect(t('lightnessOffset', -40)).toEqual(['#250A4E', '#4D0393', '#7616B4']);
    expect(t('saturationOffset', 30)).toEqual(['#330080', '#B15FFF', '#D9A0FF']);
    expect(t('saturationOffset', -50)).toEqual(['#3C2E52', '#B08AD4', '#D2C2DD']);
    expect(t('contrastScale', 180)).toEqual(['#250A4E', '#BD79FD', '#F1E1FB']);
    expect(t('contrastScale', 40)).toEqual(['#5D18C5', '#A345FC', '#B25AEB']);
    expect(t('hueShiftDeg', 30)).toEqual(['#0E0E72', '#CA62FC', '#F5AAF4']);
    expect(t('hueShiftDeg', 0)).toEqual(['#400E72', '#AB62FC', '#D0AAF5']);
    expect([sliderLabel(20, ''), sliderLabel(-40, ''), sliderLabel(30, ''), sliderLabel(180, '%'), sliderLabel(40, '%'), sliderLabel(30, '°'), sliderLabel(0, '°')])
      .toEqual(['+20', '-40', '+30', '180%', '40%', '30°', '0°']);
  });
  it('spec: colour mapping > "Réinit." restores every slider, its label and the invert flag', () => {
    let s = toggleInvertGradient(red3());
    for (const [k, v] of [['lightnessOffset', 20], ['saturationOffset', -10], ['contrastScale', 150], ['hueShiftDeg', 12]] as const) s = setSlider(s, k, v);
    s = resetSliders(s);
    expect({ ...s.settings, mappingMode: 'x' }).toEqual({ ...DEFAULT_SETTINGS, mappingMode: 'x' });
  });
  it('spec: colour mapping > values outside the range are clamped by the control itself', () => {
    // On the page the range input clamps (the Palette tab's range inputs do too: checked in
    // tests/palette-tab.spec.js); the page then reads its text with parseInt (sliderNumber).
    // The tab relies on that range-input clamp and does not call boundedSettings. Here:
    // boundedSettings, the boundary for settings that do not come from the sliders, and the
    // mapping it yields is the one of the clamped value, not of the raw one.
    expect([sliderNumber('40'), sliderNumber(''), sliderNumber('abc'), sliderNumber('12.7')]).toEqual([40, 0, 0, 12]);
    const raw = { ...DEFAULT_SETTINGS, lightnessOffset: 999, saturationOffset: -999, contrastScale: -5, hueShiftDeg: 31 };
    const b = boundedSettings(raw);
    expect([b.lightnessOffset, b.saturationOffset, b.contrastScale, b.hueShiftDeg]).toEqual([40, -50, 40, 30]);
    const s = red3();
    const clamped = { ...s.settings, lightnessOffset: 40, saturationOffset: -50, contrastScale: 40, hueShiftDeg: 30 };
    expect([...computeMapping(s.palette1, s.selected1, s.palette2, s.selected2, b, s.overrides)])
      .toEqual([...computeMapping(s.palette1, s.selected1, s.palette2, s.selected2, clamped, s.overrides)]);
    expect([...computeMapping(s.palette1, s.selected1, s.palette2, s.selected2, b, s.overrides)])
      .not.toEqual([...computeMapping(s.palette1, s.selected1, s.palette2, s.selected2, raw, s.overrides)]);
    expect([sliderLabel(b.lightnessOffset, ''), sliderLabel(b.contrastScale, '%')]).toEqual(['+40', '40%']);
  });
  it('spec: colour mapping > one chosen colour on image 2 rebuilds the relief from the source lightness', () => {
    const s = sel(red3(), null, ['#8000FF']);
    expect(targets(s)).toEqual(['#5817B9', '#9B2AFB', '#B25BEB']);
    expect(variationInfo(s.selected1.size, s.selected2.size)).toBe('1 choisie(s) ➔ 3 variation(s)');
    expect(gradientPreview(activeSeeds(s.palette2, s.selected2, false))).toBe('linear-gradient(90deg, #400080, #8000FF, #C080FF)');
  });
  it('spec: colour mapping > two chosen colours, one source colour, and no chosen colour', () => {
    let s = sel(red3(), null, ['#8000FF', '#400080']);
    expect(targets(s)).toEqual(['#350E70', '#7604D7', '#9722E4']);
    s = sel(s, ['#960000']);
    expect(targets(s)).toEqual(['#5F00BD']);
    s = sel(s, null, []);
    expect(targets(s)).toEqual(['#9020FF']);
    expect(variationInfo(s.selected1.size, 0)).toBe('Auto (Rampe dominante)');
    expect(gradientPreview(activeSeeds(s.palette2, s.selected2, false))).toBe('linear-gradient(90deg, #400080 0%, #8000FF 50%, #D0A0FF 100%)');
  });
  it('spec: colour mapping > nothing selected on image 1: result equals the source, empty message', () => {
    const s = deselectAll1(withAB());
    expect(Array.from(s.result?.data ?? [])).toEqual(Array.from(A.data));
    expect(mappingOf(s).size).toBe(0);
  });
  it('spec: colour mapping > image 2 emptied of colours: no ramp, no mapping', () => {
    const s = refresh({ ...sel(withAB(), ['#960000'], []), palette2: new Map() });
    expect(mappingSummary(s.selected1.size, mappingOf(s).size)).toBe('1 sélectionnée(s) ➔ 0 générée(s)');
    expect(gradientPreview(activeSeeds(s.palette2, s.selected2, false))).toBe('#0f172a');
  });
  it('spec: colour mapping > a manual colour on the mapping table overrides one entry; any other control clears it', () => {
    let s = setOverride(red3(), '#FF0000', '#00ff00');
    expect(mappingOf(s).get('#FF0000')).toBe('#00FF00');
    expect(px(s.result, 8)).toEqual([0, 255, 0, 16]);
    expect(px(s.result, 6)).toEqual([0, 0, 255, 255]);
    s = setSlider(s, 'lightnessOffset', 1);
    expect(s.overrides.size).toBe(0);
  });
  it('spec: colour mapping > hold-to-compare shows the source while pressed and the result on release', () => {
    const s = setComparing(red3(), true);
    expect(Array.from(s.result?.data ?? [])).toEqual(Array.from(A.data));
    expect(px(setComparing(s, false).result, 1)).toEqual([54, 14, 114, 255]);
  });
});

// ---------------------------------------------------------------- selection on image 2

describe('selection on image 2', () => {
  it('spec: selection on image 2 > swatch click and canvas click switch to manual and toggle one colour', () => {
    let s = toggle2(withAB(), '#8000FF');
    expect([s.mode2, sorted(s.selected2)]).toEqual(['manual', ['#400080', '#D0A0FF']]);
    const im = s.image2 ?? B;
    s = toggle2(s, hexAtPointer(im, { left: 0, top: 0, width: 30, height: 10 }, 15, 5));
    expect(s.selected2.size).toBe(3);
    expect(toggle2(s, null)).toBe(s);
  });
  it('spec: selection on image 2 > a family chip replaces the selection by that family; dark chip hidden', () => {
    let s = importImage(withA(), 2, 'mix.png', img(5, 1, [[0, 255, 0], [255, 192, 0], [255, 160, 0], [0, 0, 0], [128, 0, 255]])).session;
    expect(chips2(s)).toEqual(['Or / Ambre (2)', 'Vert / Émeraude (1)', 'Violet / Magenta (1)']);
    expect([...s.selected2]).toEqual(['#8000FF']);
    s = chooseFamily2(s, familyId(s.palette2, 'Or / Ambre'));
    expect(sorted(s.selected2)).toEqual(['#FFA000', '#FFC000']);
    // Page defect: a chip click on image 2 keeps the mode (auto) although the selection is hand-picked.
    expect(s.mode2).toBe('auto');
  });
  it('spec: selection on image 2 > mode buttons: manual keeps the selection and toasts; auto re-picks the ramp', () => {
    const base = toggle2(withAB(), '#8000FF');
    const st = manualMode2(base);
    expect(st.toast).toEqual({ text: TOASTS.manualMode, kind: 'info' });
    expect(st.session.selected2).toBe(base.selected2);
    const cleared = clear2(st.session);
    expect([cleared.mode2, cleared.selected2.size]).toEqual(['manual', 0]);
    const auto = autoMode2(cleared);
    expect([auto.mode2, auto.selected2.size]).toEqual(['auto', 3]);
  });
  it('spec: selection on image 2 > "+ Couleur" adds a selected colour in manual mode; twice does not duplicate', () => {
    let s = addCustom2(withAB(), '#00ff80');
    expect([s.mode2, sorted(s.selected2), s.palette2.size]).toEqual(['manual', ['#00FF80', '#400080', '#8000FF', '#D0A0FF'], 4]);
    s = addCustom2(s, '#00ff80');
    expect(s.palette2.size).toBe(4);
    expect(chips2(s)).toEqual(['Vert / Émeraude (1)', 'Violet / Magenta (3)']);
    // Page defect: the added colour goes at the end of the palette, not at its L* place.
    expect([...s.palette2.keys()].at(-1)).toBe('#00FF80');
  });
});

// ---------------------------------------------------------------- apply, undo, reset

describe('apply, undo, reset', () => {
  it('spec: apply, undo, reset > apply with nothing selected is refused with a warning', () => {
    const s = deselectAll1(withAB());
    const st = applyStep(s);
    expect(st).toEqual({ session: s, toast: { text: TOASTS.applyNeedsSelection, kind: 'warn' } });
    expect(st.session.history.length).toBe(0);
  });
  it('spec: apply, undo, reset > apply bakes the result, clears the selection, enables undo; undo and reset restore', () => {
    const red = sel(withAB(), RED3);
    const one = applyStep(red);
    expect(one.toast).toEqual({ text: TOASTS.applied, kind: 'success' });
    expect([one.session.selected1.size, one.session.history.length]).toEqual([0, 1]);
    expect(Array.from(one.session.image1?.data ?? [])).toEqual(resultBytesRed3);
    expect(totalColours(one.session.palette1.size)).toBe('5 couleurs uniques');
    const two = applyStep(selectAll1(one.session)).session;
    expect(two.history.length).toBe(2);
    const u1 = undo(two);
    expect(u1.toast).toEqual({ text: 'Étape précédente restaurée.', kind: 'info' });
    expect(Array.from(u1.session.image1?.data ?? [])).toEqual(resultBytesRed3);
    const u2 = undo(u1.session).session;
    expect([Array.from(u2.image1?.data ?? []), u2.history.length]).toEqual([Array.from(A.data), 0]);
    expect(undo(u2).toast).toBeNull();
    const r = resetImage1(two);
    expect(r.toast).toEqual({ text: "Image 1 réinitialisée à l'original.", kind: 'info' });
    expect([Array.from(r.session.image1?.data ?? []), [...r.session.selected1]]).toEqual([Array.from(A.data), ['#0000FF']]);
  });
  it('spec: apply, undo, reset > there is no keyboard shortcut: Ctrl+Z does not undo', () => {
    // Page defect kept: no key binding exists. Screen-only: tests/palette-tab.spec.js presses
    // Ctrl+Z in the Palette tab and checks image 1 and the history are unchanged. Here: the only
    // way back is the "Annuler" transition, one step per call, and it does nothing on an empty
    // history (so the screen's button, the sole caller, cannot go past the first state).
    const one = applyStep(sel(withAB(), RED3)).session;
    const two = applyStep(selectAll1(one)).session;
    expect(two.history.length).toBe(2);
    const once = undo(two);
    expect([once.session.history.length, once.toast?.text]).toEqual([1, TOASTS.undone]);
    const empty = undo(undo(once.session).session);
    expect(empty.toast).toBeNull();
    expect(undo(empty.session).session).toBe(empty.session);
  });
  it('page defect: apply while comparing bakes the unchanged image', () => {
    // Page defect: "apply" during hold-to-compare stores the shown (unmodified) result as the new image 1.
    const s = setComparing(sel(withAB(), RED3), true);
    const st = applyStep(s);
    expect(Array.from(st.session.image1?.data ?? [])).toEqual(Array.from(A.data));
    expect(st.session.history.length).toBe(1);
  });
});

// ---------------------------------------------------------------- download

describe('download', () => {
  it('spec: download > original name option: image 1 file name as .png, exact pixels, native size, toast', () => {
    const s = sel(importImage(withAB(), 1, 'blade.jpeg', A).session, RED3);
    const d = download(s, downloadNameOption(s.fileName1).value);
    expect(d).toEqual({ name: 'blade.png', toast: { text: 'PNG exporté en 5×2 px : blade.png', kind: 'success' } });
    expect([s.result?.width, s.result?.height, px(s.result, 1)]).toEqual([5, 2, [54, 14, 114, 255]]);
  });
  it('spec: download > size option: pixelpalette_<W>x<H>.png', () => {
    expect(download(withAB(), 'dims')?.name).toBe('pixelpalette_5x2.png');
  });
  it('spec: download > demo (no file name): 32x32, name by size, result bytes', () => {
    const s = demo();
    expect(download(s, 'original')?.name).toBe('pixelpalette_32x32.png');
    expect(fnv(s.result?.data ?? [])).toBe(1814421290);
    expect(download(EMPTY_SESSION, 'dims')).toBeNull();
  });
  it('spec: download > while "before" is held, the export is the unmodified image', () => {
    // Page defect kept: the export takes the result as shown, so holding "before" exports the source.
    expect(fnv(setComparing(demo(), true).result?.data ?? [])).toBe(3274813126);
  });
});

// ---------------------------------------------------------------- zoom

describe('zoom', () => {
  it('spec: zoom > auto zoom: largest whole multiple that fits; canvas resolution never changes', () => {
    const scale = displayScale(5, 2, null, 400, 300);
    expect(Number.isInteger(scale)).toBe(true);
    expect(scale).toBe(Math.floor(Math.min((400 - 32) / 5, (300 - 32) / 2)));
    expect(cssSize(5, 2, scale)).toEqual({ width: 5 * scale, height: 2 * scale });
    expect(displayScale(2000, 10, null, 400, 300)).toBeCloseTo(368 / 2000);
  });
  it('spec: zoom > buttons: 1:1, +, -, Auto on each panel, labels and clamping', () => {
    let s = setZoom(withA(), 'image1', 1);
    const step = (dir: 'in' | 'out'): string => { s = zoomStep(s, 'image1', dir, 5, 5); return zoomLabel(s.zoom.image1); };
    expect([zoomLabel(s.zoom.image1), cssSize(5, 2, 1)]).toEqual(['1x', { width: 5, height: 2 }]);
    expect(step('in')).toBe('1.5x');
    expect(cssSize(5, 2, 1.5)).toEqual({ width: 8, height: 3 });
    expect(step('in')).toBe('2x');
    expect(step('in')).toBe('4x');
    for (let i = 0; i < 20; i++) step('in');
    expect(zoomLabel(s.zoom.image1)).toBe('32x');
    s = setZoom(s, 'image1', 1);
    expect(step('out')).toBe('0.5x');
    expect(step('out')).toBe('0.5x');
    expect(cssSize(5, 2, 0.5)).toEqual({ width: 3, height: 1 });
    s = setZoom(s, 'image1', null);
    expect(zoomLabel(s.zoom.image1)).toBe('Auto');
    s = setZoom(s, 'result', 1);
    expect([zoomLabel(s.zoom.result), zoomLabel(s.zoom.image1)]).toEqual(['1x', 'Auto']);
    s = zoomStep(s, 'image2', 'in', 3, 30);
    expect(zoomLabel(s.zoom.image2)).toMatch(/x$/);
  });
  it('page defect: "-" from a fitted scale below 0.5 never goes up to 0.5', () => {
    // Page defect: the floor is min(0.5, current), so a fitted 0.2x stays 0.2x on "-".
    expect(zoomOut(0.2)).toBe(0.2);
    expect(currentScale(null, 2000, 400)).toBe(0.2);
    expect(currentScale(null, 0, 0)).toBe(4);
  });
  it('zoom steps stay within bounds (property)', async () => {
    await fc.assert(
      fc.property(fc.double({ min: 0.01, max: 32, noNaN: true }), (cur) => {
        expect(zoomIn(cur)).toBeLessThanOrEqual(32);
        expect(zoomIn(cur)).toBeGreaterThan(Math.min(cur, 31.99));
        expect(zoomOut(cur)).toBeGreaterThanOrEqual(Math.min(0.5, cur));
        expect(zoomOut(cur)).toBeLessThanOrEqual(cur);
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------- timers and three-pass demo

describe('timers', () => {
  it('spec: timers > selection blink: selected colours turn white on image 1 only', () => {
    const s = sel(withAB(), ['#960000']);
    expect(BLINK_MS).toBe(450);
    let phase = blinkTick(true, false, s.selected1.size);
    expect(phase).toBe(true);
    const shown = shouldHighlight(true, phase, s.selected1.size) ? highlightSelection(s.image1 ?? A, s.selected1) : s.image1;
    expect([px(shown, 1), px(shown, 0)]).toEqual([[255, 255, 255, 255], [60, 0, 0, 255]]);
    expect(px(s.result, 1)).not.toEqual([255, 255, 255, 255]);
    phase = blinkTick(true, phase, 1);
    expect(shouldHighlight(true, phase, 1)).toBe(false);
    phase = blinkTick(true, phase, 1);
    expect(shouldHighlight(true, phase, 1)).toBe(true);
    expect(shouldHighlight(false, phase, 1)).toBe(false);
  });
  it('spec: timers > blink does nothing without a selection', () => {
    expect(blinkTick(true, false, 0)).toBe(false);
    expect(blinkTick(false, false, 3)).toBe(false);
    expect(shouldHighlight(true, true, 0)).toBe(false);
  });
  it('spec: timers > a toast fades after 2.8 s and is removed 0.3 s later; success/info styles', () => {
    expect([TOAST_SHOW_MS, TOAST_FADE_MS]).toEqual([2800, 300]);
    expect(reloadDemo(demo()).toast?.kind).toBe('info');
    expect(importImage(demo(), 1, 'a.png', A).toast?.kind).toBe('success');
  });
});

describe('three-pass demo', () => {
  it('spec: three-pass demo > bakes two passes and leaves the third as a live preview', () => {
    const st = runThreePassDemo(demo());
    const s = st.session;
    // Page defect: the toast announces three applied passes, only two are baked (history 2).
    expect(st.toast).toEqual({ text: 'Démo 3 passes appliquée : Lame Violette + Garde Or + Manche Rouge !', kind: 'success' });
    expect(s.history.length).toBe(2);
    expect(totalColours(s.palette1.size)).toBe('12 couleurs uniques');
    expect([sorted(s.selected1), sorted(s.selected2)]).toEqual([['#646482'], ['#881337', '#BE123C', '#FB7185']]);
    expect([fnv(s.image1?.data ?? []), fnv(s.result?.data ?? [])]).toEqual([134252238, 1811408210]);
  });
});

describe('layout', () => {
  it('spec: layout > window resize re-renders without changing pixels', () => {
    const s = demo();
    expect(fnv(refresh(s).result?.data ?? [])).toBe(fnv(s.result?.data ?? []));
  });
});

// ---------------------------------------------------------------- page defects and boundaries

describe('page defects kept and boundary functions', () => {
  it('page defect: a custom colour that does not parse is accepted as a raw key (black)', () => {
    // Page defect: "+ Couleur" does not validate its value; the raw upper-cased text becomes a key.
    const s = addCustom2(withAB(), 'oops');
    expect(s.palette2.get('OOPS')).toMatchObject({ r: 0, g: 0, b: 0, count: 1 });
  });
  it('page defect: a non-canonical hex key never matches a pixel', () => {
    // Page defect: pixels are compared by their canonical "#RRGGBB" text, so "#ff0000" maps nothing.
    expect(pixelKeyOfHex('#ff0000')).toBeNull();
    expect(pixelKeyOfHex('#FF0000')).toBe(0xff0000);
    expect(Array.from(applyMapping(A, new Map([['#ff0000', '#00FF00']])).data)).toEqual(Array.from(A.data));
    expect(Array.from(highlightSelection(A, new Set(['#960000 '])).data)).toEqual(Array.from(A.data));
  });
  it('page defect: NaN settings give "#NANNANNAN" targets (black pixels); boundedSettings is the boundary', () => {
    const s = withAB();
    const nan = { ...DEFAULT_SETTINGS, lightnessOffset: Number.NaN };
    const m = computeMapping(s.palette1, s.selected1, s.palette2, s.selected2, nan, new Map());
    expect([...m.values()]).toEqual(['#NANNANNAN']);
    expect(px(applyMapping(A, m), 4)).toEqual([0, 0, 0, 255]);
    const b = boundedSettings({ ...DEFAULT_SETTINGS, lightnessOffset: Number.NaN, saturationOffset: Infinity, contrastScale: 999, hueShiftDeg: 2.6 });
    expect(b).toEqual({ ...DEFAULT_SETTINGS, saturationOffset: 0, contrastScale: 180, hueShiftDeg: 3 });
    expect([...computeMapping(s.palette1, s.selected1, s.palette2, s.selected2, b, new Map()).values()][0]).toMatch(/^#[0-9A-F]{6}$/);
  });
  it('page defect: negative or fractional sizes pass sizeRefusal; imageRefusal is the boundary', () => {
    // Page defect: the page only refuses w*h = 0 or above the maximum, so -1 x -1 passes.
    expect(sizeRefusal(-1, -1)).toBeNull();
    expect(sizeRefusal(1.5, 2)).toBeNull();
    expect(imageRefusal({ width: -1, height: -1, data: new Uint8ClampedArray(4) })).not.toBeNull();
    expect(imageRefusal({ width: 1.5, height: 2, data: new Uint8ClampedArray(12) })).not.toBeNull();
    expect(imageRefusal({ width: 0, height: 0, data: new Uint8ClampedArray(0) })).not.toBeNull();
    expect(imageRefusal({ width: 4097, height: 4096, data: new Uint8ClampedArray(0) })).toBe(sizeRefusal(4097, 4096));
    expect(imageRefusal({ width: 2, height: 2, data: new Uint8ClampedArray(15) })).toMatch(/^Image incohérente/);
    expect(imageRefusal(A)).toBeNull();
  });
  it('fixed page defect: a huge seed list no longer throws (min/max by a loop); computeMappingBounded still refuses it', () => {
    // Page defect, fixed in the port: the page's Math.min(...seeds) overflows the engine's argument
    // limit on a very large ramp (RangeError in V8 near 123k, JSC at 65536). The port reads the
    // bounds with a loop. Every seed here has the same colour, so the ramp equals a two-seed one.
    const big = new Map<string, ReturnType<typeof extractPalette> extends ReadonlyMap<string, infer C> ? C : never>();
    const p = extractPalette({ width: 1, height: 1, data: Uint8ClampedArray.from([1, 2, 3, 255]) });
    const proto = [...p.values()][0];
    if (!proto) throw new Error('no colour');
    for (let i = 0; i < 400_000; i++) {
      const hex = rgbToHex((i >> 16) & 255, (i >> 8) & 255, i & 255);
      big.set(hex, { ...proto, hex });
    }
    const two = new Map([...big].slice(0, 2));
    const s = withAB();
    const got = computeMapping(s.palette1, s.selected1, big, new Set(), DEFAULT_SETTINGS, new Map());
    expect([...got]).toEqual([...computeMapping(s.palette1, s.selected1, two, new Set(), DEFAULT_SETTINGS, new Map())]);
    expect(got.size).toBe(s.selected1.size);
    expect(computeMappingBounded(s.palette1, s.selected1, big, new Set(), DEFAULT_SETTINGS, new Map())).toBeNull();
    expect(MAX_SEEDS).toBe(65536);
    expect([...(computeMappingBounded(s.palette1, s.selected1, s.palette2, s.selected2, DEFAULT_SETTINGS, new Map()) ?? [])]).toEqual([...mappingOf(s)]);
  });
  // Below the engine limit the loop and the page's spread read the same bounds: the oracle parity
  // suite (palette.parity.test.ts, legacy spread code) checks every mapping on random ramps.
});

// ---------------------------------------------------------------- seed limit at the session

/** w x h image whose every pixel is a distinct opaque colour (pixel i is colour i). */
function distinctColours(w: number, h: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([(i >> 16) & 255, (i >> 8) & 255, i & 255, 255], i * 4);
  return { width: w, height: h, data };
}

describe('seed limit at the session', () => {
  // Image 2's palette is the ramp when nothing is chosen (clear2), or a family of it (chooseFamily2,
  // autoMode2): above MAX_SEEDS colours the page's spread threw RangeError in those transitions.
  it('an image 2 above MAX_SEEDS colours is refused with a warning; the session is unchanged', () => {
    const s = withAB();
    const big = distinctColours(257, 256); // 65792 colours
    const st = importImage(s, 2, 'big.png', big);
    expect(st.toast).toEqual({ text: tooManyColours(65792), kind: 'warn' });
    expect(st.session).toBe(s);
    expect(tooManyColours(65792)).toBe('Image 2 refusée : 65792 couleurs uniques, au plus 65536 pour la rampe.');
  }, 60000);
  it('an image 2 of 400k colours is refused before any transition can reach the mapping', () => {
    const s = withAB();
    const st = importImage(s, 2, 'huge.png', distinctColours(640, 625));
    expect(st.session).toBe(s);
    expect(st.toast?.kind).toBe('warn');
    for (const next of [clear2(st.session), autoMode2(st.session), addCustom2(st.session, '#123456')]) expect(next.palette2.size).toBeLessThanOrEqual(MAX_SEEDS);
  }, 60000);
  it('exactly MAX_SEEDS colours are accepted; a new custom colour beyond it is refused, a known one is not', () => {
    const st = importImage(withA(), 2, 'full.png', distinctColours(256, 256));
    expect(st.toast?.kind).toBe('success');
    const s = st.session;
    expect(s.palette2.size).toBe(MAX_SEEDS);
    expect(customColourRefusal(s, '#123457')).toBe(tooManyColours(MAX_SEEDS + 1));
    expect(addCustom2(s, '#123457')).toBe(s);
    const known = [...s.palette2.keys()][5] ?? '';
    expect(customColourRefusal(s, known)).toBeNull();
    expect(addCustom2(s, known).selected2.has(known)).toBe(true);
    // Every ramp transition stays computable on the largest accepted palette.
    for (const next of [clear2(s), autoMode2(s), chooseFamily2(s, [...s.palette2.values()][0]?.family.id ?? '')]) {
      expect(next.palette2.size).toBe(MAX_SEEDS);
      expect(next.result).not.toBeNull();
    }
  }, 120000);
  it('image 1 has no seed limit (its palette is never a ramp)', () => {
    const st = importImage(withAB(), 1, 'many.png', distinctColours(257, 256));
    expect(st.toast?.kind).toBe('success');
    expect(st.session.palette1.size).toBe(65792);
  }, 60000);
});

// ---------------------------------------------------------------- properties

const imageArb: fc.Arbitrary<RgbaImage> = fc.tuple(fc.integer({ min: 1, max: 8 }), fc.integer({ min: 1, max: 8 })).chain(([w, h]) =>
  fc.array(fc.tuple(fc.integer({ min: 0, max: 5 }), fc.constantFrom(0, 15, 16, 128, 255)), { minLength: w * h, maxLength: w * h }).map((cells) => ({
    width: w,
    height: h,
    data: Uint8ClampedArray.from(cells.flatMap(([c, a]) => [c * 50, 255 - c * 40, (c * 97) & 255, a])),
  })),
);

describe('properties', () => {
  it('extract: counts sum to the opaque pixels; sorted by L*; every key canonical', async () => {
    await fc.assert(
      fc.property(imageArb, (im) => {
        const p = extractPalette(im);
        let opaque = 0;
        for (let i = 3; i < im.data.length; i += 4) if ((im.data[i] ?? 0) >= ALPHA_MIN) opaque++;
        expect([...p.values()].reduce((n, c) => n + c.count, 0)).toBe(opaque);
        const ls = [...p.values()].map((c) => c.lab.L);
        expect(ls).toEqual([...ls].sort((a, b) => a - b));
        for (const [k, c] of p) expect(k).toBe(rgbToHex(c.r, c.g, c.b));
      }),
      { numRuns: 200 },
    );
  });
  it('applyMapping keeps size and alpha, and leaves unmapped and transparent pixels alone', async () => {
    await fc.assert(
      fc.property(imageArb, fc.boolean(), (im, comparing) => {
        const p = extractPalette(im);
        const keys = [...p.keys()].filter((_, i) => i % 2 === 0);
        const mapping = new Map(keys.map((k) => [k, '#123456']));
        const out = applyMapping(im, mapping, comparing);
        expect([out.width, out.height, out.data.length]).toEqual([im.width, im.height, im.data.length]);
        for (let i = 0; i < im.data.length; i += 4) {
          const hex = rgbToHex(im.data[i] ?? 0, im.data[i + 1] ?? 0, im.data[i + 2] ?? 0);
          const mapped = !comparing && (im.data[i + 3] ?? 0) >= ALPHA_MIN && mapping.has(hex);
          expect(Array.from(out.data.subarray(i, i + 4))).toEqual(mapped ? [0x12, 0x34, 0x56, im.data[i + 3]] : Array.from(im.data.subarray(i, i + 4)));
        }
      }),
      { numRuns: 200 },
    );
  });
  it('selection: toggle is an involution; invert stays in the palette and partitions it', async () => {
    await fc.assert(
      fc.property(imageArb, fc.array(fc.nat(10)), (im, picks) => {
        const p = extractPalette(im);
        const keys = [...p.keys()];
        const s = new Set(picks.map((i) => keys[i % Math.max(1, keys.length)]).filter((k): k is string => k !== undefined));
        for (const k of keys) expect(sorted(toggle(toggle(s, k), k))).toEqual(sorted(s));
        const inv = invertSelection(s, p);
        for (const k of inv) expect(p.has(k) && !s.has(k)).toBe(true);
        expect(inv.size + s.size).toBe(p.size);
        expect(selectAll(s, p).size).toBe(p.size);
        if (keys[0] !== undefined) expect(pickWithTolerance(s, p, keys[0], 0)).toEqual(toggle(s, keys[0]));
        expect(pickWithTolerance(s, p, '#GGGGGG', 10)).toBeNull();
      }),
      { numRuns: 200 },
    );
  });
  it('mapping: one target per selected palette colour, all canonical hex, keys sorted by L*', async () => {
    await fc.assert(
      fc.property(imageArb, imageArb, fc.integer({ min: -40, max: 40 }), fc.boolean(), (a, b, light, inv) => {
        const p1 = extractPalette(a);
        const p2 = extractPalette(b);
        const s1 = new Set(p1.keys());
        const m = computeMapping(p1, s1, p2, new Set(), { ...DEFAULT_SETTINGS, lightnessOffset: light, invertGradient: inv }, new Map());
        expect(m.size).toBe(p2.size === 0 ? 0 : s1.size);
        for (const v of m.values()) expect(v).toMatch(/^#[0-9A-F]{6}$/);
        const ls = [...m.keys()].map((k) => p1.get(k)?.lab.L ?? 0);
        expect(ls).toEqual([...ls].sort((x, y) => x - y));
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------- hot loops and public-site hygiene

describe('hot loops and public-site hygiene', () => {
  it('extract, applyMapping and highlight run a 4096x4096 image in bounded time (no per-pixel allocation)', () => {
    // Allocation is checked by reading the loops (packed integer keys, Map/Set lookups, no string or
    // object per pixel); this bounds the time on the largest image the page accepts, one colour.
    const w = 4096;
    const big: RgbaImage = { width: w, height: w, data: new Uint8ClampedArray(w * w * 4).fill(200) };
    const t0 = performance.now();
    const p = extractPalette(big);
    const out = applyMapping(big, new Map([[[...p.keys()][0] ?? '', '#010203']]));
    highlightSelection(out, new Set(['#010203']));
    expect(px(out, 0)).toEqual([1, 2, 3, 200]);
    expect(performance.now() - t0).toBeLessThan(20000);
  }, 60000);
  it('no host name, repository URL, server path or source citation in the palette modules', () => {
    const sources = import.meta.glob(['./*.ts', '!./*.test.ts', '../testing/legacy-palette.ts'], { query: '?raw', import: 'default', eager: true });
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(11);
    for (const [file, text] of Object.entries(sources)) {
      expect({ file, hit: /https?:|github|plugins\/|\.java\b|\/srv\//i.exec(text)?.[0] ?? null }).toEqual({ file, hit: null });
    }
  });
});

// Screen-only spec tests (no computed value; the screen step owns them): start-up > the only requests
// that leave the origin...; import > drag and drop...; import > pasting an image...; import > the import
// buttons...; layout > 375 px wide...; layout > wide screen...; layout > tablet width 700...;
// layout > the back link goes to the index.
