import { extractZipEntry, indexZip } from '../core/zip-read';
import { isReadPath, PACK_MARKER } from './layout';
import { joinPath, PackError, parseRelativePath, type DirEntry, type PackSource } from './source';

/** One imported file: its relative path (untrusted) and how to read its bytes, on demand. */
export interface ImportedFile {
  readonly path: string;
  readonly read: () => Promise<Uint8Array>;
}

/**
 * In-memory PackSource over imported files. Every path is validated first: one refused path refuses the
 * whole import, before anything is kept. Only the paths the Studio reads are kept (see `isReadPath`);
 * bytes are read lazily, when a file is asked for.
 */
export function createMemorySource(name: string, files: Iterable<ImportedFile>): PackSource {
  const parsed = [...files].map((f) => ({ segments: parseRelativePath(f.path), isDir: f.path.endsWith('/'), read: f.read }));
  const readers = new Map<string, () => Promise<Uint8Array>>();
  const dirs = new Map<string, Map<string, DirEntry['kind']>>([['', new Map()]]);

  const addDir = (segments: readonly string[]): void => {
    for (let i = 0; i < segments.length; i++) {
      const parent = joinPath(...segments.slice(0, i));
      const child = segments[i] ?? '';
      const parentEntries = dirs.get(parent) ?? new Map<string, DirEntry['kind']>();
      dirs.set(parent, parentEntries);
      if (parentEntries.get(child) === 'file') throw new PackError('bad-path', 'A file and a folder share this path', joinPath(parent, child));
      parentEntries.set(child, 'directory');
      const path = joinPath(...segments.slice(0, i + 1));
      if (!dirs.has(path)) dirs.set(path, new Map());
    }
  };

  for (const { segments, isDir, read } of parsed) {
    const path = joinPath(...segments);
    if (path === '' || !isReadPath(path + (isDir ? '/' : ''))) continue;
    if (isDir) {
      addDir(segments);
      continue;
    }
    if (readers.has(path) || dirs.has(path)) throw new PackError('bad-path', 'Two imported entries share this path', path);
    addDir(segments.slice(0, -1));
    const parent = joinPath(...segments.slice(0, -1));
    dirs.get(parent)?.set(segments.at(-1) ?? '', 'file');
    readers.set(path, read);
  }

  return {
    name,
    list: (path) => {
      const entries = dirs.get(path);
      return Promise.resolve(entries && [...entries].map(([n, kind]) => ({ name: n, kind })));
    },
    readFile: async (path) => {
      const read = readers.get(path);
      if (!read) throw new PackError('not-found', 'No such file in the import', path);
      return read();
    },
    exists: (path) => Promise.resolve(readers.has(path) || dirs.has(path)),
    // Held in memory: it cannot vanish.
    checkRoot: () => Promise.resolve(),
  };
}

/**
 * Source over the files of `<input type="file" webkitdirectory>`: their relative paths start with the
 * picked folder's name, which becomes the source name and is stripped.
 */
export function sourceFromFolderFiles(files: readonly ImportedFile[]): PackSource {
  const first = files[0];
  if (!first) throw new PackError('unreadable', 'The imported folder is empty');
  const root = parseRelativePath(first.path)[0] ?? '';
  const prefix = `${root}/`;
  return createMemorySource(
    root,
    files.map((f) => {
      parseRelativePath(f.path);
      if (!f.path.startsWith(prefix)) throw new PackError('bad-path', `Imported file outside the folder "${root}"`, f.path);
      return { path: f.path.slice(prefix.length), read: f.read };
    }),
  );
}

/**
 * Source over a zip (untrusted bytes, see core/zip-read). The archive may hold the project at its top
 * level, or inside one single top folder, which is then stripped and gives the source its name.
 * Throws ZipError on a corrupt archive and PackError on a refused entry name.
 */
export function sourceFromZip(fileName: string, bytes: Uint8Array): PackSource {
  const entries = [...indexZip(bytes).values()];
  for (const e of entries) parseRelativePath(e.name);
  const names = entries.map((e) => e.name);
  const tops = new Set(names.map((n) => n.split('/')[0] ?? ''));
  const [top] = tops;
  const stripTop = !names.includes(PACK_MARKER) && tops.size === 1 && top !== undefined && names.every((n) => n.includes('/'));
  const prefix = stripTop ? `${top}/` : '';
  const name = stripTop ? top : fileName.replace(/\.zip$/i, '');
  return createMemorySource(
    name,
    entries
      .filter((e) => e.name !== prefix)
      .map((e) => ({ path: e.name.slice(prefix.length), read: () => extractZipEntry(bytes, e) })),
  );
}
