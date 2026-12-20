/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- the oracle is untyped legacy JavaScript */
// Differential tests: the palette rules against the legacy palette page, run as is
// (testing/legacy-palette). Pure functions first, then random command sequences driving the page
// through its own handlers and the port through its session transitions, compared after each step.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { classifyColorFamilyForPalette, deltaE, hexToRgb, hslToRgb, labToRgb, rgbToHex, rgbToHsl, rgbToLab } from '../../core/colour';
import { fakeFile, FakeImageData, legacyPalette, ORACLE_BOX, type FakeFile, type PaletteOracle } from '../testing/legacy-palette';
import type { RgbaImage } from '../textures/strip';
import { demoSanguineSword, demoScythe } from './demo';
import { extractPalette, type Palette } from './extract';
import {
  chipText, dimensionsLabel, EMPTY_MAPPING, mappingSummary, sliderLabel, swatchTitle1, swatchTitle2, TOASTS, toleranceLabel, totalColours,
  variationInfo, warn, type Toast,
} from './labels';
import { fileTypeRefusal, sizeRefusal, sliderNumber } from './limits';
import { activeSeeds, computeMapping, DEFAULT_SETTINGS, gradientPreview, type MappingSettings } from './mapping';
import { downloadNameOption } from './names';
import { applyMapping, blinkTick, hexAtPointer, highlightSelection, shouldHighlight } from './recolour';
import { autoSelectMainFamily, autoSelectMainRamp, familyChips1, familyChips2 } from './select';
import {
  addCustom2, applyStep, autoMode2, chooseFamily2, clear2, deselectAll1, download, EMPTY_SESSION, importImage, invert1, loadDemo, manualMode2,
  mappingOf, pick1, refresh, reloadDemo, resetImage1, resetSliders, runThreePassDemo, selectAll1, setComparing, setMappingMode, setOverride,
  setSlider, setZoom, toggle1, toggle2, toggleFamily1, toggleInvertGradient, undo, zoomStep, type Panel, type PaletteSession, type SliderKey,
  type Step,
} from './session';
import { cssSize, displayScale } from './zoom';

const RUNS = { numRuns: 200 };

// One shared page for the pure functions (they do not read the state).
const page = legacyPalette();
const P = page.fns;

const bytes = (img: { data: Uint8ClampedArray } | null | undefined): number[] | null => (img ? Array.from(img.data) : null);
const fnv = (d: ArrayLike<number> | null): number | null => {
  if (!d) return null;
  let h = 2166136261;
  for (let i = 0; i < d.length; i++) {
    h ^= d[i] ?? 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
};

/** A palette as plain data, in order (oracle Map or port Map alike). */
const paletteRows = (p: ReadonlyMap<string, any>): unknown[] =>
  [...p.values()].map((c) => ({ hex: c.hex, r: c.r, g: c.g, b: c.b, hsl: c.hsl, lab: c.lab, count: c.count, family: c.family }));

// Small colour pool with ties in L*, the alpha threshold and the hue thresholds of the families.
const POOL: readonly [number, number, number][] = [
  [0, 0, 0], [10, 10, 10], [60, 0, 0], [150, 0, 0], [255, 0, 0], [255, 100, 100], [0, 0, 255], [64, 0, 128], [128, 0, 255], [208, 160, 255],
  [255, 192, 0], [255, 160, 0], [0, 255, 0], [128, 128, 128], [100, 100, 100], [200, 200, 200], [61, 0, 0], [62, 0, 0], [143, 112, 112],
  [21, 128, 61], [254, 0, 0], [0, 128, 255],
];
const ALPHAS = [0, 15, 16, 200, 255] as const;

const pixelArb = fc.tuple(fc.integer({ min: 0, max: POOL.length - 1 }), fc.constantFrom(...ALPHAS), fc.boolean(), fc.integer({ min: 0, max: 255 }));
const imageArb = (maxW: number, maxH: number): fc.Arbitrary<RgbaImage> =>
  fc.tuple(fc.integer({ min: 1, max: maxW }), fc.integer({ min: 1, max: maxH })).chain(([w, h]) =>
    fc.array(pixelArb, { minLength: w * h, maxLength: w * h }).map((px) => {
      const data = new Uint8ClampedArray(w * h * 4);
      px.forEach(([i, a, random, v], k) => {
        const c = POOL[i] ?? [0, 0, 0];
        data.set(random ? [v, (v * 7) & 255, (v * 13) & 255, a] : [...c, a], k * 4);
      });
      return { width: w, height: h, data };
    }),
  );
const hexArb = fc.oneof(
  fc.constantFrom(...POOL.map(([r, g, b]) => rgbToHex(r, g, b))),
  fc.tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })).map(([r, g, b]) => rgbToHex(r, g, b)),
);
const settingsArb: fc.Arbitrary<MappingSettings> = fc.record({
  mappingMode: fc.constantFrom('preserve_contrast', 'source_range', 'uniform', 'other'),
  invertGradient: fc.boolean(),
  lightnessOffset: fc.integer({ min: -40, max: 40 }),
  saturationOffset: fc.integer({ min: -50, max: 50 }),
  contrastScale: fc.integer({ min: 40, max: 180 }),
  hueShiftDeg: fc.integer({ min: 0, max: 30 }),
});

const toOracleImage = (img: RgbaImage): FakeImageData => new FakeImageData(new Uint8ClampedArray(img.data), img.width, img.height);

describe('colour functions (the page keeps its own copies: same results as core)', () => {
  const byte = fc.integer({ min: 0, max: 255 });
  it('rgbToHex, hexToRgb, rgbToHsl, rgbToLab, family on bytes', async () => {
    await fc.assert(
      fc.property(byte, byte, byte, (r, g, b) => {
        const hex = rgbToHex(r, g, b);
        expect(P.rgbToHex(r, g, b)).toBe(hex);
        expect(P.hexToRgb(hex)).toEqual(hexToRgb(hex));
        expect(P.rgbToHsl(r, g, b)).toEqual(rgbToHsl(r, g, b));
        expect(P.rgbToLab(r, g, b)).toEqual(rgbToLab(r, g, b));
        expect(P.classifyColorFamily(hex)).toEqual(classifyColorFamilyForPalette(hex));
      }),
      RUNS,
    );
  });
  it('hslToRgb, labToRgb and deltaE on any finite input', async () => {
    const real = fc.double({ min: -500, max: 500, noNaN: true });
    await fc.assert(
      fc.property(real, real, real, real, real, real, (a, b, c, d, e, f) => {
        expect(P.hslToRgb(a, b, c)).toEqual(hslToRgb(a, b, c));
        expect(P.labToRgb(a, b, c)).toEqual(labToRgb(a, b, c));
        expect(P.deltaE({ L: a, a: b, b: c }, { L: d, a: e, b: f })).toBe(deltaE({ L: a, a: b, b: c }, { L: d, a: e, b: f }));
      }),
      RUNS,
    );
  });
});

describe('extraction and auto selection', () => {
  it('extractPalette equals the page on random images (order, ties, counts, alpha threshold)', async () => {
    await fc.assert(
      fc.property(imageArb(8, 6), (img) => {
        const mine = extractPalette(img);
        const theirs = P.extractPaletteFromImageData(toOracleImage(img));
        expect(paletteRows(mine)).toEqual(paletteRows(theirs));
        page.state.palette1 = theirs;
        page.state.palette2 = theirs;
        P.autoSelectMainFamilyOnImg1();
        P.autoSelectMainRampOnImg2();
        expect([...autoSelectMainFamily(mine)]).toEqual([...page.state.selectedHex1]);
        expect([...autoSelectMainRamp(mine)]).toEqual([...page.state.selectedHex2]);
      }),
      RUNS,
    );
  });
  it('the demo sprites are byte-identical', () => {
    expect(bytes(demoScythe())).toEqual(bytes(P.createDemoScytheImageData()));
    expect(bytes(demoSanguineSword())).toEqual(bytes(P.createDemoSanguineSwordImageData()));
  });
});

/** Puts a mapping case into the page's state and runs its update; returns the port's view of it. */
function mappingCase(img1: RgbaImage, img2: RgbaImage, sel1: string[], sel2: string[], settings: MappingSettings, overrides: [string, string][], comparing: boolean) {
  const o = legacyPalette();
  const p1 = extractPalette(img1);
  const p2 = extractPalette(img2);
  Object.assign(o.state, {
    img1Data: toOracleImage(img1),
    img2Data: toOracleImage(img2),
    palette1: P.extractPaletteFromImageData(toOracleImage(img1)),
    palette2: P.extractPaletteFromImageData(toOracleImage(img2)),
    selectedHex1: new Set(sel1),
    selectedHex2: new Set(sel2),
    manualOverrides: new Map(overrides),
    isComparingBefore: comparing,
    ...settings,
  });
  o.fns.updateResultAndUI();
  return { o, p1, p2 };
}

describe('mapping engine', () => {
  const selArb = (img: RgbaImage, extra: fc.Arbitrary<string>): fc.Arbitrary<string[]> =>
    fc.array(fc.oneof(fc.constantFrom(...[...extractPalette(img).keys(), '#000000']), extra), { maxLength: 8 }).map((a) => [...new Set(a)]);
  const caseArb = fc.tuple(imageArb(6, 4), imageArb(6, 4)).chain(([img1, img2]) =>
    fc.record({
      img1: fc.constant(img1),
      img2: fc.constant(img2),
      sel1: selArb(img1, hexArb),
      // Foreign keys on image 2 (not in its palette) are parsed from the hex by both.
      sel2: selArb(img2, hexArb),
      settings: settingsArb,
      overrides: fc.array(fc.tuple(fc.constantFrom(...[...extractPalette(img1).keys(), '#ABCDEF']), fc.oneof(hexArb, fc.constant('#zz0000'))), { maxLength: 2 }),
      comparing: fc.boolean(),
    }),
  );

  it('computeMapping, seeds, gradient bar, result bytes and counters equal the page', async () => {
    await fc.assert(
      fc.property(caseArb, ({ img1, img2, sel1, sel2, settings, overrides, comparing }) => {
        const { o, p1, p2 } = mappingCase(img1, img2, sel1, sel2, settings, overrides, comparing);
        const mapping = computeMapping(p1, new Set(sel1), p2, new Set(sel2), settings, new Map(overrides));
        expect([...mapping]).toEqual([...o.fns.computeColorMapping()]);
        expect(activeSeeds(p2, new Set(sel2), settings.invertGradient).map((s) => s.hex)).toEqual(o.fns.getActiveTargetSeeds().map((s: { hex: string }) => s.hex));
        expect(gradientPreview(activeSeeds(p2, new Set(sel2), settings.invertGradient))).toBe(o.el('gradientPreviewBar').style['background']);
        const result = applyMapping(img1, mapping, comparing);
        expect(bytes(result)).toEqual(bytes(o.state.resultData));
        expect(mapping.size === 0 ? [] : [...mapping].map(([src, dst]) => ({ src, dst }))).toEqual(o.mappingRows());
        if (mapping.size === 0) expect(o.el('mappingListContainer').textContent).toBe(EMPTY_MAPPING);
        expect(o.el('lblMappingSummary').textContent).toBe(mappingSummary(sel1.length, mapping.size));
        expect(o.el('lblVariationInfo').textContent).toBe(variationInfo(sel1.length, sel2.length));
      }),
      { numRuns: 150 },
    );
  });

  it('highlight and display size equal renderDisplayCanvas', async () => {
    await fc.assert(
      fc.property(imageArb(8, 6), fc.array(hexArb, { maxLength: 5 }), fc.boolean(), fc.boolean(), fc.option(fc.constantFrom(0.5, 1, 1.5, 2, 4, 32, 0)), (img, sel, checked, phase, zoom) => {
        const o = legacyPalette();
        o.el('chkBlinkSelection').checked = checked;
        o.state.blinkPhase = phase;
        o.fns.renderDisplayCanvas('canvasImg1', 'scrollWrap1', toOracleImage(img), zoom, new Set(sel));
        const shown = shouldHighlight(checked, phase, new Set(sel).size) ? highlightSelection(img, new Set(sel)) : img;
        expect(bytes(shown)).toEqual(bytes(o.el('canvasImg1').shown));
        const css = cssSize(img.width, img.height, displayScale(img.width, img.height, zoom, ORACLE_BOX, ORACLE_BOX));
        expect([o.el('canvasImg1').style['width'], o.el('canvasImg1').style['height']]).toEqual([`${String(css.width)}px`, `${String(css.height)}px`]);
      }),
      RUNS,
    );
  });

  it('zoom steps from the fitted scale equal the page, also when the fit is below 0.5', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 1500 }), fc.integer({ min: 1, max: 3 }), fc.array(fc.boolean(), { minLength: 1, maxLength: 4 }), (w, h, steps) => {
        const o = legacyPalette();
        const img: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
        o.importFile(1, fakeFile('wide.png', w, h, new Uint8ClampedArray(img.data)));
        let s = importImage(loadDemo(EMPTY_SESSION), 1, 'wide.png', img).session;
        for (const zoomIn of steps) {
          o.click(zoomIn ? 'zoomIn1' : 'zoomOut1');
          s = zoomStep(s, 'image1', zoomIn ? 'in' : 'out', w, displayWidth(img, s.zoom.image1));
          expect(s.zoom.image1).toBe(o.state.zoom1);
        }
      }),
      { numRuns: 60 },
    );
  });

  it('the blink timer flips the phase like blinkTick', async () => {
    await fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.boolean(), (checked, phase, empty) => {
        const o = legacyPalette();
        if (empty) o.click('btnDeselectAll1');
        o.el('chkBlinkSelection').checked = checked;
        o.state.blinkPhase = phase;
        o.tick();
        expect(o.state.blinkPhase).toBe(blinkTick(checked, phase, o.state.selectedHex1.size));
      }),
      { numRuns: 20 },
    );
  });
});

// ---------------------------------------------------------------- command sequences

type Cmd =
  | { k: 'import'; slot: 1 | 2; name: string; mime: string; img: RgbaImage | null; natural: { width: number; height: number } | null }
  | { k: 'swatch'; slot: 1 | 2; i: number }
  | { k: 'chip'; slot: 1 | 2; i: number }
  | { k: 'canvas'; slot: 1 | 2; x: number; y: number; tol: string }
  | { k: 'button'; id: string }
  | { k: 'custom'; value: string }
  | { k: 'mode'; value: string }
  | { k: 'slider'; id: keyof typeof SLIDER_IDS; text: string }
  | { k: 'override'; i: number; value: string }
  | { k: 'compare'; down: boolean }
  | { k: 'zoom'; panel: Panel; action: 'In' | 'Out' | '1x' | 'Fit' }
  | { k: 'nameChoice'; value: 'original' | 'dims' };

const SLIDER_IDS = {
  rngLightness: ['lightnessOffset', 'valLightness', ''],
  rngSaturation: ['saturationOffset', 'valSaturation', ''],
  rngContrast: ['contrastScale', 'valContrast', '%'],
  rngHueShift: ['hueShiftDeg', 'valHueShift', '°'],
} as const satisfies Record<string, readonly [SliderKey, string, '' | '%' | '°']>;
const PANEL_SUFFIX: Record<Panel, string> = { image1: '1', image2: '2', result: 'Res' };
const PANEL_CANVAS: Record<Panel, string> = { image1: 'canvasImg1', image2: 'canvasImg2', result: 'canvasResult' };
const BUTTONS = [
  'btnSelectAll1', 'btnInvert1', 'btnDeselectAll1', 'btnModeAuto2', 'btnModeManual2', 'btnClearImg2', 'btnInvertGradient', 'btnResetSliders',
  'btnApplyStep', 'btnUndo', 'btnResetImg1', 'btnLoadDemo', 'btnAutoThreePasses', 'btnDownloadPng',
] as const;

const cmdArb: fc.Arbitrary<Cmd> = fc.oneof(
  { weight: 2, arbitrary: fc.record({
    k: fc.constant('import' as const),
    slot: fc.constantFrom(1 as const, 2 as const),
    name: fc.constantFrom('blade.PNG', 'a.b.jpg', 'noext', '', 'x.png'),
    mime: fc.constantFrom('image/png', 'image/png', 'image/png', 'text/plain'),
    img: fc.option(imageArb(6, 4), { freq: 6 }),
    natural: fc.option(fc.constantFrom({ width: 4097, height: 4096 }, { width: 0, height: 3 }, { width: 4096, height: 4096 }), { freq: 6 }),
  }) },
  { weight: 3, arbitrary: fc.record({ k: fc.constant('swatch' as const), slot: fc.constantFrom(1 as const, 2 as const), i: fc.nat(40) }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant('chip' as const), slot: fc.constantFrom(1 as const, 2 as const), i: fc.nat(8) }) },
  { weight: 3, arbitrary: fc.record({
    k: fc.constant('canvas' as const), slot: fc.constantFrom(1 as const, 2 as const), x: fc.nat(40), y: fc.nat(40),
    tol: fc.constantFrom('0', '10', '20', '45', '', 'x'),
  }) },
  { weight: 4, arbitrary: fc.record({ k: fc.constant('button' as const), id: fc.constantFrom(...BUTTONS) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('custom' as const), value: fc.oneof(hexArb.map((h) => h.toLowerCase()), fc.constant('oops')) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('mode' as const), value: fc.constantFrom('preserve_contrast', 'source_range', 'uniform', 'other') }) },
  { weight: 2, arbitrary: fc.record({
    k: fc.constant('slider' as const),
    id: fc.constantFrom(...(Object.keys(SLIDER_IDS) as (keyof typeof SLIDER_IDS)[])),
    text: fc.oneof(fc.integer({ min: -60, max: 200 }).map(String), fc.constantFrom('', 'abc', '12.7')),
  }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant('override' as const), i: fc.nat(20), value: hexArb.map((h) => h.toLowerCase()) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('compare' as const), down: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({
    k: fc.constant('zoom' as const), panel: fc.constantFrom<Panel>('image1', 'image2', 'result'), action: fc.constantFrom('In' as const, 'Out' as const, '1x' as const, 'Fit' as const),
  }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('nameChoice' as const), value: fc.constantFrom('original' as const, 'dims' as const) }) },
);

/** What the port's screen would hold beside the session (form fields the page keeps in the DOM). */
interface Model {
  s: PaletteSession;
  nameChoice: string;
  sliderText: Record<string, string>;
  tolText: string;
  downloads: { name: string; data: number[] }[];
}

const panelImage = (s: PaletteSession, panel: Panel): RgbaImage | null => (panel === 'image1' ? s.image1 : panel === 'image2' ? s.image2 : s.result);
const displayWidth = (img: RgbaImage, zoom: number | null): number =>
  cssSize(img.width, img.height, displayScale(img.width, img.height, zoom, ORACLE_BOX, ORACLE_BOX)).width;

/** Runs one command on both sides; returns the toasts the port shows. */
function run(o: PaletteOracle, m: Model, cmd: Cmd): Toast[] {
  const s = m.s;
  const set = (next: PaletteSession): Toast[] => { m.s = next; return []; };
  const step = (st: Step): Toast[] => { m.s = st.session; return st.toast ? [st.toast] : []; };
  switch (cmd.k) {
    case 'import': {
      const file: FakeFile = cmd.img
        ? { ...fakeFile(cmd.name, cmd.img.width, cmd.img.height, new Uint8ClampedArray(cmd.img.data), cmd.mime), ...(cmd.natural ? { natural: cmd.natural } : {}) }
        : { type: cmd.mime, name: cmd.name, image: null };
      o.importFile(cmd.slot, file);
      const typeRefusal = fileTypeRefusal(cmd.mime);
      if (typeRefusal) return [warn(typeRefusal)];
      if (!cmd.img) return [warn(TOASTS.decodeError)];
      const w = cmd.natural?.width ?? cmd.img.width;
      const h = cmd.natural?.height ?? cmd.img.height;
      const tooBig = sizeRefusal(w, h);
      if (tooBig) return [warn(tooBig)];
      if (cmd.natural) return []; // declared size accepted but bytes of another size: not a browser case, skipped below
      const st = importImage(s, cmd.slot, cmd.name, { width: w, height: h, data: new Uint8ClampedArray(cmd.img.data) });
      if (cmd.slot === 1) m.nameChoice = downloadNameOption(st.session.fileName1).value;
      return step(st);
    }
    case 'swatch': {
      const keys = [...(cmd.slot === 1 ? s.palette1 : s.palette2).keys()];
      if (keys.length === 0) return [];
      const i = cmd.i % keys.length;
      o.el(`paletteContainer${String(cmd.slot)}`).children[i]?.dispatch('click');
      return set(cmd.slot === 1 ? toggle1(s, keys[i] ?? '') : toggle2(s, keys[i] ?? ''));
    }
    case 'chip': {
      const chips = cmd.slot === 1 ? familyChips1(s.palette1, s.selected1) : familyChips2(s.palette2, s.selected2);
      if (chips.length === 0) return [];
      const i = cmd.i % chips.length;
      const id = chips[i]?.family.id ?? '';
      o.el(`familyChipsImg${String(cmd.slot)}`).children[i]?.dispatch('click');
      return set(cmd.slot === 1 ? toggleFamily1(s, id) : chooseFamily2(s, id));
    }
    case 'canvas': {
      const img = cmd.slot === 1 ? s.image1 : s.image2;
      if (!img) return [];
      const x = cmd.x % img.width;
      const y = cmd.y % img.height;
      o.set('rngTolerance1', cmd.tol);
      m.tolText = cmd.tol;
      expect(o.el('lblTolerance1').textContent).toBe(toleranceLabel(sliderNumber(cmd.tol)));
      o.canvasClick(cmd.slot, x, y);
      const css = cssSize(img.width, img.height, displayScale(img.width, img.height, cmd.slot === 1 ? s.zoom.image1 : s.zoom.image2, ORACLE_BOX, ORACLE_BOX));
      const rect = { left: 0, top: 0, width: css.width, height: css.height };
      const hex = hexAtPointer(img, rect, ((x + 0.5) * rect.width) / img.width, ((y + 0.5) * rect.height) / img.height);
      return set(cmd.slot === 1 ? pick1(s, hex, sliderNumber(cmd.tol)) : toggle2(s, hex));
    }
    case 'button': {
      o.click(cmd.id);
      switch (cmd.id) {
        case 'btnSelectAll1': return set(selectAll1(s));
        case 'btnInvert1': return set(invert1(s));
        case 'btnDeselectAll1': return set(deselectAll1(s));
        case 'btnModeAuto2': return set(autoMode2(s));
        case 'btnModeManual2': return step(manualMode2(s));
        case 'btnClearImg2': return set(clear2(s));
        case 'btnInvertGradient': return set(toggleInvertGradient(s));
        case 'btnResetSliders':
          m.sliderText = {};
          return set(resetSliders(s));
        case 'btnApplyStep': return step(applyStep(s));
        case 'btnUndo': return step(undo(s));
        case 'btnResetImg1': return step(resetImage1(s));
        case 'btnLoadDemo':
          m.nameChoice = 'dims';
          return step(reloadDemo(s));
        case 'btnAutoThreePasses':
          m.nameChoice = 'dims';
          return step(runThreePassDemo(s));
        case 'btnDownloadPng': {
          const d = download(s, m.nameChoice);
          if (!d || !s.result) return [];
          m.downloads.push({ name: d.name, data: Array.from(s.result.data) });
          return [d.toast];
        }
        default: throw new Error(cmd.id);
      }
    }
    case 'custom':
      o.set('inputCustomColor2', cmd.value, 'change');
      return set(addCustom2(s, cmd.value));
    case 'mode':
      o.set('selMappingMode', cmd.value, 'change');
      return set(setMappingMode(s, cmd.value));
    case 'slider': {
      const [key, label, suffix] = SLIDER_IDS[cmd.id];
      o.set(cmd.id, cmd.text);
      m.sliderText[cmd.id] = cmd.text;
      expect(o.el(label).textContent).toBe(sliderLabel(sliderNumber(cmd.text), suffix));
      return set(setSlider(s, key, sliderNumber(cmd.text)));
    }
    case 'override': {
      const rows = [...mappingOf(s).keys()];
      if (rows.length === 0) return [];
      const i = cmd.i % rows.length;
      o.override(i, cmd.value);
      return set(setOverride(s, rows[i] ?? '', cmd.value));
    }
    case 'compare':
      o.el('btnHoldCompare').dispatch(cmd.down ? 'mousedown' : 'mouseup');
      return set(setComparing(s, cmd.down));
    case 'zoom': {
      o.click(`zoom${cmd.action}${PANEL_SUFFIX[cmd.panel]}`);
      if (cmd.action === '1x' || cmd.action === 'Fit') return set(setZoom(s, cmd.panel, cmd.action === '1x' ? 1 : null));
      const img = panelImage(s, cmd.panel);
      const width = img?.width ?? 0;
      const client = img ? displayWidth(img, s.zoom[cmd.panel]) : 0;
      return set(zoomStep(s, cmd.panel, cmd.action === 'In' ? 'in' : 'out', width, client));
    }
    case 'nameChoice':
      o.el('selDownloadName').value = cmd.value;
      m.nameChoice = cmd.value;
      return [];
  }
}

/** Everything the page shows or keeps, read from the oracle, against the same read from the port. */
function compare(o: PaletteOracle, m: Model): void {
  const s = m.s;
  const st = o.state;
  const mapping = mappingOf(s);
  expect(paletteRows(s.palette1)).toEqual(paletteRows(st.palette1));
  expect(paletteRows(s.palette2)).toEqual(paletteRows(st.palette2));
  expect({
    selected1: [...s.selected1], selected2: [...s.selected2], overrides: [...s.overrides], mode2: s.mode2, history: s.history.length,
    image1: fnv(s.image1?.data ?? null), original: fnv(s.original?.data ?? null), image2: fnv(s.image2?.data ?? null), result: fnv(s.result?.data ?? null),
    history1: s.history.map((h) => fnv(h.data)), fileName1: s.fileName1, comparing: s.comparing, zoom: s.zoom,
    settings: s.settings, mapping: [...mapping],
  }).toEqual({
    selected1: [...st.selectedHex1], selected2: [...st.selectedHex2], overrides: [...st.manualOverrides], mode2: st.mode2, history: st.historyStack.length,
    image1: fnv(st.img1Data?.data ?? null), original: fnv(st.originalImg1Data?.data ?? null), image2: fnv(st.img2Data?.data ?? null), result: fnv(st.resultData?.data ?? null),
    history1: st.historyStack.map((h: any) => fnv(h.data)), fileName1: st.img1FileName, comparing: st.isComparingBefore,
    zoom: { image1: st.zoom1, image2: st.zoom2, result: st.zoomRes },
    settings: {
      mappingMode: st.mappingMode, invertGradient: st.invertGradient, lightnessOffset: st.lightnessOffset, saturationOffset: st.saturationOffset,
      contrastScale: st.contrastScale, hueShiftDeg: st.hueShiftDeg,
    },
    mapping: [...o.fns.computeColorMapping()],
  });
  const p1: Palette = s.palette1;
  // Screen texts.
  expect(o.swatchTitles(1)).toEqual([...p1.values()].map(swatchTitle1));
  expect(o.swatchTitles(2)).toEqual([...s.palette2.keys()].map(swatchTitle2));
  expect(o.chipTexts(1)).toEqual(familyChips1(p1, s.selected1).map((c) => chipText(c.family.name, c.hexes.length)));
  expect(o.chipTexts(2)).toEqual(familyChips2(s.palette2, s.selected2).map((c) => chipText(c.family.name, c.hexes.length)));
  expect(o.el('familyChipsImg1').children.map((c) => c.className.includes('bg-purple-600/35'))).toEqual(familyChips1(p1, s.selected1).map((c) => c.active));
  expect(o.el('familyChipsImg2').children.map((c) => c.className.includes('bg-fuchsia-600/35'))).toEqual(familyChips2(s.palette2, s.selected2).map((c) => c.active));
  expect(o.el('totalColorsImg1').textContent).toBe(totalColours(p1.size));
  expect(o.el('btnUndo').disabled).toBe(s.history.length === 0);
  expect(o.el('btnModeManual2').className.includes('bg-fuchsia-600')).toBe(s.mode2 === 'manual');
  const option = downloadNameOption(s.fileName1);
  const optionEl = o.el('query:#selDownloadName option[value="original"]');
  expect([optionEl.textContent, optionEl.disabled]).toEqual([option.text, option.disabled]);
  expect(o.el('selDownloadName').value).toBe(m.nameChoice);
  if (!s.image1 || !s.result) return;
  expect(o.el('lblMappingSummary').textContent).toBe(mappingSummary(s.selected1.size, mapping.size));
  expect(o.el('lblVariationInfo').textContent).toBe(variationInfo(s.selected1.size, s.selected2.size));
  expect(o.el('badgeCount1').textContent).toBe(String(s.selected1.size));
  expect(o.el('infoDim1').textContent).toBe(dimensionsLabel(s.image1.width, s.image1.height));
  expect(o.mappingRows()).toEqual([...mapping].map(([src, dst]) => ({ src, dst })));
  expect(o.el('gradientPreviewBar').style['background']).toBe(gradientPreview(activeSeeds(s.palette2, s.selected2, s.settings.invertGradient)));
  for (const panel of ['image1', 'image2', 'result'] as const) {
    const img = panelImage(s, panel);
    if (!img) continue;
    const c = o.el(PANEL_CANVAS[panel]);
    expect(fnv(c.shown?.data ?? null)).toBe(fnv(img.data));
    const css = cssSize(img.width, img.height, displayScale(img.width, img.height, s.zoom[panel], ORACLE_BOX, ORACLE_BOX));
    expect([c.width, c.height, c.style['width'], c.style['height']]).toEqual([img.width, img.height, `${String(css.width)}px`, `${String(css.height)}px`]);
  }
}

describe('command sequences: the session transitions against the page handlers', () => {
  it('same state, screen texts, toasts and downloads after every command', async () => {
    await fc.assert(
      fc.property(fc.array(cmdArb, { minLength: 1, maxLength: 14 }), (cmds) => {
        const o = legacyPalette();
        const m: Model = { s: loadDemo(EMPTY_SESSION), nameChoice: 'dims', sliderText: {}, tolText: '0', downloads: [] };
        compare(o, m);
        for (const cmd of cmds) {
          // A declared size that differs from the bytes is not something a decoder produces.
          if (cmd.k === 'import' && cmd.natural && cmd.img && !sizeRefusal(cmd.natural.width, cmd.natural.height) && fileTypeRefusal(cmd.mime) === null) continue;
          const before = o.toasts.length;
          const toasts = run(o, m, cmd);
          expect(o.toasts.slice(before)).toEqual(toasts.map((t) => ({ text: t.text, kind: t.kind })));
          expect(o.downloads.map((d) => ({ name: d.name, data: Array.from(d.data) }))).toEqual(m.downloads);
          compare(o, m);
        }
      }),
      { numRuns: 120 },
    );
  });

  it('the spec scenario runs identically (fixtures A and B, red selection, apply, undo, reset, export)', () => {
    const o = legacyPalette();
    const m: Model = { s: loadDemo(EMPTY_SESSION), nameChoice: 'dims', sliderText: {}, tolText: '0', downloads: [] };
    const A = Uint8ClampedArray.from([60, 0, 0, 255, 150, 0, 0, 255, 255, 100, 100, 255, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 15, 255, 0, 0, 16, 0, 0, 255, 255]);
    const B = Uint8ClampedArray.from([64, 0, 128, 255, 128, 0, 255, 255, 208, 160, 255, 255]);
    const script: Cmd[] = [
      { k: 'import', slot: 1, name: 'blade.jpeg', mime: 'image/png', img: { width: 5, height: 2, data: A }, natural: null },
      { k: 'import', slot: 2, name: 'ramp.png', mime: 'image/png', img: { width: 3, height: 1, data: B }, natural: null },
      { k: 'chip', slot: 1, i: 0 },
      { k: 'override', i: 1, value: '#00ff00' },
      { k: 'button', id: 'btnDownloadPng' },
      { k: 'button', id: 'btnApplyStep' },
      { k: 'button', id: 'btnSelectAll1' },
      { k: 'button', id: 'btnApplyStep' },
      { k: 'button', id: 'btnUndo' },
      { k: 'button', id: 'btnResetImg1' },
      { k: 'canvas', slot: 1, x: 3, y: 1, tol: '43' },
      { k: 'zoom', panel: 'image1', action: 'In' },
      { k: 'zoom', panel: 'result', action: 'Out' },
      { k: 'button', id: 'btnAutoThreePasses' },
    ];
    for (const cmd of script) {
      const before = o.toasts.length;
      const toasts = run(o, m, cmd);
      expect(o.toasts.slice(before)).toEqual(toasts.map((t) => ({ text: t.text, kind: t.kind })));
      compare(o, m);
    }
    expect(o.downloads.map((d) => d.name)).toEqual(['blade.png']);
  });

  it('refresh is what the page does on a window resize (no change)', () => {
    const o = legacyPalette();
    const s = loadDemo(EMPTY_SESSION);
    const before = fnv(o.state.resultData.data);
    o.fns.updateResultAndUI();
    expect(fnv(o.state.resultData.data)).toBe(before);
    expect(fnv(refresh(s).result?.data ?? null)).toBe(before);
    expect(DEFAULT_SETTINGS.mappingMode).toBe(o.state.mappingMode);
  });
});
