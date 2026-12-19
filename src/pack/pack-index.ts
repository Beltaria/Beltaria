import { CONTENT_TYPES, PACK_DIR, YML_FILES, type ContentFolder } from './layout';
import { joinPath, type PackSource } from './source';

/** What the index measured, and only that. */
export interface PackIndex {
  /** Count per content folder; a missing folder counts 0 and is listed in `missingFolders`. */
  readonly counts: Readonly<Record<ContentFolder, number>>;
  /** Content folders absent from `pack-src/`, in table order. */
  readonly missingFolders: readonly ContentFolder[];
  /** The yml files (paths relative to the project root) that were not found. */
  readonly missingFiles: readonly string[];
}

export interface IndexProgress {
  /** Entry folders read so far, out of `total` (known once the content folders are listed). */
  readonly done: number;
  readonly total: number;
}

export interface IndexOptions {
  /** Stops the indexing: it then rejects with the signal's reason. */
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: IndexProgress) => void;
  /** Progress is reported, and `pause` awaited, every `step` entry folders. Default 32. */
  readonly step?: number;
  /** Gives the event loop a turn, so rendering and input go on while an in-memory source is read. */
  readonly pause?: () => Promise<void>;
}

const nextTask = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

/**
 * Counts each content type of the pack (rules in layout.ts) and notes what is missing. Reads only the
 * content folders under `pack-src/`, their direct subfolders, and the four yml paths: never the rest of
 * the project. The listing order of the source does not change the result.
 */
export async function indexPack(source: PackSource, options: IndexOptions = {}): Promise<PackIndex> {
  const { signal, onProgress, step = 32, pause = nextTask } = options;
  const checkpoint = (): void => { signal?.throwIfAborted(); };

  const missingFiles: string[] = [];
  for (const file of YML_FILES) {
    if (!(await source.exists(file))) missingFiles.push(file);
    checkpoint();
  }

  const listed: { folder: ContentFolder; dirs: string[] }[] = [];
  const missingFolders: ContentFolder[] = [];
  for (const type of CONTENT_TYPES) {
    const entries = await source.list(joinPath(PACK_DIR, type.folder));
    checkpoint();
    if (entries === undefined) {
      missingFolders.push(type.folder);
      continue;
    }
    listed.push({ folder: type.folder, dirs: entries.filter((e) => e.kind === 'directory').map((e) => e.name) });
  }

  const total = listed.reduce((n, l) => n + l.dirs.length, 0);
  let done = 0;
  onProgress?.({ done, total });
  const counts = Object.fromEntries(CONTENT_TYPES.map((t) => [t.folder, 0])) as Record<ContentFolder, number>;
  for (const { folder, dirs } of listed) {
    const rule = CONTENT_TYPES.find((t) => t.folder === folder)?.count;
    if (!rule) throw new Error(`No counting rule for ${folder}`);
    for (const dir of dirs) {
      const entries = (await source.list(joinPath(PACK_DIR, folder, dir))) ?? [];
      checkpoint();
      counts[folder] += rule(dir, new Set(entries.filter((e) => e.kind === 'file').map((e) => e.name)));
      done++;
      if (done % step === 0) {
        onProgress?.({ done, total });
        await pause();
        checkpoint();
      }
    }
  }
  onProgress?.({ done, total });
  return { counts, missingFolders, missingFiles };
}
