// Every French text of the Items screen built from state, in the legacy page's words (without its source
// references). Pure functions: the screen renders their strings as text, never as markup.
import type { BuildResult } from '../../src/rules/items/build-entry';
import { javaFloat } from '../../src/rules/items/json-text';
import { CONTEXTS, type Context } from '../../src/rules/items/constants';
import type { FolderEntry } from '../../src/rules/items/folder';
import { fmtPx } from '../../src/rules/items/editor-state';
import type { HeadSupport } from '../../src/rules/items/render-chain';
import type { VanillaDisplay } from '../../src/rules/items/vanilla';
import type { Computed } from './compute';
import type { Indexed } from './files';
import type { Selection } from './selection';

export type Tone = 'ok' | 'warn' | 'err' | 'note';

export interface Msg {
  readonly tone: Tone;
  readonly text: string;
}

export const CTX_INFO: Readonly<Record<Context, { readonly tab: string; readonly label: string; readonly note: string }>> = {
  thirdperson: { tab: '3e pers.', label: 'Tenu en main, vue 3e personne', note: 'Joueur au repos (bras droit −18°), sans coup ni blocage d’épée. Aussi utilisé par les porte-armures et les mobs.' },
  firstperson: { tab: '1re pers.', label: 'Vue 1re personne', note: 'Fenêtre 16:9, champ de vision 70 fixe de la main ; sans balancement de vue ni coup.' },
  head: { tab: 'Tête', label: 'Porté au casque', note: '' },
  gui: { tab: 'Inventaire', label: 'Inventaire (case 16 × 16)', note: 'Cadre gris = la case ; carré orange = la taille « fit » demandée. Vignette = rendu réel à 16 px.' },
  ground: { tab: 'Au sol', label: 'Item au sol', note: 'Flottement et rotation d’un seul exemplaire.' },
  fixed: { tab: 'Cadre', label: 'Cadre (item frame)', note: 'Cadre vu de face, rotation 0.' },
};

export const HEAD_NOTES: Readonly<Record<HeadSupport, string>> = {
  rider: 'Porte-armure marqueur (invisible en jeu, dessiné ici en filaire) qui chevauche le joueur : 1,35 bloc au-dessus des pieds, tête du porte-armure +1,4453. Accroupi : BeltariaContent écrit un second modèle penché (_sneak), non montré.',
  block: 'Porte-armure invisible posé au centre de la case du bloc, tête +1,4453 bloc ; le cube filaire = la case.',
  stand: 'Porte-armure volant (objets d’aura), tête +1,4453 bloc au-dessus de sa position.',
  player: 'Casque d’un joueur : seul un bloc y est dessiné en 1.8 ; pour une autre matière ce contexte n’est jamais utilisé.',
};

export const COMMON_NOTE = ' Approximations : éclairage simplifié, translucidité rendue opaque (seuil alpha 0,1 du client).';

export const COMP_LABEL = {
  rotation: 'Rotation (°)',
  translation: 'Translation (1/16)',
  scale: 'Échelle',
  front: 'front : de face',
  fit: 'fit (px)',
  turn: 'turn (pivots, °)',
} as const;

export type SlotComp = keyof typeof COMP_LABEL;

/** Why a component cannot be set while another is set in the same context ('' = free). */
export function blockedReasons(slot: Readonly<Record<string, unknown>>): Readonly<Record<SlotComp, string>> {
  const has = (k: string) => Object.prototype.hasOwnProperty.call(slot, k);
  return {
    rotation: slot.front === true ? '« front » l’exclut' : '',
    front: has('rotation') ? 'une « rotation » est donnée' : '',
    translation: has('fit') ? '« fit » la calcule' : '',
    scale: has('fit') ? '« fit » la calcule' : '',
    fit: has('translation') || has('scale') ? 'translation / scale données' : '',
    turn: '',
  };
}

export type GizmoMode = 'translate' | 'rotate' | 'scale' | 'shift' | 'off';
export const GIZMO_MODES: readonly GizmoMode[] = ['translate', 'rotate', 'scale', 'shift', 'off'];

export const GIZMO_LABEL: Readonly<Record<GizmoMode, { readonly text: string; readonly title: string; readonly key: string }>> = {
  translate: { text: 'Déplacer', title: 'Déplacer : translation du contexte (G)', key: 'G' },
  rotate: { text: 'Tourner', title: 'Tourner : rotation du contexte (R)', key: 'R' },
  scale: { text: 'Échelle', title: 'Échelle du contexte (S)', key: 'S' },
  shift: { text: 'Shift', title: 'Déplacer la géométrie (shift, toute l’entrée)', key: '' },
  off: { text: 'Masquer', title: 'Masquer la poignée', key: '' },
};

export interface GizmoInputs {
  readonly computed: Computed | null;
  readonly ctx: Context;
  readonly showItem: boolean;
  readonly slot: Readonly<Record<string, unknown>>;
}

/** Why the handle is unavailable in this mode ('' = available), the plugin's exclusions included. */
export function gizmoBlocked(mode: GizmoMode, g: GizmoInputs): string {
  if (mode === 'off' || !g.computed) return '';
  const r = g.computed.build;
  if (g.computed.notLoaded) return '';
  if (r.flat) return 'Texture plate : placements vanilla, rien à manipuler.';
  if (!r.merged) return 'Entrée refusée à la lecture : rien à manipuler.';
  if (g.ctx === 'firstperson') return 'Vue 1re personne fixe : régler avec les curseurs.';
  if (!g.showItem) return 'Modèle masqué : rien à manipuler.';
  const has = (k: string) => Object.prototype.hasOwnProperty.call(g.slot, k);
  if (mode === 'translate' && has('fit')) return '« fit » calcule la translation ici : décocher fit pour déplacer.';
  if (mode === 'scale' && has('fit')) return '« fit » calcule l’échelle ici : décocher fit pour changer l’échelle.';
  if (mode === 'rotate' && g.slot.front === true) return '« front » impose la rotation : décocher front pour tourner.';
  if (mode === 'shift' && has('fit')) return '« fit » recentre le modèle dans ce contexte : shift sans effet visible ici, le régler dans un autre contexte.';
  return '';
}

/** One option of the entry list. */
export function entryLabel(e: FolderEntry): string {
  const missing = !e.loose && e.dir == null;
  const kind = e.loose ? 'fichiers isolés' : missing ? 'fichiers non chargés' : e.category === 'ores' ? 'item de minerai' : e.hasModel ? 'modèle' : 'texture plate';
  return `${e.loose ? '★ ' : ''}${e.category}/${e.id} (${kind}${e.declared ? '' : ', hors pack.json'})`;
}

/** The messages of a finished load: pack.json refusal, refused ids, loose files, the count. */
export function loadMessages(ix: Indexed, looseId: string | null): Msg[] {
  const out: Msg[] = [];
  if (ix.packProblem !== null) out.push({ tone: 'err', text: `${ix.packPath ?? 'pack.json'} : JSON invalide (${ix.packProblem}) ; BeltariaContent refuserait tout le pack.` });
  for (const r of ix.refused) out.push({ tone: 'err', text: r.text });
  if (ix.looseUndeclared && looseId !== null) {
    out.push({ tone: 'warn', text: `Fichiers chargés sans leur dossier : l’outil ne sait pas à quelle entrée de pack.json ils appartiennent (identifiant « ${looseId} » supposé). Indiquez la catégorie et l’identifiant (ex. wings / fairy_wings) ci-dessous pour appliquer son réglage pack.json — ou chargez le dossier pack-src entier.` });
  }
  const nModel = ix.entries.filter((e) => e.hasModel).length;
  out.push({ tone: 'ok', text: `${String(ix.fileCount)} fichier(s) lus${ix.packPath ? ', pack.json : ' + ix.packPath : ', sans pack.json'} ; ${String(ix.entries.length)} entrée(s), dont ${String(nModel)} à model.json.` });
  return out;
}

/** The verdict and problems of the open entry. */
export function resultMessages(sel: Selection, c: Computed, vanilla: VanillaDisplay | null): Msg[] {
  const out: Msg[] = sel.problems.map((text) => ({ tone: 'err', text }));
  if (c.notLoaded) {
    out.push({ tone: 'warn', text: `Les fichiers de ${sel.category}/${sel.id} ne sont pas chargés : rien à vérifier tant qu’ils manquent. Ouvrez le dossier BeltariaContent, ou chargez le dossier ${sel.category}/${sel.id}/ avec pack.json.` });
    return out;
  }
  const r = c.build;
  if (r.errors.length) out.push({ tone: 'err', text: `Refusé par BeltariaContent (l’assemblage s’arrête au premier défaut) : ${String(r.errors.length)} défaut(s).` });
  else if (r.ok) out.push({ tone: 'ok', text: r.flat ? 'Accepté par BeltariaContent : règle CIT texture=, placements vanilla.' : 'Accepté par BeltariaContent : le pack s’assemblerait avec ces valeurs.' });
  r.errors.forEach((e) => out.push({ tone: 'err', text: e.text }));
  r.warnings.forEach((e) => out.push({ tone: 'warn', text: e.text }));
  r.notes.forEach((e) => out.push({ tone: 'note', text: e.text }));
  if (vanilla) out.push({ tone: 'note', text: `Aperçu plat avec les placements de l’${vanilla.label} (matière ${r.entry?.material ?? 'inconnue'}) : approximation, la matière réelle décide.` });
  const oreTex = sel.category === 'ores' ? sel.textures[''] : undefined;
  if (oreTex?.animated && sel.names.includes('texture.png.mcmeta')) {
    out.push({ tone: 'warn', text: 'Texture animée : le bloc l’est (le .mcmeta suit sa texture), mais BeltariaContent copie texture.png à côté de la règle CIT de l’item SANS son .mcmeta ; une image plus haute que large y est refusée par le client 1.8.9 (« broken aspect ratio and not an animation ») : item probablement en damier. Aperçu : première image. Déduit des règles, non vérifié en jeu.' });
  }
  if (sel.category !== 'items' && sel.names.includes('icon.png')) out.push({ tone: 'note', text: 'icon.png présent : les menus /wings et /aura montrent cette icône plate, pas le réglage « gui ».' });
  return out;
}

export const fmtVec = (v: readonly number[]): string => v.map(javaFloat).join(', ');

export interface TableRow {
  readonly ctx: Context;
  readonly values: readonly [string, string, string] | null;
  readonly source: string;
  readonly bad: boolean;
}

/** The final values table, one row per context, as the plugin writes them. */
export function tableRows(r: BuildResult): TableRow[] | null {
  const merged = r.merged;
  const model = r.model;
  if (!merged || !model) return null;
  return CONTEXTS.map((ctx) => {
    const d = merged.display[ctx];
    const over = r.overrides.filter((s) => s.startsWith(ctx + '.')).map((s) => s.split('.')[1] ?? '');
    const source = !d ? 'non écrit : défaut client (0 / 0 / 1)' : over.length ? `pack.json impose ${over.join(', ')}` + (model.display[ctx] ? '' : ' (absent de model.json)') : 'model.json';
    return {
      ctx,
      values: d ? [`r [${fmtVec(d.rotation)}]`, `t [${fmtVec(d.translation)}]`, `s [${fmtVec(d.scale)}]`] : null,
      source,
      bad: r.errors.some((e) => e.text.includes(`display.${ctx}`)),
    };
  });
}

export function tableEmpty(r: BuildResult | null): string {
  return r?.flat ? 'Pas de model.json : BeltariaContent n’écrit aucun modèle, le client garde le modèle vanilla.' : 'Rien à écrire tant que l’entrée est refusée à la lecture.';
}

/** The model.json components pack.json overrides. */
export function overriddenLines(r: BuildResult): string[] {
  return r.overridden.map((o) => `display.${o.ctx}.${o.comp}` + (o.model ? ` : model.json [${fmtVec(o.model)}] → [${fmtVec(o.final)}]` : ` : absent de model.json → [${fmtVec(o.final)}]`));
}

export const OVERRIDDEN_INFO = 'pack.json impose ces composantes : les éditer dans model.json ne change rien au pack.';

/** The line under the export buttons. */
export function exportInfo(hasEntry: boolean, full: string | null, packText: string | null): string {
  if (!hasEntry) return '';
  if (full === null) return 'Chargez pack.json pour exporter le fichier complet (seule cette entrée y change).';
  return full !== packText ? 'pack.json complet : seule cette entrée change, le reste du fichier est conservé à l’octet près.' : 'pack.json inchangé (aucune modification).';
}

/** The note under the 3D view. */
export function viewNote(ctx: Context, support: HeadSupport, hasEntry: boolean, drawn: boolean, guiLargest: boolean): string {
  if (!drawn) return hasEntry ? 'Aucun aperçu : entrée refusée ou sans géométrie lisible.' : 'Chargez une entrée : le dossier BeltariaContent ouvert, des fichiers ou un .zip de pack-src.';
  let note = ctx === 'head' ? HEAD_NOTES[support] : CTX_INFO[ctx].note;
  if (ctx === 'gui' && guiLargest) note += ' Taille réelle mesurée ci-dessus ; BeltariaContent calcule « fit » sur la boîte sans les rotations d’éléments, mesurée avant la vue isométrique du client : l’écart est normal.';
  return note + COMMON_NOTE;
}

/** Where the item lands in the inventory square. */
export function measureText(w: number, h: number, cx: number, cy: number, fit: number | null): string {
  return `Case : ${fmtPx(w)} × ${fmtPx(h)} px à l’écran (bleu), centre (${fmtPx(cx)} ; ${fmtPx(cy)})` + (fit !== null ? ` ; fit demandé ${fmtPx(fit)} px (orange).` : '.');
}

/** The mannequin line: armor sizes, the third-person arm. */
export function mannequinText(armor: { readonly name: string; readonly w1: number; readonly h1: number; readonly w2: number; readonly h2: number } | null, ctx: Context): string {
  const parts = [armor ? `Armure ${armor.name} : couche 1 ${String(armor.w1)} × ${String(armor.h1)} (casque, plastron, bottes, gonflée de 1 px), couche 2 ${String(armor.w2)} × ${String(armor.h2)} (jambières, 0,5 px).` : 'Sans armure.'];
  if (ctx === 'thirdperson') parts.push('En 3e personne, le bras droit garde la pose « tient un item » (le modèle en dépend).');
  return parts.join(' ');
}
