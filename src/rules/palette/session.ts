// The palette page's state machine, immutable: every page action is a pure transition from one
// session to the next. Where the page calls its "update" (recompute the result image), the
// transition does too, so `result` is always what the page would hold, including its stale cases.
import type { RgbaImage } from '../textures/strip';
import { demoSanguineSword, demoScythe } from './demo';
import { addCustomColour, extractPalette, type Palette } from './extract';
import { TOASTS, exported, imageImported, info, success, tooManyColours, warn, type Toast } from './labels';
import { DEFAULT_SETTINGS, MAX_SEEDS, computeMapping, type MappingSettings, type Overrides } from './mapping';
import { exportFileName } from './names';
import { applyMapping } from './recolour';
import {
  EMPTY_SELECTION,
  autoSelectMainFamily,
  autoSelectMainRamp,
  chooseFamily,
  invertSelection,
  pickWithTolerance,
  selectAll,
  toggle,
  toggleFamily,
  type Selection,
} from './select';
import { currentScale, zoomIn, zoomOut } from './zoom';

export type Panel = 'image1' | 'image2' | 'result';

export interface PaletteSession {
  /** Image 1 as loaded (the reset target). */
  readonly original: RgbaImage | null;
  readonly image1: RgbaImage | null;
  readonly image2: RgbaImage | null;
  /** Result of the last update; what "apply" bakes and "download" saves. */
  readonly result: RgbaImage | null;
  /** Image 1 before each applied step, oldest first. */
  readonly history: readonly RgbaImage[];
  readonly palette1: Palette;
  readonly palette2: Palette;
  readonly selected1: Selection;
  readonly selected2: Selection;
  readonly overrides: Overrides;
  readonly mode2: 'auto' | 'manual';
  readonly settings: MappingSettings;
  readonly fileName1: string | null;
  /** The "hold to compare" button is down. */
  readonly comparing: boolean;
  readonly zoom: Readonly<Record<Panel, number | null>>;
}

/** A transition's new session and the toast the page shows, if any. */
export interface Step {
  readonly session: PaletteSession;
  readonly toast: Toast | null;
}

const NO_OVERRIDES: Overrides = new Map<string, string>();

/** The page before its first load (no image). */
export const EMPTY_SESSION: PaletteSession = {
  original: null,
  image1: null,
  image2: null,
  result: null,
  history: [],
  palette1: new Map(),
  palette2: new Map(),
  selected1: EMPTY_SELECTION,
  selected2: EMPTY_SELECTION,
  overrides: NO_OVERRIDES,
  mode2: 'auto',
  settings: DEFAULT_SETTINGS,
  fileName1: null,
  comparing: false,
  zoom: { image1: null, image2: null, result: null },
};

const copy = (img: RgbaImage): RgbaImage => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });

/** The mapping the page computes for this session. */
export function mappingOf(s: PaletteSession): Map<string, string> {
  return computeMapping(s.palette1, s.selected1, s.palette2, s.selected2, s.settings, s.overrides);
}

/** The page's update: recomputes `result` from image 1 (nothing happens without image 1). */
export function refresh(s: PaletteSession): PaletteSession {
  if (!s.image1) return s;
  return { ...s, result: applyMapping(s.image1, mappingOf(s), s.comparing) };
}

/** Selection change on image 1 or 2: overrides are cleared, then update. */
const reselect = (s: PaletteSession, change: Partial<PaletteSession>): PaletteSession =>
  refresh({ ...s, ...change, overrides: NO_OVERRIDES });

/** Startup and "reload demo" (sliders, mode select and zooms are kept, as on the page). */
export function loadDemo(s: PaletteSession): PaletteSession {
  const image1 = demoScythe();
  const image2 = demoSanguineSword();
  const palette1 = extractPalette(image1);
  const palette2 = extractPalette(image2);
  return reselect(s, {
    original: copy(image1),
    image1,
    image2,
    fileName1: null,
    history: [],
    palette1,
    palette2,
    mode2: 'auto',
    selected1: autoSelectMainFamily(palette1),
    selected2: autoSelectMainRamp(palette2),
  });
}

/** "Reload demo" button. */
export function reloadDemo(s: PaletteSession): Step {
  return { session: loadDemo(s), toast: info(TOASTS.demoReloaded) };
}

/**
 * A decoded image placed in slot 1 or 2. The caller has already applied `fileTypeRefusal` and
 * `sizeRefusal` (and `imageRefusal` for bytes that do not come from a browser decoder).
 *
 * Seed limit (not on the page): an image 2 with more than MAX_SEEDS unique colours is refused with a
 * warn toast (`tooManyColours`) and the session is returned unchanged. Image 2's palette is the ramp
 * of `clear2`, `autoMode2`, `chooseFamily2` and `addCustom2`, and every one of them recomputes the
 * mapping; refusing at the entry keeps every later transition bounded (`addCustom2` holds the
 * same limit). Image 1 has no such limit: its palette is never a ramp.
 */
export function importImage(s: PaletteSession, slot: 1 | 2, fileName: string, img: RgbaImage): Step {
  if (slot === 1) {
    const palette1 = extractPalette(img);
    const session = reselect(s, {
      fileName1: fileName || null,
      original: copy(img),
      image1: img,
      history: [],
      zoom: { ...s.zoom, image1: null, result: null },
      palette1,
      selected1: autoSelectMainFamily(palette1),
    });
    return { session, toast: success(imageImported(1, img.width, img.height, palette1.size)) };
  }
  const palette2 = extractPalette(img);
  if (palette2.size > MAX_SEEDS) return { session: s, toast: warn(tooManyColours(palette2.size)) };
  const session = reselect(s, {
    image2: img,
    zoom: { ...s.zoom, image2: null },
    palette2,
    mode2: 'auto',
    selected2: autoSelectMainRamp(palette2),
  });
  return { session, toast: success(imageImported(2, img.width, img.height, palette2.size)) };
}

// --- Image 1 selection ---

export const toggle1 = (s: PaletteSession, hex: string): PaletteSession => reselect(s, { selected1: toggle(s.selected1, hex) });
export const toggleFamily1 = (s: PaletteSession, familyId: string): PaletteSession =>
  reselect(s, { selected1: toggleFamily(s.selected1, s.palette1, familyId) });
export const selectAll1 = (s: PaletteSession): PaletteSession => reselect(s, { selected1: selectAll(s.selected1, s.palette1) });
export const invert1 = (s: PaletteSession): PaletteSession => reselect(s, { selected1: invertSelection(s.selected1, s.palette1) });
export const deselectAll1 = (s: PaletteSession): PaletteSession => reselect(s, { selected1: EMPTY_SELECTION });

/** Image 1 canvas click on a colour (null hex: transparent or outside, nothing happens). */
export function pick1(s: PaletteSession, hex: string | null, tolerance: number): PaletteSession {
  if (hex === null) return s;
  const next = pickWithTolerance(s.selected1, s.palette1, hex, tolerance);
  return next ? reselect(s, { selected1: next }) : s;
}

// --- Image 2 selection ---

/** Swatch or canvas click on image 2: manual mode, toggle (null hex: nothing happens). */
export function toggle2(s: PaletteSession, hex: string | null): PaletteSession {
  if (hex === null) return s;
  return reselect(s, { mode2: 'manual', selected2: toggle(s.selected2, hex) });
}
/** Family chip on image 2: the selection becomes the family; the mode is left as it is. */
export const chooseFamily2 = (s: PaletteSession, familyId: string): PaletteSession =>
  reselect(s, { selected2: chooseFamily(s.palette2, familyId) });
export const autoMode2 = (s: PaletteSession): PaletteSession => reselect(s, { mode2: 'auto', selected2: autoSelectMainRamp(s.palette2) });
/** "Manual" button: only the mode and a toast, no update. */
export const manualMode2 = (s: PaletteSession): Step => ({ session: { ...s, mode2: 'manual' }, toast: info(TOASTS.manualMode) });
export const clear2 = (s: PaletteSession): PaletteSession => reselect(s, { mode2: 'manual', selected2: EMPTY_SELECTION });
/**
 * Refusal text when "+ Colour" would push palette 2 past MAX_SEEDS (a new colour on a full
 * palette), else null. The screen shows it as a warn toast; `addCustom2` then changes nothing.
 */
export function customColourRefusal(s: PaletteSession, inputValue: string): string | null {
  const full = s.palette2.size >= MAX_SEEDS && !s.palette2.has(inputValue.toUpperCase());
  return full ? tooManyColours(s.palette2.size + 1) : null;
}

/**
 * "+ Colour": the colour input's value joins palette 2 (if new) and the selection, manual mode.
 * Returns the session unchanged when `customColourRefusal` refuses (seed limit, see `importImage`).
 */
export function addCustom2(s: PaletteSession, inputValue: string): PaletteSession {
  if (customColourRefusal(s, inputValue) !== null) return s;
  const { palette, hex } = addCustomColour(s.palette2, inputValue);
  const selected2 = new Set(s.selected2);
  selected2.add(hex);
  return reselect(s, { palette2: palette, mode2: 'manual', selected2 });
}

// --- Settings ---

export const setMappingMode = (s: PaletteSession, mode: string): PaletteSession =>
  reselect(s, { settings: { ...s.settings, mappingMode: mode } });
export const toggleInvertGradient = (s: PaletteSession): PaletteSession =>
  reselect(s, { settings: { ...s.settings, invertGradient: !s.settings.invertGradient } });
export type SliderKey = 'lightnessOffset' | 'saturationOffset' | 'contrastScale' | 'hueShiftDeg';
/** A slider moved: the value is what `sliderNumber` read from its text. */
export const setSlider = (s: PaletteSession, key: SliderKey, value: number): PaletteSession =>
  reselect(s, { settings: { ...s.settings, [key]: value } });
/** "Reset": the four sliders and the gradient direction; the mode select is kept. */
export const resetSliders = (s: PaletteSession): PaletteSession =>
  reselect(s, { settings: { ...DEFAULT_SETTINGS, mappingMode: s.settings.mappingMode } });
/** A mapping table colour input: the value upper-cased forces that source (other overrides kept). */
export function setOverride(s: PaletteSession, srcHex: string, inputValue: string): PaletteSession {
  const overrides = new Map(s.overrides);
  overrides.set(srcHex, inputValue.toUpperCase());
  return refresh({ ...s, overrides });
}

// --- Steps ---

/** The page's silent apply: the stored result becomes image 1 (no update; nothing without a result). */
export function applySilently(s: PaletteSession): PaletteSession {
  if (!s.result || !s.image1) return s;
  const image1 = copy(s.result);
  return {
    ...s,
    history: [...s.history, copy(s.image1)],
    image1,
    palette1: extractPalette(image1),
    selected1: EMPTY_SELECTION,
    overrides: NO_OVERRIDES,
  };
}

/** "Apply and continue": refused while nothing is selected on image 1. */
export function applyStep(s: PaletteSession): Step {
  if (s.selected1.size === 0) return { session: s, toast: warn(TOASTS.applyNeedsSelection) };
  return { session: refresh(applySilently(s)), toast: success(TOASTS.applied) };
}

export function undo(s: PaletteSession): Step {
  const prev = s.history[s.history.length - 1];
  if (!prev) return { session: s, toast: null };
  const session = refresh({
    ...s,
    image1: prev,
    history: s.history.slice(0, -1),
    palette1: extractPalette(prev),
    selected1: EMPTY_SELECTION,
    overrides: NO_OVERRIDES,
  });
  return { session, toast: info(TOASTS.undone) };
}

export function resetImage1(s: PaletteSession): Step {
  if (!s.original) return { session: s, toast: null };
  const image1 = copy(s.original);
  const palette1 = extractPalette(image1);
  const session = reselect(s, { image1, history: [], palette1, selected1: autoSelectMainFamily(palette1) });
  return { session, toast: info(TOASTS.reset) };
}

/** The compare button pressed or released. */
export const setComparing = (s: PaletteSession, comparing: boolean): PaletteSession => refresh({ ...s, comparing });

/** The demo's three passes (only the first two are baked into image 1; the third stays a preview). */
export function runThreePassDemo(s: PaletteSession): Step {
  let cur = applySilently(loadDemo(s));
  const greys = (min: number): Selection =>
    new Set([...cur.palette1.values()].filter((c) => c.family.id === 'neutral_grey' && c.lab.L >= min).map((c) => c.hex));
  const family2 = (id: string): Selection => new Set([...cur.palette2.values()].filter((c) => c.family.id === id).map((c) => c.hex));
  cur = applySilently(refresh({ ...cur, selected1: greys(45), selected2: family2('gold_amber') }));
  cur = refresh({ ...cur, selected1: greys(-Infinity), selected2: family2('red_sanguine') });
  return { session: cur, toast: success(TOASTS.threePasses) };
}

/** "Download": the file name and toast, or null without a result. The bytes are `result`. */
export function download(s: PaletteSession, nameChoice: string): { name: string; toast: Toast } | null {
  if (!s.result) return null;
  const name = exportFileName(s.fileName1, nameChoice, s.result.width, s.result.height);
  return { name, toast: success(exported(s.result.width, s.result.height, name)) };
}

// --- Zoom ---

/** "+" / "-" on a panel; `canvasWidth` and `clientWidth` are the canvas's native and CSS widths. */
export function zoomStep(s: PaletteSession, panel: Panel, dir: 'in' | 'out', canvasWidth: number, clientWidth: number): PaletteSession {
  const cur = currentScale(s.zoom[panel], canvasWidth, clientWidth);
  return refresh({ ...s, zoom: { ...s.zoom, [panel]: dir === 'in' ? zoomIn(cur) : zoomOut(cur) } });
}
/** "1x" (1) or "fit" (null). */
export const setZoom = (s: PaletteSession, panel: Panel, zoom: 1 | null): PaletteSession => refresh({ ...s, zoom: { ...s.zoom, [panel]: zoom } });
