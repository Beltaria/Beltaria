// The entry zip of the texture pages and of the armour page: STORE, UTF-8 names, one timestamp.
// The bytes come from the shared writer in src/core; this module only keeps the pages' French
// messages for the checks a user can trigger (nothing to zip, a bad path, a duplicate), run first.
import { entryNameProblem } from '../../core/entry-name';
import { DEFAULT_ZIP_TIMESTAMP, writeZip, type DosTimestamp } from '../../core/zip-write';

export interface PageZipEntry {
  readonly name: string;
  /** Bytes as is, or text written as UTF-8 (the .mcmeta). */
  readonly data: Uint8Array | string;
}

export class PageZipError extends Error {
  override readonly name = 'PageZipError';
}

/**
 * Builds the archive. Fails before any output, in the page's order: empty list, then per entry an
 * unsafe path (empty, leading "/", backslash, ".." segment) or a name already seen.
 */
export function pageZip(entries: readonly PageZipEntry[], timestamp: DosTimestamp = DEFAULT_ZIP_TIMESTAMP): Uint8Array {
  if (entries.length === 0) throw new PageZipError('Rien à mettre dans le zip.');
  const seen = new Set<string>();
  const enc = new TextEncoder();
  const prepared = entries.map((e) => {
    if (entryNameProblem(e.name) !== null) throw new PageZipError('Chemin de fichier invalide dans le zip : « ' + e.name + ' ».');
    if (seen.has(e.name)) throw new PageZipError('Fichier en double dans le zip : ' + e.name);
    seen.add(e.name);
    return { name: e.name, data: typeof e.data === 'string' ? enc.encode(e.data) : e.data };
  });
  return writeZip(prepared, timestamp);
}

/** The two files of a texture entry, under `<category>/<id>/`, and the archive's download name. */
export function textureEntryZip(
  cat: string,
  id: string,
  bcName: string,
  png: Uint8Array,
  mcmetaText: string,
): { readonly fileName: string; readonly entries: readonly PageZipEntry[] } {
  return {
    fileName: `${id}.zip`,
    entries: [
      { name: `${cat}/${id}/${bcName}`, data: png },
      { name: `${cat}/${id}/${bcName}.mcmeta`, data: mcmetaText },
    ],
  };
}
