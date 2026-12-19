// A dropped .zip unfolded into loaded files, through the shared untrusted-zip reader (bounds and CRC
// checked). Same filtering as the legacy loader: directory entries and macOS resource forks are skipped;
// names are normalised like any loaded path.
import { extractZipEntry, indexZip, type ExtractOptions } from '../../core/zip-read';
import { normPath } from './folder';

export interface LoadedFile {
  readonly path: string;
  readonly size: number;
  /** Reads (and checks) the file's bytes on demand. */
  readonly read: () => Promise<Uint8Array>;
}

/** The files of a zip, read lazily. Throws the reader's ZipError on a corrupt central directory. */
export function zipFiles(bytes: Uint8Array, options?: ExtractOptions): LoadedFile[] {
  const index = indexZip(bytes);
  const out: LoadedFile[] = [];
  for (const entry of index.values()) {
    if (entry.isDirectory || entry.name.endsWith('/') || entry.name.startsWith('__MACOSX/')) continue;
    out.push({ path: normPath(entry.name), size: entry.size, read: () => extractZipEntry(bytes, entry, options) });
  }
  return out;
}
