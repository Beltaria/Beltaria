// The armour screen's own French texts. The texts carried over from the old pages (statuses, report,
// names, hints, mode labels) come from the rules in src/rules/armor and src/rules/fusion, unchanged.
import type { ArmorLevel } from '../../src/rules/armor/armor-set';

export const LEVEL_ICON: Readonly<Record<ArmorLevel, string>> = Object.freeze({ error: '❌', warn: '⚠️', info: 'ℹ️', ok: '✅' });

export const BADGE = Object.freeze({
  idle: 'En attente...',
  busy: 'Génération...',
  ready: 'Prêt',
  invalid: 'Image invalide',
} as const);
export type Badge = keyof typeof BADGE;

export const COMPARE_IDLE = "Voir l'original";
export const COMPARE_HELD = 'Original affiché';
export const RESULT_EMPTY_TITLE = "Aucun résultat pour l'instant";
export const RESULT_EMPTY_TEXT = "Chargez l'armure (1) et le lingot (2) : la fusion s'affiche ici.";
export const PALETTE_EMPTY = "Chargez l'image 2 pour extraire sa palette exacte.";
export const VIEWER_HINT = 'Importez une couche pour habiller le mannequin.';

export const packHeader = (name: string | null): string => (name === null ? 'Aucun dossier ouvert' : 'Pack ouvert : ' + name);

export function leadText(setCount: number): string {
  return `${String(setCount)} set${setCount > 1 ? 's' : ''}. Un set : deux couches portées, quatre pièces, leurs icônes.`;
}

export const NO_PACK_SETS = 'Aucun dossier pack-src/armor/<set>/ dans ce pack.';
export const READING = (name: string): string => 'Lecture du dossier « ' + name + ' »…';
export const READ_FAILED = (name: string, detail: string): string => '❌ Dossier « ' + name + ' » : ' + detail;

export const imageUnreadable = (name: string): string => '❌ ' + name + ' : image illisible. Image précédente conservée.';
export const ingotTransparent = (name: string): string =>
  '❌ ' + name + ' : lingot entièrement transparent, aucune couleur à extraire. Lingot précédent conservé.';
export const setLoadFailed = (detail: string): string => '❌ ' + detail;
export const fusionFromSet = (label: string): string => 'Armure prise dans le set : ' + label;

export const WRITTEN_NONE = 'Rien pour l’instant : le set doit être conforme.';
export const WRITTEN_NOTE = 'Rien n’est écrit dans le dossier ouvert : chaque sortie est un fichier téléchargé.';
