// What the screen hands out: the entry as a snippet to paste, and the whole pack.json with only that
// entry rewritten (the rest of the file byte for byte, as the legacy page did). Both are refused, in
// French, when the entry holds a number pack.json cannot hold (the shared float writer would print
// "Infinity" or "NaN", which no JSON reader accepts). Pure.
import type { JsonObject } from '../../src/rules/items/common';
import { entrySnippet, replaceEntry } from '../../src/rules/items/json-text';
import { numberProblem } from './boundary';

export type Output = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly error: string };

/** The download's file name, as the legacy page named it. */
export const PACK_FILE_NAME = 'pack.json';

const nlOf = (packText: string | null): string => (packText?.includes('\r\n') ? '\r\n' : '\n');

function refusal(category: string, id: string, entry: JsonObject): string | null {
  const bad = numberProblem(entry, `${category}.${id}`);
  return bad === null ? null : `Export refusé : ${bad}`;
}

/** The entry, ready to paste into its section. */
export function snippetOutput(category: string, id: string, entry: JsonObject, packText: string | null): Output {
  const bad = refusal(category, id, entry);
  if (bad !== null) return { ok: false, error: bad };
  return { ok: true, text: entrySnippet(id, entry, nlOf(packText)) };
}

/** The whole pack.json with this entry rewritten; null when no readable pack.json is loaded. */
export function packOutput(category: string, id: string, entry: JsonObject, packText: string | null, packReadable: boolean): Output | null {
  if (packText === null || !packReadable) return null;
  const bad = refusal(category, id, entry);
  if (bad !== null) return { ok: false, error: bad };
  return { ok: true, text: replaceEntry(packText, category, id, entry) };
}
