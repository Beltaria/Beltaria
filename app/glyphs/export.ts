// The icon export: one zip with glyphs/<id>/texture.png per placed icon (original bytes) and, when asked,
// glyphs/chars.json as the pack builder would write it. Nothing else (no generated font file).
import { writeZip, type ZipInputEntry } from '../../src/core/zip-write';
import type { Assembly } from '../../src/rules/glyphs/assemble';
import { CHARS_FILE } from '../../src/rules/glyphs/chars';
import { GLYPHS, TEXTURE_FILE } from '../../src/rules/glyphs/glyph';
import { exportEntryNames } from '../../src/rules/glyphs/report';
import type { Workspace } from './workspace';

export const EXPORT_FILE_NAME = 'glyphs.zip';
const CHARS_ENTRY = GLYPHS + '/' + CHARS_FILE;

/** The archive entries, sorted as the rules list them. */
export function exportEntries(ws: Workspace, result: Assembly, withChars: boolean): ZipInputEntry[] {
  const byId = new Map(ws.icons.map((e) => [e.id, e]));
  return exportEntryNames(result, byId.keys(), withChars).map((name) => {
    if (name === CHARS_ENTRY) {
      const text = result.charsOut ?? '';
      // Invariant kept by the boundary (unsafe keys are refused at load): never ship a memory file that cannot be read back.
      try {
        JSON.parse(text);
      } catch {
        throw new Error('Export refusé : chars.json produit illisible.');
      }
      return { name, data: new TextEncoder().encode(text) };
    }
    const id = name.slice(GLYPHS.length + 1, name.length - TEXTURE_FILE.length - 1);
    const entry = byId.get(id);
    if (!entry) throw new Error('Export : icône « ' + id + ' » introuvable');
    return { name, data: entry.bytes };
  });
}

/** The zip bytes; throws (in French) when there is nothing to export. */
export function buildExportZip(ws: Workspace, result: Assembly, withChars: boolean): Uint8Array {
  const entries = exportEntries(ws, result, withChars);
  if (entries.length === 0) throw new Error('Rien à exporter : aucune icône valide.');
  return writeZip(entries);
}
