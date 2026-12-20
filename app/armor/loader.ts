// Reads one armour set from what the user offers (loose files, a dropped folder, zips) or from the opened
// pack folder. Paths, names and bytes are untrusted: paths only place a file (locateArmorSet), archives go
// through the checked zip reader, and images through the injected decoder, so this module runs without a
// browser in the unit tests. Every await is followed by a checkpoint: a replaced load stops there.
import { extractZipEntry, indexZip } from '../../src/core/zip-read';
import { PACK_DIR } from '../../src/pack/layout';
import { joinPath, type PackSource } from '../../src/pack/source';
import { fallbackSetId, locateArmorSet, normalisePath, PIECES } from '../../src/rules/armor/armor-set';
import type { Pixels } from '../../src/rules/fusion/palette';
import { checkpoint, isAbort, type OfferedFile } from '../glyphs/loader';

export type Decode = (bytes: Uint8Array) => Promise<Pixels>;

/** One file of armor/<set>/: its original bytes (exported as is), its pixels when it decodes, its label. */
export interface SetFile {
  readonly bytes: Uint8Array;
  readonly image: Pixels | null;
  readonly label: string;
}

export interface LoadedSet {
  readonly setId: string;
  readonly files: ReadonlyMap<string, SetFile>;
  /** Piece -> bytes of items/<set>_<piece>/texture.png. */
  readonly itemIcons: ReadonlyMap<string, Uint8Array>;
  readonly otherSets: readonly string[];
}

interface Entry {
  readonly path: string;
  readonly read: () => Promise<Uint8Array>;
}

const isZip = (name: string): boolean => /\.zip$/i.test(name);

async function decodeOrNull(name: string, bytes: Uint8Array, decode: Decode, signal: AbortSignal): Promise<Pixels | null> {
  if (!/\.png$/i.test(name)) return null;
  try {
    const image = await decode(bytes);
    checkpoint(signal);
    return image;
  } catch (e) {
    // A replaced load stops; an unreadable image stays in the set without pixels, as on the old page.
    if (isAbort(e)) throw e;
    checkpoint(signal);
    return null;
  }
}

async function readEntries(byPath: ReadonlyMap<string, Entry>, fallbackId: string, decode: Decode, signal: AbortSignal): Promise<LoadedSet> {
  const found = locateArmorSet([...byPath.keys()], fallbackId);
  const files = new Map<string, SetFile>();
  for (const [name, path] of found.files) {
    const entry = byPath.get(path);
    if (!entry) continue;
    const bytes = await entry.read();
    checkpoint(signal);
    files.set(name, { bytes, image: await decodeOrNull(name, bytes, decode, signal), label: `armor/${found.setId}/${name}` });
  }
  const itemIcons = new Map<string, Uint8Array>();
  for (const [piece, path] of found.itemIcons) {
    const entry = byPath.get(path);
    if (!entry) continue;
    itemIcons.set(piece, await entry.read());
    checkpoint(signal);
  }
  return { setId: found.setId, files, itemIcons, otherSets: found.otherSets };
}

/**
 * A set from picked or dropped files: zips are expanded, the set id falls back to the first zip's name
 * (lower-cased, without .zip), else to the typed id. Zip errors come out in the zip reader's words.
 */
export async function readOfferedSet(offered: readonly OfferedFile[], typedId: string, decode: Decode, signal: AbortSignal): Promise<LoadedSet> {
  const byPath = new Map<string, Entry>();
  for (const f of offered) {
    if (isZip(f.name)) {
      const bytes = await f.read();
      checkpoint(signal);
      for (const entry of indexZip(bytes).values()) {
        if (entry.name.endsWith('/')) continue;
        byPath.set(normalisePath(entry.name), { path: entry.name, read: () => extractZipEntry(bytes, entry) });
      }
    } else {
      byPath.set(normalisePath(f.path), f);
    }
  }
  const zip = offered.find((f) => isZip(f.name));
  return readEntries(byPath, fallbackSetId(zip?.name, typedId), decode, signal);
}

export const ARMOR_DIR = joinPath(PACK_DIR, 'armor');
const ITEMS_DIR = joinPath(PACK_DIR, 'items');

/** The set folders of the opened pack (pack-src/armor/<id>/), sorted. */
export async function listPackSets(source: PackSource, signal: AbortSignal): Promise<string[]> {
  const entries = await source.list(ARMOR_DIR);
  checkpoint(signal);
  return (entries ?? []).filter((e) => e.kind === 'directory').map((e) => e.name).sort();
}

/** One set of the opened pack: the files of pack-src/armor/<id>/ and its items/<id>_<piece>/texture.png. */
export async function readPackSet(source: PackSource, setId: string, decode: Decode, signal: AbortSignal): Promise<LoadedSet> {
  const dir = joinPath(ARMOR_DIR, setId);
  const entries = await source.list(dir);
  checkpoint(signal);
  const byPath = new Map<string, Entry>();
  for (const e of entries ?? []) {
    if (e.kind !== 'file') continue;
    const path = joinPath(dir, e.name);
    byPath.set(path, { path, read: () => source.readFile(path) });
  }
  for (const piece of PIECES) {
    const path = joinPath(ITEMS_DIR, `${setId}_${piece}`, 'texture.png');
    const present = await source.exists(path);
    checkpoint(signal);
    if (present) byPath.set(path, { path, read: () => source.readFile(path) });
  }
  return readEntries(byPath, setId, decode, signal);
}
