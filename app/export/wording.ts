// French text of the Export screen.
import { explainResult, type FileResult, type WriteReport } from '../../src/pack/write';
import type { ExportFile, Group } from './files';
import { changesOf, type FlowState, type Plan, type PlannedFile } from './flow';

export const LEAD = 'Le Studio sort des fichiers et rien d’autre : aucun envoi, aucune connexion à un serveur.';

export const CHANGE_LABEL: Readonly<Record<PlannedFile['status'], string>> = Object.freeze({
  create: 'Nouveau : le fichier sera créé',
  replace: 'Remplacé : le fichier existe et sera écrasé',
  same: 'Identique : rien à écrire',
  unreadable: 'Illisible : pas écrit',
  stale: 'Changé dans le dossier : pas écrit',
});

export const RESULT_LABEL: Readonly<Record<FileResult['outcome'], string>> = Object.freeze({
  written: 'Écrit',
  refused: 'Refusé',
  unknown: 'État inconnu',
});

/** French agreement: 0 and 1 take the singular. */
const plural = (n: number, one: string, many: string): string => `${String(n)} ${n <= 1 ? one : many}`;

/** The line above the plan's table. */
export function planSummary(plan: Plan): string {
  const count = (s: PlannedFile['status']): number => plan.files.filter((f) => f.status === s).length;
  const create = count('create');
  const replace = count('replace');
  const parts = [plural(create, 'fichier créé', 'fichiers créés'), plural(replace, 'fichier remplacé', 'fichiers remplacés'), plural(count('same'), 'identique', 'identiques')];
  const unreadable = count('unreadable');
  if (unreadable > 0) parts.push(plural(unreadable, 'illisible', 'illisibles'));
  const stale = count('stale');
  if (stale > 0) parts.push(plural(stale, 'changé dans le dossier', 'changés dans le dossier'));
  const head = create + replace === 0 ? 'Rien à écrire dans « ' + plan.folder + ' »' : 'Prêt à écrire dans « ' + plan.folder + ' »';
  return `${head} : ${parts.join(', ')}.`;
}

/** The line above the report's table. */
export function reportSummary(plan: Plan, report: WriteReport): string {
  const count = (o: FileResult['outcome']): number => report.results.filter((r) => r.outcome === o).length;
  const parts = [plural(count('written'), 'écrit', 'écrits'), plural(count('refused'), 'refusé', 'refusés')];
  const unknown = count('unknown');
  if (unknown > 0) parts.push(plural(unknown, 'à l’état inconnu, à vérifier', 'à l’état inconnu, à vérifier'));
  return `Écriture dans « ${plan.folder} » terminée : ${parts.join(', ')}.`;
}

/** The screen's lead: how many files are ready, then what the Studio never does. */
export const leadText = (files: number): string =>
  (files === 0 ? 'Aucun fichier à sortir pour l’instant. ' : `${plural(files, 'fichier prêt', 'fichiers prêts')} à sortir. `) + LEAD;

/** One line per screen in step 1. */
export function groupLine(g: Group): { readonly tone: 'ok' | 'warn' | 'error' | null; readonly text: string } {
  // Some files are fine and one is held back (chars.json of a folder not read in full): both are said.
  if (g.problem !== null && g.files.length > 0) return { tone: 'warn', text: `${plural(g.files.length, 'fichier conforme', 'fichiers conformes')}. ${g.problem}` };
  if (g.problem !== null) return { tone: 'error', text: g.problem };
  if (g.files.length === 0) return { tone: null, text: g.empty };
  return { tone: 'ok', text: `${plural(g.files.length, 'fichier conforme', 'fichiers conformes')}.` };
}

/** The summary of step 1. */
export function checkSummary(groups: readonly Group[], files: number, conflicts: number): string {
  const refused = groups.filter((g) => g.problem !== null).length + conflicts;
  return `${plural(files, 'fichier conforme', 'fichiers conformes')}, ${plural(refused, 'refus', 'refus')}.`;
}

/** The status line of step 2, from the flow's state. */
export function flowLine(s: FlowState, files: number): { readonly tone: 'ok' | 'warn' | 'error' | null; readonly text: string } {
  switch (s.kind) {
    case 'idle':
      return { tone: null, text: files === 0 ? 'Rien à écrire.' : `En attente : ${plural(files, 'fichier', 'fichiers')} à comparer avec le dossier avant d’écrire.` };
    case 'preparing':
      return { tone: null, text: `Lecture du dossier : ${String(s.done)} / ${String(s.total)}…` };
    case 'ready':
      return { tone: changesOf(s.plan).length === 0 ? 'ok' : 'warn', text: planSummary(s.plan) };
    case 'writing':
      return { tone: null, text: `Écriture dans « ${s.plan.folder} »…` };
    case 'done': {
      const bad = s.report.results.some((r) => r.outcome !== 'written');
      return { tone: s.report.results.some((r) => r.outcome === 'unknown') ? 'error' : bad ? 'warn' : 'ok', text: reportSummary(s.plan, s.report) };
    }
  }
}

type Tone = 'ok' | 'warn' | 'error' | null;

/** One row of the "Changements" table. */
export interface Row {
  readonly path: string;
  readonly entry: string;
  readonly group: ExportFile['group'];
  readonly change: string;
  readonly changeTone: Tone;
  readonly verdict: string;
  readonly verdictTone: Tone;
  /** The writer's explanation of a result, or why a path cannot be read. */
  readonly detail: string | null;
}

const CHANGE_TONE: Readonly<Record<PlannedFile['status'], Tone>> = Object.freeze({ create: 'ok', replace: 'warn', same: null, unreadable: 'error', stale: 'error' });
const RESULT_TONE: Readonly<Record<FileResult['outcome'], Tone>> = Object.freeze({ written: 'ok', refused: 'warn', unknown: 'error' });

/**
 * The table: before a comparison, every file to sort out; once compared, what each path becomes; once
 * written, what happened to each, in the writer's own words.
 */
export function rowsOf(s: FlowState, files: readonly ExportFile[]): Row[] {
  if (s.kind === 'idle' || s.kind === 'preparing') {
    return files.map((f) => ({ path: f.path, entry: f.entry, group: f.group, change: 'À comparer avec le dossier', changeTone: null, verdict: 'Conforme', verdictTone: 'ok', detail: null }));
  }
  const results = s.kind === 'done' ? new Map(s.report.results.map((r) => [r.path, r])) : null;
  return s.plan.files.map((f): Row => {
    const base = { path: f.path, entry: f.entry, group: f.group, change: CHANGE_LABEL[f.status], changeTone: CHANGE_TONE[f.status] };
    if (f.status === 'unreadable' || f.status === 'stale') return { ...base, verdict: 'Pas écrit', verdictTone: 'error', detail: f.detail };
    const r = results?.get(f.path);
    if (r) return { ...base, verdict: RESULT_LABEL[r.outcome], verdictTone: RESULT_TONE[r.outcome], detail: explainResult(r) };
    if (f.status === 'same') return { ...base, verdict: 'Déjà à jour', verdictTone: 'ok', detail: null };
    return { ...base, verdict: s.kind === 'writing' ? 'En cours…' : 'Conforme', verdictTone: s.kind === 'writing' ? null : 'ok', detail: null };
  });
}

export const NOT_OPEN = 'Aucun dossier ouvert : ouvre le dossier BeltariaContent pour y écrire, ou télécharge les fichiers.';
export const READ_ONLY = 'Dossier importé ou navigateur sans verrou d’écriture : lecture seule. La comparaison montre ce qui changerait ; télécharge les fichiers pour les poser toi-même.';
export const STALE_REPORT = 'Ce compte rendu concerne un autre dossier que celui ouvert maintenant.';
export const CONFLICT = 'Deux écrans produisent ce fichier avec des contenus différents : il n’est pas écrit. Modifie l’une des deux sources.';
export const RECOLOR_NOTE = 'L’armure recolorée n’a pas de place fixe dans le pack : elle se télécharge seulement, à toi de la poser.';
