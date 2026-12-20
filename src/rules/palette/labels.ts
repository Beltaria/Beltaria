// Texts the palette page computes: control labels, counters, swatch titles, chips and toasts.
import type { PaletteColour } from './extract';

export function toleranceLabel(v: number): string {
  return v === 0 ? 'Exact (0)' : `ΔE ≤ ${String(v)}`;
}

/** A slider's value text: a "+" before positive values of the unit-less sliders, then the unit. */
export function sliderLabel(val: number, suffix: '' | '%' | '°'): string {
  return (val > 0 && suffix === '' ? `+${String(val)}` : String(val)) + suffix;
}

export function mappingSummary(selected1: number, generated: number): string {
  return `${String(selected1)} sélectionnée(s) ➔ ${String(generated)} générée(s)`;
}

export function variationInfo(selected1: number, selected2: number): string {
  return selected2 === 0 ? 'Auto (Rampe dominante)' : `${String(selected2)} choisie(s) ➔ ${String(selected1)} variation(s)`;
}

export function totalColours(n: number): string {
  return `${String(n)} couleurs uniques`;
}

export function dimensionsLabel(w: number, h: number): string {
  return `${String(w)}×${String(h)} px`;
}

export function swatchTitle1(col: PaletteColour): string {
  return `${col.hex} (${String(col.count)} px) — L*:${String(Math.round(col.lab.L))}`;
}

export function swatchTitle2(hex: string): string {
  return `${hex} — Cliquez pour activer/désactiver cette couleur source`;
}

export function chipText(familyName: string, n: number): string {
  return `${familyName} (${String(n)})`;
}

/** The mapping table's text when nothing is mapped. */
export const EMPTY_MAPPING = "Sélectionnez des couleurs sur l'Image 1 pour générer les variations.";

/** Toast style: success (green), warn (amber, every refusal), info (purple). */
export type ToastKind = 'success' | 'warn' | 'info';

export interface Toast {
  readonly text: string;
  readonly kind: ToastKind;
}

export const TOASTS = {
  notAnImage: 'Veuillez sélectionner un fichier image valide (PNG, JPG, WebP, GIF).',
  readError: 'Erreur lors de la lecture du fichier.',
  decodeError: 'Impossible de décoder cette image.',
  manualMode: "Mode Pipette Manuelle : cliquez sur les couleurs souhaitées sur l'Image 2.",
  applyNeedsSelection: "Sélectionnez d'abord des couleurs à remplacer sur l'Image 1.",
  applied: "Modifications appliquées ! Sélectionnez d'autres couleurs sur l'Image 1 pour continuer.",
  undone: 'Étape précédente restaurée.',
  reset: "Image 1 réinitialisée à l'original.",
  demoReloaded: 'Sprites de démonstration rechargés.',
  threePasses: 'Démo 3 passes appliquée : Lame Violette + Garde Or + Manche Rouge !',
} as const;

export function imageImported(slot: 1 | 2, w: number, h: number, colours: number): string {
  return `Image ${String(slot)} importée (${String(w)}×${String(h)} px — ${String(colours)} couleurs)`;
}

export function exported(w: number, h: number, name: string): string {
  return `PNG exporté en ${String(w)}×${String(h)} px : ${name}`;
}

/** A toast stays 2800 ms, then fades and is removed 300 ms later. */
export const TOAST_SHOW_MS = 2800;
export const TOAST_FADE_MS = 300;

export const success =(text: string): Toast => ({ text, kind: 'success' });
export const warn = (text: string): Toast => ({ text, kind: 'warn' });
export const info = (text: string): Toast => ({ text, kind: 'info' });

/** The port's seed limit refusal (not on the page): image 2 or "+ Couleur" above MAX_SEEDS colours. */
export function tooManyColours(n: number): string {
  return `Image 2 refusée : ${String(n)} couleurs uniques, au plus 65536 pour la rampe.`;
}

/** The page's size refusal text (its numbers printed as JavaScript prints them). */
export function tooBig(w: number, h: number): string {
  return `Image trop grande ou sans dimensions (${String(w)}×${String(h)} px, max 4096×4096 px).`;
}
