// What the plugin would make of the open entry with its current settings: the shared build rules, plus
// the pack-level refusals (a faulty ores section refuses the whole pack) and the "files not loaded" case.
// Pure: same inputs, same result.
import { buildEntry, type BuildResult } from '../../src/rules/items/build-entry';
import type { JsonObject, Problem } from '../../src/rules/items/common';
import { buildOreEntry, oreHost, orePackProblems } from '../../src/rules/items/ores';
import type { Indexed } from './files';
import type { Selection } from './selection';

export interface Computed {
  readonly build: BuildResult;
  /** The entry's files are not loaded and nothing but pack.json refuses it: nothing can be concluded. */
  readonly notLoaded: boolean;
}

function foldersOf(pack: Readonly<Record<string, unknown>> | null): Readonly<Record<string, unknown>> | null {
  if (!pack) return null;
  const f = pack.folders;
  return f !== null && typeof f === 'object' && !Array.isArray(f) ? (f as Readonly<Record<string, unknown>>) : {};
}

export function compute(indexed: Indexed, sel: Selection, entry: JsonObject): Computed {
  const folders = foldersOf(indexed.pack);
  const ore = sel.category === 'ores';
  const base = ore
    ? buildOreEntry({ id: sel.id, entry, declared: sel.declared, folders, files: sel.dir == null && !sel.loose ? null : sel.names })
    : buildEntry({ category: sel.category, id: sel.id, entry, folders, modelText: sel.modelText, files: sel.names });
  // An unknown host is refused before any file is read.
  let packLevel = ore && !oreHost(sel.id);
  let build = base;
  if (indexed.pack) {
    const whole: Problem[] = orePackProblems(indexed.pack, ore ? sel.id : null);
    if (whole.length) {
      build = { ...base, ok: false, errors: [...whole, ...base.errors] };
      packLevel = true;
    }
  }
  return { build, notLoaded: sel.dir == null && !sel.loose && !packLevel };
}
