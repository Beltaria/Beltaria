// The Grades tab's form: every setting of the rank generator as one immutable value, and the one
// reducer that applies a control's change to it. Values come from the DOM as strings and are checked
// here, at the boundary: a value no control can produce is refused with a contextual error.
import { BG_MODES, checkSettings, DEFAULT_COLOURS, DEFAULT_SETTINGS, type BadgeSettings, type BgMode } from '../../src/rules/ranks/badge';
import { checkColours, PRESETS, type BadgeColours } from '../../src/rules/ranks/palette';

export type Mode = 'rank' | 'level';
export type GuiScale = 2 | 3 | 4;

/** The typed fields and their length limits (the old page's maxlength). */
export const TEXT_LIMITS = Object.freeze({ text: 40, rankId: 40, style: 24, sample: 9 });
export type TextField = keyof typeof TEXT_LIMITS;

export type NumberSetting = 'weight' | 'spacing' | 'rows' | 'wide' | 'border' | 'corners' | 'padX' | 'bevel';
export type FlagSetting = 'outlineOn' | 'shadowOn' | 'innerOn' | 'bevelOn';
export type ShadowDir = '1,1' | '0,1' | '1,0';
export const SHADOW_DIRS: readonly ShadowDir[] = Object.freeze(['1,1', '0,1', '1,0']);
export const GUI_SCALES: readonly GuiScale[] = Object.freeze([2, 3, 4]);

export interface RankForm {
  readonly mode: Mode;
  readonly text: string;
  readonly rankId: string;
  readonly style: string;
  readonly sample: string;
  /** The preset select's value: '' (none chosen) or a name of PRESETS. */
  readonly preset: string;
  readonly colours: BadgeColours;
  readonly settings: BadgeSettings;
  /** Interface scale of the in-game preview. */
  readonly gui: GuiScale;
  /** Show the cell cuts on the enlarged image. */
  readonly cuts: boolean;
}

/** The old page's initial values. */
export const INITIAL_FORM: RankForm = Object.freeze({
  mode: 'rank', text: 'Légendaire', rankId: '', style: 'niveau', sample: '475', preset: '',
  colours: DEFAULT_COLOURS, settings: DEFAULT_SETTINGS, gui: 3, cuts: false,
});

export type FormEdit =
  | { readonly kind: 'mode'; readonly value: string }
  | { readonly kind: 'text'; readonly field: TextField; readonly value: string }
  | { readonly kind: 'preset'; readonly value: string }
  | { readonly kind: 'colour'; readonly key: keyof BadgeColours; readonly value: string }
  | { readonly kind: 'number'; readonly key: NumberSetting; readonly value: string }
  | { readonly kind: 'flag'; readonly key: FlagSetting; readonly value: boolean }
  | { readonly kind: 'bgMode'; readonly value: string }
  | { readonly kind: 'shadowDir'; readonly value: string }
  | { readonly kind: 'gui'; readonly value: string }
  | { readonly kind: 'cuts'; readonly value: boolean };

export class FormEditError extends Error {
  override readonly name = 'FormEditError';
}

const HEX = /^#[0-9a-f]{6}$/i;

function settingsWith(form: RankForm, change: Partial<BadgeSettings>): RankForm {
  const settings = Object.freeze({ ...form.settings, ...change });
  checkSettings(settings);
  return { ...form, settings };
}

/** Applies one control's change. Never mutates `form`; throws FormEditError (or the rules' own error) on a value no control can produce. */
export function applyEdit(form: RankForm, edit: FormEdit): RankForm {
  switch (edit.kind) {
    case 'mode':
      if (edit.value !== 'rank' && edit.value !== 'level') throw new FormEditError(`Type inconnu : ${JSON.stringify(edit.value)}`);
      return { ...form, mode: edit.value };
    case 'text':
      return { ...form, [edit.field]: edit.value.slice(0, TEXT_LIMITS[edit.field]) };
    case 'preset': {
      if (edit.value === '') return { ...form, preset: '' };
      const colours = PRESETS.get(edit.value);
      if (!colours) throw new FormEditError(`Préréglage inconnu : ${JSON.stringify(edit.value)}`);
      return { ...form, preset: edit.value, colours };
    }
    case 'colour': {
      if (!HEX.test(edit.value)) throw new FormEditError(`Couleur « ${edit.key} » invalide : #rrggbb attendu (reçu ${JSON.stringify(edit.value)})`);
      const colours = Object.freeze({ ...form.colours, [edit.key]: edit.value.toLowerCase() });
      checkColours(colours);
      return { ...form, colours };
    }
    case 'number': {
      if (!/^-?\d+$/.test(edit.value)) throw new FormEditError(`Réglage « ${edit.key} » : entier attendu (reçu ${JSON.stringify(edit.value)})`);
      return settingsWith(form, { [edit.key]: Number(edit.value) });
    }
    case 'flag':
      return settingsWith(form, { [edit.key]: edit.value });
    case 'bgMode': {
      const mode = BG_MODES.find((m) => m === edit.value);
      if (!mode) throw new FormEditError(`Effet de fond inconnu : ${JSON.stringify(edit.value)}`);
      return settingsWith(form, { bgMode: mode });
    }
    case 'shadowDir': {
      const dir = SHADOW_DIRS.find((d) => d === edit.value);
      if (!dir) throw new FormEditError(`Décalage d'ombre inconnu : ${JSON.stringify(edit.value)}`);
      const [sx, sy] = dir.split(',').map(Number);
      return settingsWith(form, { sx: sx ?? 1, sy: sy ?? 1 });
    }
    case 'gui': {
      const gui = GUI_SCALES.find((g) => String(g) === edit.value);
      if (!gui) throw new FormEditError(`Échelle d'interface inconnue : ${JSON.stringify(edit.value)}`);
      return { ...form, gui };
    }
    case 'cuts':
      return { ...form, cuts: edit.value };
  }
}

/** The shadow select's value for the current settings. */
export const shadowDirOf = (s: BadgeSettings): ShadowDir => {
  const dir = String(s.sx) + ',' + String(s.sy);
  const found = SHADOW_DIRS.find((d) => d === dir);
  if (!found) throw new FormEditError(`Décalage d'ombre inconnu : ${dir}`);
  return found;
};

/** French labels of the select options, in the old page's order. */
export const BG_MODE_LABELS: Readonly<Record<BgMode, string>> = Object.freeze({
  flat: 'Uni', vertical: 'Dégradé vertical', horizontal: 'Dégradé horizontal', diagonal: 'Dégradé diagonal',
  bulge: 'Bombé (clair au milieu)', gloss: 'Reflet (bande claire en haut)',
});
export const SHADOW_DIR_LABELS: Readonly<Record<ShadowDir, string>> = Object.freeze({ '1,1': 'Bas-droite', '0,1': 'Bas', '1,0': 'Droite' });
