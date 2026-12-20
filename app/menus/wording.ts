// French text of the Menus screen that depends on the store's state.
import { menuInfo } from '../../src/rules/menus/model';
import type { MenuKey } from '../../src/rules/menus/model';
import type { MenuView } from '../../src/rules/menus/view';
import type { PackRead } from './store';

/** Where the read of the opened folder stands. */
export function packReadText(name: string, read: PackRead | null): string {
  const status = read?.name === name ? read.status : null;
  switch (status) {
    case 'done':
      return `Fichiers lus dans le dossier ouvert « ${name} ».`;
    case 'reading':
      return `Lecture du dossier ouvert « ${name} »…`;
    case 'cancelled':
      return `Lecture du dossier ouvert « ${name} » annulée par une action plus récente. Relire le dossier repart de son contenu et remplace ce qui est à l’écran.`;
    case 'failed':
      return `Lecture du dossier ouvert « ${name} » impossible.`;
    case 'replaced':
      return `Des fichiers choisis à la main ont remplacé une partie de ce qui a été lu dans « ${name} ». Relire le dossier repart de son contenu.`;
    default:
      return `Dossier ouvert : « ${name} ».`;
  }
}

/** The preview's text alternative: size, entries, buttons and where the Retour sits. */
export function gridLabel(view: MenuView): string {
  const info = menuInfo(view.key);
  const head = `Menu ${view.key} de ${String(view.rows)} lignes${view.auto ? ' (taille auto)' : ''}`;
  const parts: string[] = [];
  if (info.entries !== null) parts.push(`${String(view.onPage)} ${info.noun[view.onPage > 1 ? 1 : 0]} affichée${view.onPage > 1 ? 's' : ''}`);
  for (const p of view.placed) if (p.slot >= 0 && p.slot < view.size) parts.push(`${p.label} en case ${String(p.slot)}`);
  if (view.clashes.length > 0) parts.push(`${String(view.clashes.length)} case${view.clashes.length > 1 ? 's' : ''} prise${view.clashes.length > 1 ? 's' : ''} deux fois`);
  return parts.length > 0 ? head + ' : ' + parts.join(', ') : head;
}

/** "N sur 32, codes couleur compris". */
export const titleCount = (title: string, max: number): string => `${String(title.length)} sur ${String(max)}, codes couleur compris`;

export function noConfigWrite(key: MenuKey): string {
  return `Rien : le menu ${key} garde sa forme par défaut.`;
}

export function noTitleWrite(key: MenuKey): string {
  return `Rien : le titre par défaut s’applique (${menuInfo(key).defaultTitle}).`;
}
