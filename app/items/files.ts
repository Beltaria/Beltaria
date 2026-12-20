// What the Items screen reads: the opened pack folder's pack-src/ tree, or picked and dropped files
// (a .zip unfolded), turned into one map of loaded files keyed by path; then the index of that map
// (pack.json, entries, armor sets). Every name and path is untrusted: ids are checked at the boundary
// (boundary.ts) before an entry is listed, pack.json is read as strict JSON.
import { PACK_DIR } from '../../src/pack/layout';
import { joinPath, type PackSource } from '../../src/pack/source';
import { findPackPath, indexArmor, indexEntries, normPath, readPackText, type ArmorSet, type FolderEntry } from '../../src/rules/items/folder';
import { zipFiles, type LoadedFile } from '../../src/rules/items/zip-files';
import { idProblem } from './boundary';

export type { LoadedFile };
export type FileMap = ReadonlyMap<string, LoadedFile>;

/** A picked or dropped file: its name, its path (folder picks keep the relative path), its bytes on demand. */
export interface OfferedFile {
  readonly name: string;
  readonly path: string;
  readonly read: () => Promise<Uint8Array>;
}

/** A load stops at its next checkpoint once a newer one replaced it. */
export function checkpoint(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('A newer load replaced this one', 'AbortError');
}

export const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

export const textOf = async (f: LoadedFile): Promise<string> => new TextDecoder().decode(await f.read());

/** Picked or dropped files as one map; a .zip is unfolded (its entries read lazily), later paths win. */
export async function offeredFiles(files: readonly OfferedFile[], signal: AbortSignal): Promise<Map<string, LoadedFile>> {
  const out = new Map<string, LoadedFile>();
  for (const f of files) {
    const path = normPath(f.path);
    if (/\.zip$/i.test(path)) {
      const bytes = await f.read();
      checkpoint(signal);
      for (const z of zipFiles(bytes)) out.set(z.path, z);
    } else {
      out.set(path, { path, size: 0, read: f.read });
    }
  }
  return out;
}

/** Every file under the opened folder's pack-src/, keyed "pack-src/<path>", read on demand. */
export async function packFolderFiles(source: PackSource, signal: AbortSignal): Promise<Map<string, LoadedFile>> {
  const out = new Map<string, LoadedFile>();
  const walk = async (dir: string): Promise<void> => {
    const entries = await source.list(dir);
    checkpoint(signal);
    if (!entries) return;
    for (const e of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
      const path = joinPath(dir, e.name);
      if (e.kind === 'directory') await walk(path);
      else out.set(path, { path, size: 0, read: () => source.readFile(path) });
    }
  };
  await walk(PACK_DIR);
  return out;
}

/** An entry left out of the list because its id cannot be used. */
export interface RefusedEntry {
  readonly key: string;
  readonly text: string;
}

export interface Indexed {
  readonly fileCount: number;
  readonly packPath: string | null;
  /** pack.json's text as read, byte for byte (the export rewrites one entry of it). */
  readonly packText: string | null;
  readonly pack: Readonly<Record<string, unknown>> | null;
  /** Why pack.json was refused (not JSON, or not an object at the root). */
  readonly packProblem: string | null;
  readonly entries: readonly FolderEntry[];
  readonly refused: readonly RefusedEntry[];
  readonly looseUndeclared: boolean;
  readonly armorSets: readonly ArmorSet[];
}

/** The index of a file map: its pack.json (strict JSON), entries with a usable id, armor sets. */
export async function indexFiles(files: FileMap, signal: AbortSignal): Promise<Indexed> {
  const paths = [...files.keys()];
  const packPath = findPackPath(paths);
  let packText: string | null = null;
  let pack: Readonly<Record<string, unknown>> | null = null;
  let packProblem: string | null = null;
  const packFile = packPath === null ? undefined : files.get(packPath);
  if (packFile) {
    packText = await textOf(packFile);
    checkpoint(signal);
    const read = readPackText(packText);
    if (read.ok) pack = read.pack;
    else packProblem = read.detail;
  }
  const index = indexEntries(paths, pack);
  const entries: FolderEntry[] = [];
  const refused: RefusedEntry[] = [];
  for (const e of index.entries) {
    const problem = idProblem(e.id);
    if (problem) refused.push({ key: e.key, text: `${e.category}/${e.id} : ${problem}` });
    else entries.push(e);
  }
  return { fileCount: files.size, packPath, packText, pack, packProblem, entries, refused, looseUndeclared: index.looseUndeclared, armorSets: indexArmor(paths) };
}

/** The entry opened first after a load: loose files, else the first folder with model.json, else the first with files. */
export function firstEntry(entries: readonly FolderEntry[]): FolderEntry | null {
  const withFiles = entries.filter((e) => e.dir != null);
  return entries.find((e) => e.loose) ?? withFiles.find((e) => e.hasModel) ?? withFiles[0] ?? entries[0] ?? null;
}
