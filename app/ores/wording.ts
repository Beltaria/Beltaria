// French text of the ore screen, in the old page's words where it had them. References to private
// sources and server commands are left out: the site is public.
import type { Validation } from '../../src/rules/ores/validate';
import type { PackRead } from './store';

export type Tone = 'ok' | 'warn' | 'error';

/** One line of the screen: a load note, an action message, a verdict. */
export interface Note {
  readonly kind: Tone | '';
  readonly text: string;
}

export const NO_FILE_STATUS = 'Aucun fichier : chargez ores.yml, un dossier ou un .zip — ou commencez un fichier vide.';

/** The verdict line at the top of the screen. */
export function statusLine(text: string | null, res: Validation | null): Note {
  if (text === null || !res) return { kind: '', text: NO_FILE_STATUS };
  if (res.status === 'empty') {
    const line = res.syntax?.line;
    return { kind: 'error', text: `Illisible pour Bukkit (ligne ${line ? String(line) : '?'}) : YamlConfiguration rend un fichier vide, BeltariaContent démarre sans AUCUN minerai et sans erreur de BeltariaContent.` };
  }
  if (res.status === 'error') return { kind: 'error', text: 'Refusé par BeltariaContent : ' + (res.error?.message ?? '') };
  const n = res.ores.length;
  return {
    kind: 'ok',
    text: n ? `Accepté par BeltariaContent : ${String(n)} minerai(s), ${String(n)} hôte(s) sur 10.` : 'Accepté par BeltariaContent : aucun minerai déclaré (catalogue vide).',
  };
}

/** The file line under the load notes. */
export function fileLine(fileName: string, text: string): string {
  return `${fileName} : ${String(text.split(/\r?\n/).length)} ligne(s)${/\r\n/.test(text) ? ', fins de ligne CRLF conservées' : ''}.`;
}

/** The note in front of a load's notes. */
export function loadSummary(files: number, yml: string | null, packJson: string | null, textures: number): string {
  return `${String(files)} fichier(s) lus${yml ? ', ores.yml : ' + yml : ', sans ores.yml'}${packJson ? ', pack.json : ' + packJson : ''} ; ${String(textures)} texture(s) de minerai.`;
}

export const packJsonInvalid = (path: string, detail: string): string => `${path} : JSON invalide (${detail}) ; BeltariaContent refuserait tout le pack.`;
export const entryRefused = (label: string, name: string): string => `${label} : entrée « ${name} » ignorée (nom refusé).`;
export const textChosen = (name: string): string => `${name} chargé.`;

export const NEW_FILE_NOTE = 'Nouveau fichier vide.';
export const EXAMPLE_NOTE = 'Exemple chargé (fichier fictif).';
export const RESET_NOTE = 'Fichier remis comme chargé.';
export const COPIED_FILE = 'ores.yml copié.';
export const COPIED_ENTRY = 'Entrée copiée.';
export const NO_SELECTION = 'aucun minerai sélectionné';
export const TYPING_SUPERSEDED = 'Saisie non appliquée : le texte a changé pendant la frappe (chargement plus récent). Le texte affiché ailleurs est celui du chargement ; retapez la modification.';

export const oreAdded = (id: string, freeHost: string | null): string =>
  `Minerai ${id} ajouté en fin de fichier${freeHost ? ` sur l'hôte libre ${freeHost}` : ' : plus aucun hôte libre, BeltariaContent refusera le doublon'}.`;
export const oreRemoved = (id: string): string => `Minerai ${id} retiré (ses lignes seulement).`;
export const idTaken = (id: string): string => `« ${id} » existe déjà dans ores.yml.`;
export const editFailed = (detail: string): string =>
  `Modification impossible par les champs : ${detail}. Corrigez le texte de ores.yml directement (zone « ores.yml modifié »).`;

/** What the screen holds of the opened folder: never claims its ores were read when they were not. */
export function packReadText(name: string, read: PackRead | null): string {
  const status = read?.name === name ? read.status : null;
  switch (status) {
    case 'done':
      return 'Minerais lus dans le dossier ouvert « ' + name + ' ».';
    case 'reading':
      return 'Lecture des minerais du dossier ouvert « ' + name + ' »…';
    case 'cancelled':
      return 'Lecture du dossier ouvert « ' + name + ' » annulée par une action plus récente : son ores.yml n’est pas affiché. ' +
        'Relire le dossier repart de son contenu et remplace ce qui est à l’écran.';
    case 'failed':
      return 'Lecture du dossier ouvert « ' + name + ' » impossible : son ores.yml n’est pas affiché.';
    case 'replaced':
      return 'Ce qui a été lu dans le dossier ouvert « ' + name + ' » a été remplacé par un chargement plus récent. ' +
        'Relire le dossier repart de son contenu.';
    default:
      return 'Minerais du dossier ouvert « ' + name + ' » non affichés.';
  }
}

/** The diff badge of the output. */
export function diffText(text: string | null, original: string | null, removed: number, added: number): string {
  if (text === null || original === null) return '—';
  return text === original ? 'inchangé' : `−${String(removed)} / +${String(added)} ligne(s)`;
}
