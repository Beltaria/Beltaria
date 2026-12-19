import { entryNameProblem } from '../core/entry-name';

/**
 * Read access to the folder the user opened (Adapter pattern): the same four operations over a picked
 * directory handle or over an imported folder or zip held in memory.
 *
 * Paths are relative to the opened folder, segments joined by "/", '' for the folder itself.
 */
export interface PackSource {
  /** Shown to the user: the folder (or zip) name. */
  readonly name: string;
  /** Entries directly inside `path`, or undefined when `path` is not a directory. */
  list(path: string): Promise<readonly DirEntry[] | undefined>;
  /** Bytes of the file at `path`; throws a PackError when it is not a file. */
  readFile(path: string): Promise<Uint8Array>;
  /** Whether a file or directory exists at `path`. */
  exists(path: string): Promise<boolean>;
  /**
   * Resolves when the opened folder itself can still be read; rejects with a `root-unreadable` PackError
   * when it cannot (moved, deleted, drive unplugged). Inside the folder an absent entry is "missing";
   * the folder itself is never "missing", so callers ask this before concluding from absences.
   */
  checkRoot(): Promise<void>;
}

export interface DirEntry {
  readonly name: string;
  readonly kind: 'file' | 'directory';
}

export type PackErrorCode = 'bad-path' | 'not-found' | 'unreadable' | 'root-unreadable';

/** A failure reading the opened folder or an import, with the path concerned. */
export class PackError extends Error {
  readonly code: PackErrorCode;
  readonly path: string | undefined;

  constructor(code: PackErrorCode, message: string, path?: string) {
    super(path === undefined ? message : `${message} (path "${path}")`);
    this.name = 'PackError';
    this.code = code;
    this.path = path;
  }
}

/**
 * Validates an untrusted relative path (imported folder entry, zip entry name) and returns its segments.
 * A trailing "/" (a zip directory entry) is allowed; an absolute path, a backslash or a ".." segment is
 * refused with a PackError naming the path.
 */
export function parseRelativePath(path: string): readonly string[] {
  const problem = entryNameProblem(path);
  if (problem !== null) throw new PackError('bad-path', `Refused path: ${problem}`, path);
  return path.split('/').filter((s) => s !== '' && s !== '.');
}

export const joinPath = (...parts: readonly string[]): string => parts.filter((p) => p !== '').join('/');
