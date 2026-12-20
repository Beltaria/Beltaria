// What the built screens produce, gathered for the Export screen. Pure and synchronous: each group is
// computed from its store's state with the same functions the screens' own downloads use, so a file
// written here holds the bytes the screen would have downloaded.
//
// Every file carries its path in the opened folder (the root of BeltariaContent): pack sources under
// `pack-src/`, ores.yml under src/main/resources. Only these paths are ever written (see flow.ts).
import { dosTimestampFromDate, writeZip } from '../../src/core/zip-write';
import { PACK_DIR, YML_FILES } from '../../src/pack/layout';
import { sameBytes } from '../../src/pack/write';
import { ArmorExportError } from '../../src/rules/armor/armor-set';
import { assemble } from '../../src/rules/glyphs/assemble';
import { CHARS_FILE } from '../../src/rules/glyphs/chars';
import type { Validation } from '../../src/rules/ores/validate';
import { pageZip } from '../../src/rules/textures/zip';
import { safeDownloadName, setIdOf } from '../armor/boundary';
import type { ArmorSetState } from '../armor/store';
import { exportEntriesOf } from '../armor/view';
import { buildExportZip, exportEntries, EXPORT_FILE_NAME } from '../glyphs/export';
import { assembleInput, type Workspace } from '../glyphs/workspace';
import { downloadName as oreDownloadName } from '../ores/boundary';
import { oresBytes } from '../ores/download';
import type { OreDoc } from '../ores/store';
import { INITIAL_FORM, type RankForm } from '../ranks/form';
import { downloadOf, levelEntries, rankDownload, sendPlan, type Download } from '../ranks/output';
import { viewOf, type BadgeView } from '../ranks/view';

export type GroupId = 'glyphs' | 'ranks' | 'ores' | 'armor';

/** One file for the opened folder. */
export interface ExportFile {
  readonly group: GroupId;
  /** Path from the root of BeltariaContent, segments joined by "/". */
  readonly path: string;
  /** The entry it belongs to (icon id, badge id, set id, "ores.yml"), as the table shows it. */
  readonly entry: string;
  readonly bytes: Uint8Array;
  /**
   * For a file built on top of the folder's own (chars.json): the text the folder's file held when the
   * screen read it, or null when it was absent. The file is planned only while the folder still holds
   * exactly that (flow.ts): otherwise writing it would erase what the folder gained since.
   */
  readonly base?: string | null;
}

/** One screen's output: the files it would write, or why it writes none. */
export interface Group {
  readonly id: GroupId;
  readonly title: string;
  readonly files: readonly ExportFile[];
  /** Why nothing (or not everything) of this group can be written; null when all is fine. */
  readonly problem: string | null;
  /** Shown when the group has nothing to offer and no problem. */
  readonly empty: string;
  /**
   * The screen's own download (glyphs.zip, texture.png or <style>.zip, ores.yml, <set>.zip), built on
   * the click; null when there is nothing to download. May throw in French (a zip the rules refuse).
   */
  readonly download: (() => Download) | null;
}

export type { Download };

const inPack = (name: string): string => `${PACK_DIR}/${name}`;
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const ORES_YML_PATH: string = YML_FILES[3];

export const CHARS_PATH = inPack(`glyphs/${CHARS_FILE}`);

export const CHARS_NOT_READ = `${CHARS_PATH} pas écrit : le dossier n’a pas été lu en entier. Relis le dossier dans l’écran Icônes pour garder les caractères des icônes déjà là.`;

/**
 * The icon tab: glyphs/<id>/texture.png per placed icon (original bytes) and glyphs/chars.json.
 *
 * chars.json is the memory of every icon's character, so it is offered for writing only when
 * `charsFromFolder` (the icon screen's read of the folder open now landed: GlyphStore.readLanded), and
 * it carries as `base` the memory text the assembly started from. A read cancelled by a drop, a failed
 * read or no read at all would otherwise write a memory built from nothing over the folder's.
 */
export function glyphGroup(ws: Workspace, charsFromFolder: boolean): Group {
  const base = { id: 'glyphs' as const, title: 'Icônes', empty: 'Aucune icône chargée dans l’écran Icônes et grades.' };
  if (ws.icons.length === 0) return { ...base, files: [], problem: null, download: null };
  try {
    const result = assemble(assembleInput(ws));
    const all = exportEntries(ws, result, true).map((e): ExportFile => {
      const path = inPack(e.name);
      if (path === CHARS_PATH) return { group: 'glyphs', path, entry: CHARS_FILE, bytes: e.data, base: ws.charsJson?.text ?? null };
      return { group: 'glyphs', path, entry: e.name.split('/')[1] ?? e.name, bytes: e.data };
    });
    const files = charsFromFolder ? all : all.filter((f) => f.path !== CHARS_PATH);
    if (files.length === 0) return { ...base, files, problem: 'Aucune icône valide : rien à écrire.', download: null };
    const download = (): Download => ({ name: EXPORT_FILE_NAME, bytes: buildExportZip(ws, result, true), type: 'application/zip' });
    return { ...base, files, problem: files.length < all.length ? CHARS_NOT_READ : null, download };
  } catch (e) {
    return { ...base, files: [], problem: 'Assemblage impossible : ' + message(e), download: null };
  }
}

/**
 * The Grades tab: the rank's texture.png, or the level style's twelve pieces, as the pack holds them.
 * `edited` is false while the form is still the one the tab opens with: nothing was made yet.
 */
export function rankGroup(view: BadgeView, edited = true): Group {
  const base = { id: 'ranks' as const, title: 'Grade en cours', empty: 'Aucun grade en cours dans l’onglet Grades.' };
  if (!edited) return { ...base, files: [], problem: null, download: null };
  const download = (): Download => downloadOf(view);
  const plan = sendPlan(view);
  // The download stays: it is the tab's own button, which names the file whatever the id.
  if ('problem' in plan) return { ...base, files: [], problem: plan.problem.replace('Envoi impossible', 'Écriture impossible'), download };
  if (view.kind === 'rank') {
    const id = view.facts.id;
    return { ...base, files: [{ group: 'ranks', path: inPack(`glyphs/${id}/texture.png`), entry: id, bytes: rankDownload(view).bytes }], problem: null, download };
  }
  const files = levelEntries(view).map((e): ExportFile => ({
    group: 'ranks', path: inPack('glyphs/' + e.name), entry: e.name.split('/')[0] ?? e.name, bytes: e.data,
  }));
  return { ...base, files, problem: null, download };
}

/** The ore screen: ores.yml, refused for writing when the server would refuse or empty it. */
export function oreGroup(doc: OreDoc, res: Validation | null): Group {
  const base = { id: 'ores' as const, title: 'Minerais', empty: 'Aucun ores.yml ouvert dans l’écran Minerais.' };
  const text = doc.text;
  if (text === null) return { ...base, files: [], problem: null, download: null };
  // Like the ore screen, the download stays offered whatever the verdict: it is the user's text.
  const download = (): Download => ({ name: oreDownloadName(doc.fileName), bytes: oresBytes(text), type: 'text/yaml' });
  if (res?.status === 'empty') return { ...base, files: [], problem: 'ores.yml illisible (erreur de syntaxe) : BeltariaContent démarrerait sans minerai. Corrige-le dans l’écran Minerais.', download };
  if (res?.status === 'error') return { ...base, files: [], problem: 'ores.yml refusé par BeltariaContent : corrige-le dans l’écran Minerais.', download };
  return { ...base, files: [{ group: 'ores', path: ORES_YML_PATH, entry: 'ores.yml', bytes: oresBytes(text) }], problem: null, download };
}

/** The armour set: armor/<id>/… and items/<id>_<piece>/texture.png, as the set zip holds them. */
export function armorGroup(set: ArmorSetState): Group {
  const base = { id: 'armor' as const, title: 'Set d’armure', empty: 'Aucun set chargé dans l’écran Sets d’armure.' };
  if (set.files.size === 0 && set.itemIcons.size === 0) return { ...base, files: [], problem: null, download: null };
  const id = setIdOf(set.typedId);
  try {
    const entries = exportEntriesOf(set);
    const files = entries.map((e): ExportFile => ({ group: 'armor', path: inPack(e.name), entry: id, bytes: e.data }));
    // The set screen's zip: same entries, stamped with the time of the click.
    const download = (): Download => ({ name: safeDownloadName(`${id}.zip`), bytes: pageZip(entries, dosTimestampFromDate(new Date())), type: 'application/zip' });
    return { ...base, files, problem: null, download };
  } catch (e) {
    if (!(e instanceof ArmorExportError)) throw e;
    return { ...base, files: [], problem: 'Set refusé : ' + e.message, download: null };
  }
}

/** What every built screen holds now, read from the app-level stores. */
export interface Sources {
  readonly workspace: Workspace;
  /** Whether the icon screen's read of the folder open now landed (GlyphStore.readLanded). */
  readonly charsFromFolder: boolean;
  readonly rankForm: RankForm;
  readonly oreDoc: OreDoc;
  readonly oreRes: Validation | null;
  readonly armorSet: ArmorSetState;
}

/** The four groups, in the screens' order. */
export function collectGroups(s: Sources): readonly Group[] {
  return [
    glyphGroup(s.workspace, s.charsFromFolder),
    rankGroup(viewOf(s.rankForm), s.rankForm !== INITIAL_FORM),
    oreGroup(s.oreDoc, s.oreRes),
    armorGroup(s.armorSet),
  ];
}

/**
 * Every group's files in one list. Two groups may produce the same path (a badge sent to the Icônes tab
 * is also the badge in progress): the same bytes are kept once; different bytes are a conflict, and
 * neither is written until one source changes.
 */
export function mergeFiles(groups: readonly Group[]): { readonly files: readonly ExportFile[]; readonly conflicts: readonly string[] } {
  const byPath = new Map<string, ExportFile>();
  const conflicts = new Set<string>();
  for (const g of groups) {
    for (const f of g.files) {
      const seen = byPath.get(f.path);
      if (!seen) byPath.set(f.path, f);
      else if (!sameBytes(seen.bytes, f.bytes)) conflicts.add(f.path);
    }
  }
  const files = [...byPath.values()].filter((f) => !conflicts.has(f.path));
  return { files, conflicts: [...conflicts].sort() };
}

/** Whether two lists hold the same paths with the same bytes, in the same order. */
export function sameFiles(a: readonly ExportFile[], b: readonly ExportFile[]): boolean {
  return a.length === b.length && a.every((f, i) => {
    const g = b[i];
    return g !== undefined && f.path === g.path && f.base === g.base && sameBytes(f.bytes, g.bytes);
  });
}

/** One zip of every file, laid out as the project (the "Télécharger en zip" button). */
export function projectZip(files: readonly ExportFile[]): Uint8Array {
  if (files.length === 0) throw new Error('Rien à télécharger.');
  return writeZip(files.map((f) => ({ name: f.path, data: f.bytes })));
}

export const PROJECT_ZIP_NAME = 'BeltariaContent-export.zip';
