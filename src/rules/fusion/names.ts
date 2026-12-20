// Names and texts of the fusion tool: the download names BeltariaContent expects in armor/<set>/, the
// default "<armour>_recolor.png" name, the hint under the name menu, and the palette and slider labels.
import type { Adjustments } from './adjust';
import type { PaletteColor } from './palette';
import type { TransferMode } from './transfer';

/** armor/<set>/ names: layer_1.png + layer_2.png, or layer.png for both, and one icon per piece. */
const BC_NAMES = Object.freeze([
  'layer_1.png', 'layer_2.png', 'layer.png', 'helmet.png', 'chestplate.png', 'leggings.png', 'boots.png',
] as const);
export type BcArmorName = (typeof BC_NAMES)[number];
export const BC_ARMOR_NAMES: readonly string[] = BC_NAMES;

/** The value of the menu entry that keeps the armour's own name. */
export const RECOLOR_CHOICE = 'recolor';
export type DownloadChoice = typeof RECOLOR_CHOICE | BcArmorName;

export const DOWNLOAD_OPTIONS: readonly { readonly value: string; readonly label: string }[] = Object.freeze([
  { value: RECOLOR_CHOICE, label: "Nom de l'armure + _recolor.png" },
  { value: 'layer_1.png', label: 'layer_1.png — casque, plastron, bottes' },
  { value: 'layer_2.png', label: 'layer_2.png — jambières' },
  { value: 'layer.png', label: 'layer.png — sert aux deux couches' },
  { value: 'helmet.png', label: 'helmet.png — icône du casque' },
  { value: 'chestplate.png', label: 'chestplate.png — icône du plastron' },
  { value: 'leggings.png', label: 'leggings.png — icône des jambières' },
  { value: 'boots.png', label: 'boots.png — icône des bottes' },
]);

/** The name before any armour is chosen. */
export const DEFAULT_RECOLOR_NAME = 'armure_coloree.png';

/** "<name without its last extension>_recolor.png", as the page builds it. */
export const recolorName = (fileName: string): string => fileName.replace(/\.[^/.]+$/, '') + '_recolor.png';

/** The BeltariaContent name an armour file already carries (case ignored), or null. */
export function bcNameOf(fileName: string): BcArmorName | null {
  const lower = fileName.toLowerCase();
  return BC_NAMES.find((n) => n === lower) ?? null;
}

export const isDownloadChoice = (value: string): value is DownloadChoice =>
  value === RECOLOR_CHOICE || BC_ARMOR_NAMES.includes(value);

export const downloadName = (choice: DownloadChoice, recolor: string): string => (choice === RECOLOR_CHOICE ? recolor : choice);

export function downloadHint(name: string): string {
  return BC_ARMOR_NAMES.includes(name)
    ? `Dossier BC : pack-src/armor/<set>/${name}`
    : `${name} — renommez-le layer_1.png, layer_2.png, layer.png ou <pièce>.png pour BeltariaContent.`;
}

export const MODE_LABELS: Readonly<Record<TransferMode, string>> = Object.freeze({
  palette: 'Palette exacte',
  quantile: 'Proportions',
  smooth: 'Dégradé fluide',
});

export const MODE_DESCRIPTIONS: Readonly<Record<TransferMode, string>> = Object.freeze({
  palette: "Remplace chaque pixel par la couleur exacte de l'image 2 au même niveau de luminosité (Oklab).",
  quantile: "Reproduit les mêmes proportions de couleurs (sombre / moyen / clair) que l'image 2 avec ses couleurs exactes.",
  smooth: "Interpole en douceur entre les couleurs de l'image 2 dans l'espace perceptuel Oklab (évite les aplats).",
});

/** "--" with no palette, "N couleur(s)" when all are active, "a / N actives" otherwise. */
export function paletteCountText(total: number, active: number): string {
  if (total === 0) return '--';
  if (active === total) return `${String(total)} couleur${total > 1 ? 's' : ''}`;
  return `${String(active)} / ${String(total)} actives`;
}

const share = (c: PaletteColor, totalCount: number): string => ((c.count / totalCount) * 100).toFixed(1);

export const swatchTitle = (c: PaletteColor, totalCount: number, enabled: boolean): string =>
  `${c.hex} (${share(c, totalCount)}%) — Cliquer pour ${enabled ? 'exclure' : 'activer'}`;

export const swatchLabel = (c: PaletteColor, totalCount: number): string => `Couleur ${c.hex} (${share(c, totalCount)}%)`;

export function adjustmentText(key: keyof Adjustments, value: number): string {
  if (key === 'hue') return `${String(value)}°`;
  return `${value > 0 ? '+' : ''}${String(value)}%`;
}

export const imageSizeText = (width: number, height: number): string => `${String(width)} x ${String(height)} px`;
export const NO_IMAGE_SIZE = '-- x -- px';
