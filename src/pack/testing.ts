// Test helpers: synthetic project trees. Imported by tests only, never by the application.
import { createMemorySource } from './memory-source';
import type { PackSource } from './source';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A source over `paths` (file paths, or directory paths ending in "/"), each file holding its own path. */
export function treeSource(paths: readonly string[], name = 'BeltariaContent'): PackSource {
  return createMemorySource(
    name,
    paths.map((path) => ({ path, read: () => Promise.resolve(bytes(path)) })),
  );
}

/** The smallest accepted project: the marker and the four yml files. */
export const PROJECT_BASE = [
  'pack-src/pack.json',
  'src/main/resources/config.yml',
  'src/main/resources/items.yml',
  'src/main/resources/lang.yml',
  'src/main/resources/ores.yml',
] as const;

/** Wraps a source so that each listing comes back in the order `reorder` gives. */
export function reordered(source: PackSource, reorder: <T>(items: readonly T[]) => T[]): PackSource {
  return {
    name: source.name,
    list: async (path) => {
      const entries = await source.list(path);
      return entries && reorder(entries);
    },
    readFile: (path) => source.readFile(path),
    exists: (path) => source.exists(path),
    checkRoot: () => source.checkRoot(),
  };
}

/** Wraps a source so that every call waits for `delay()` first (a slow disk). */
export function slowed(source: PackSource, delay: () => Promise<void>): PackSource {
  return {
    name: source.name,
    list: async (path) => { await delay(); return source.list(path); },
    readFile: async (path) => { await delay(); return source.readFile(path); },
    exists: async (path) => { await delay(); return source.exists(path); },
    checkRoot: async () => { await delay(); return source.checkRoot(); },
  };
}
