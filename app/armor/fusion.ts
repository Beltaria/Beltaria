// The recolour tool's state and its pure transitions (no browser, no async): an armour image, an ingot
// whose exact palette recolours it, the transfer options, the slider adjustments and the download name.
// The result is recomputed in each transition, the same steps as the old page's processImages and
// applyFilters, through the ported rules.
import { applyAdjustments, NO_ADJUSTMENTS, type Adjustments } from '../../src/rules/fusion/adjust';
import {
  bcNameOf,
  DEFAULT_RECOLOR_NAME,
  downloadName,
  RECOLOR_CHOICE,
  type DownloadChoice,
} from '../../src/rules/fusion/names';
import { activeColors, extractPalette, toggleSwatch, type PaletteColor, type Pixels } from '../../src/rules/fusion/palette';
import { transferPalette, type TransferMode } from '../../src/rules/fusion/transfer';
import { safeRecolorName } from './boundary';
import { ingotTransparent, type Badge } from './wording';

/** An image of the tool: its file name, its pixels, and whether it came from the opened pack folder. */
export interface FusionImage {
  readonly name: string;
  readonly image: Pixels;
  readonly fromPack: boolean;
}

export interface FusionState {
  readonly armor: FusionImage | null;
  readonly ingot: FusionImage | null;
  readonly palette: readonly PaletteColor[];
  readonly enabled: readonly boolean[];
  readonly mode: TransferMode;
  readonly normalize: boolean;
  readonly invert: boolean;
  readonly adjust: Adjustments;
  /** "<armour>_recolor.png", made safe; the default before any armour. */
  readonly recolorName: string;
  readonly choice: DownloadChoice;
  readonly badge: Badge;
  /** The last refusal (an unreadable image, a transparent ingot), shown until the next accepted image. */
  readonly notice: string | null;
  /** The recoloured armour before the sliders, and after them (what is downloaded). */
  readonly base: Pixels | null;
  readonly result: Pixels | null;
}

export const EMPTY_FUSION: FusionState = Object.freeze({
  armor: null,
  ingot: null,
  palette: [],
  enabled: [],
  mode: 'palette',
  normalize: true,
  invert: false,
  adjust: NO_ADJUSTMENTS,
  recolorName: DEFAULT_RECOLOR_NAME,
  choice: RECOLOR_CHOICE,
  badge: 'idle',
  notice: null,
  base: null,
  result: null,
});

/** Recomputes the result. Without an armour, an ingot or an active colour, the previous result stays. */
function computed(s: FusionState): FusionState {
  if (!s.armor || s.palette.length === 0) return s;
  const active = activeColors(s.palette, s.enabled);
  if (active.length === 0) return s;
  const base = transferPalette(s.armor.image, active, { mode: s.mode, normalize: s.normalize, invert: s.invert });
  return { ...s, base, result: applyAdjustments(base, s.adjust), badge: 'ready' };
}

/** A decoded armour: the download name follows it (a BeltariaContent name selects itself in the menu). */
export function withArmor(s: FusionState, armor: FusionImage): FusionState {
  const bc = bcNameOf(armor.name);
  return computed({ ...s, armor, recolorName: safeRecolorName(armor.name), choice: bc ?? s.choice, notice: null });
}

/** A decoded ingot. A fully transparent one is refused: the previous ingot and palette stay. */
export function withIngot(s: FusionState, ingot: FusionImage): FusionState {
  const palette = extractPalette(ingot.image);
  if (palette.length === 0) return { ...s, notice: ingotTransparent(ingot.name), badge: s.result ? 'ready' : 'idle' };
  return computed({ ...s, ingot, palette, enabled: palette.map(() => true), notice: null });
}

export const withMode = (s: FusionState, mode: TransferMode): FusionState => computed({ ...s, mode });
export const withNormalize = (s: FusionState, normalize: boolean): FusionState => computed({ ...s, normalize });
export const withInvert = (s: FusionState, invert: boolean): FusionState => computed({ ...s, invert });

export function withSwatchToggled(s: FusionState, index: number): FusionState {
  const enabled = toggleSwatch(s.enabled, index);
  return enabled === s.enabled ? s : computed({ ...s, enabled });
}

export const withAllEnabled = (s: FusionState): FusionState => computed({ ...s, enabled: s.palette.map(() => true) });

export function withAdjustment(s: FusionState, key: keyof Adjustments, value: number): FusionState {
  const adjust = { ...s.adjust, [key]: value };
  return { ...s, adjust, result: s.base ? applyAdjustments(s.base, adjust) : s.result };
}

export const withChoice = (s: FusionState, choice: DownloadChoice): FusionState => ({ ...s, choice });

/** "Réinitialiser": sliders, mode, options, swatches, and also the name menu (the old page kept it). */
export const reset = (s: FusionState): FusionState =>
  computed({ ...s, adjust: NO_ADJUSTMENTS, mode: 'palette', normalize: true, invert: false, enabled: s.palette.map(() => true), choice: RECOLOR_CHOICE });

export const currentDownloadName = (s: FusionState): string => downloadName(s.choice, s.recolorName);

/** What came from the opened pack folder goes (on a close, or a new read of the folder). */
export function withoutPack(s: FusionState): FusionState {
  if (!s.armor?.fromPack && !s.ingot?.fromPack) return s;
  const armor = s.armor?.fromPack ? null : s.armor;
  const ingot = s.ingot?.fromPack ? null : s.ingot;
  const palette = ingot ? s.palette : [];
  const enabled = ingot ? s.enabled : [];
  const next: FusionState = {
    ...s, armor, ingot, palette, enabled, base: null, result: null, badge: 'idle',
    recolorName: armor ? s.recolorName : DEFAULT_RECOLOR_NAME,
  };
  return computed(next);
}
