// Which characters each icon takes, and the memory file that keeps them stable from one build to the next.
// Pure: maps in, new maps out. Iteration is in sorted id order (UTF-16 code units), like the pack builder.
import { codePoint, FIRST, GLYPHS, GlyphRuleError, hex, isFree, LAST_FREE } from './glyph';

/** Name of the memory file inside the icon folder. */
export const CHARS_FILE = 'chars.json';

/** `cells` consecutive characters from `first`. */
export interface Run {
  readonly first: number;
  readonly cells: number;
}

/** Outcome of one allocation. Every map is in sorted id order. */
export interface Allocation {
  /** First character of each icon that got a place. */
  readonly firsts: ReadonlyMap<string, number>;
  /** The new memory: retired icons that kept their characters, then the decided ones over them. */
  readonly remembered: ReadonlyMap<string, Run>;
  /** The pack builder's notes, verbatim, in order. */
  readonly notes: readonly string[];
  /** The icon id each note is about, same index as `notes`. */
  readonly noteIds: readonly string[];
}

/** Ids in the pack builder's order: plain string comparison of UTF-16 code units. */
export function sortedIds(ids: Iterable<string>): string[] {
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function runFits(r: Run, taken: ReadonlySet<number>): boolean {
  if (!isFree(r.first, r.cells)) return false;
  for (let i = 0; i < r.cells; i++) if (taken.has(r.first + i)) return false;
  return true;
}

function runClaim(r: Run, taken: Set<number>): void {
  for (let i = 0; i < r.cells; i++) taken.add(r.first + i);
}

/** "U+F900" or "U+F900 sur 3 cases". */
export function runLabel(r: Run): string {
  return codePoint(r.first) + (r.cells > 1 ? ' sur ' + String(r.cells) + ' cases' : '');
}

function firstFree(taken: ReadonlySet<number>, cells: number): Run | null {
  for (let first = FIRST; first + cells - 1 <= LAST_FREE; first++) {
    const r = { first, cells };
    if (runFits(r, taken)) return r;
  }
  return null;
}

/**
 * Places every icon. Order of the passes: imposed characters (refused when taken or outside the area),
 * then remembered icons that still fit where they were (grown ones after the unchanged ones), then
 * retired icons keep their characters unless an imposed one took them, then the rest go to the first
 * free run from FIRST. `cells` gives each icon's width; `imposed` the character a descriptor forces;
 * `remembered` the previous memory.
 */
export function allocate(
  cells: ReadonlyMap<string, number>,
  imposed: ReadonlyMap<string, number>,
  remembered: ReadonlyMap<string, Run>,
): Allocation {
  const taken = new Set<number>();
  const decided = new Map<string, Run>();
  const notes: string[] = [];
  const noteIds: string[] = [];
  const refused = new Set<string>();
  const note = (id: string, text: string): void => {
    notes.push(text);
    noteIds.push(id);
  };
  const area = codePoint(FIRST) + '-' + codePoint(LAST_FREE);

  for (const id of sortedIds(imposed.keys())) {
    const r = { first: imposed.get(id) ?? 0, cells: cells.get(id) ?? 1 };
    if (!runFits(r, taken)) {
      refused.add(id);
      note(id, GLYPHS + '/' + id + ' : caractere impose ' + runLabel(r) + ' deja pris par une autre icone imposee, ou hors de ' + area + ' ; icone laissee de cote');
      continue;
    }
    runClaim(r, taken);
    decided.set(id, r);
  }

  const placing: string[] = [];
  const grown: string[] = [];
  const keepOrMove = (id: string, before: Run, count: number): void => {
    const r = { first: before.first, cells: count };
    if (runFits(r, taken)) {
      runClaim(r, taken);
      decided.set(id, r);
      return;
    }
    placing.push(id);
    note(id, GLYPHS + '/' + id + ' : ' + runLabel(before) + ' ne tient plus ' + String(count) + " case(s), deplacee - un prefixe qui cite l'ancien caractere est a refaire");
  };
  for (const id of sortedIds(cells.keys())) {
    if (decided.has(id) || refused.has(id)) continue;
    const before = remembered.get(id);
    const count = cells.get(id) ?? 1;
    if (before === undefined) {
      placing.push(id);
    } else if (!isFree(before.first, before.cells)) {
      placing.push(id);
      note(id, GLYPHS + '/' + id + ' : ' + runLabel(before) + ' hors de la zone des icones ' + area + ', deplacee');
    } else if (count > before.cells) {
      grown.push(id);
    } else {
      keepOrMove(id, before, count);
    }
  }
  for (const id of grown) {
    const before = remembered.get(id);
    if (before) keepOrMove(id, before, cells.get(id) ?? 1);
  }

  const retired = new Map<string, Run>();
  for (const id of sortedIds(remembered.keys())) {
    const r = remembered.get(id);
    if (!r || cells.has(id) || !isFree(r.first, r.cells)) continue;
    if (runFits(r, taken)) {
      runClaim(r, taken);
      retired.set(id, r);
    } else {
      note(id, GLYPHS + '/' + id + ' (retiree) : ' + runLabel(r) + ' repris par une icone imposee, oublie');
    }
  }

  for (const id of placing) {
    const count = cells.get(id) ?? 1;
    const r = firstFree(taken, count);
    if (r === null) {
      note(
        id,
        GLYPHS + '/' + id + ' : plus de ' + String(count) + ' caractere(s) libres consecutifs de ' + codePoint(FIRST) + ' a ' +
          codePoint(LAST_FREE) + ' ; icone laissee de cote. Retirer de ' + GLYPHS + '/' + CHARS_FILE +
          ' les icones disparues libere leurs caracteres',
      );
      continue;
    }
    runClaim(r, taken);
    decided.set(id, r);
    if (!remembered.has(id)) note(id, GLYPHS + '/' + id + ' : ' + runLabel(r) + ' attribue, retenu dans ' + GLYPHS + '/' + CHARS_FILE);
  }

  const firsts = new Map<string, number>();
  for (const id of sortedIds(decided.keys())) firsts.set(id, decided.get(id)?.first ?? 0);
  const merged = new Map<string, Run>([...retired, ...decided]);
  const memory = new Map<string, Run>();
  for (const id of sortedIds(merged.keys())) {
    const r = merged.get(id);
    if (r) memory.set(id, r);
  }
  return { firsts, remembered: memory, notes, noteIds };
}

function isJsonObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function own(o: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(o, key) ? o[key] : undefined;
}

/** Four hex digits, with or without a "U+" prefix (any case). Refuses anything else. */
export function parseHex(raw: unknown, what: string): number {
  if (typeof raw !== 'string') throw new GlyphRuleError(what + ' : chaine "F900" attendue');
  const hexText = raw.length >= 2 && raw.slice(0, 2).toUpperCase() === 'U+' ? raw.slice(2) : raw;
  if (!/^[0-9A-Fa-f]{4}$/.test(hexText)) {
    throw new GlyphRuleError(what + ' : ' + raw + ' ; quatre chiffres hexadecimaux attendus, de ' + hex(FIRST) + ' a ' + hex(LAST_FREE));
  }
  return parseInt(hexText, 16);
}

/** parseHex, then the character must be free for a one-cell icon. */
export function parseChar(raw: unknown, what: string): number {
  const c = parseHex(raw, what);
  if (!isFree(c, 1)) {
    throw new GlyphRuleError(
      what + ' : ' + codePoint(c) + ' hors de ' + codePoint(FIRST) + '-' + codePoint(LAST_FREE) + ' ; U+FAFE et U+FAFF sont reserves',
    );
  }
  return c;
}

/**
 * Reads the memory file. Null (no file) is an empty memory. Strict JSON only (stricter than the
 * builder's lenient reader). A decimal cell count is truncated, like the builder's integer read.
 */
export function readChars(text: string | null): Map<string, Run> {
  const remembered = new Map<string, Run>();
  if (text === null) return remembered;
  const what = GLYPHS + '/' + CHARS_FILE;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new GlyphRuleError(what + ' : JSON invalide : ' + (e instanceof Error ? e.message : String(e)));
  }
  if (!isJsonObject(parsed)) throw new GlyphRuleError(what + ' : objet attendu a la racine');
  for (const key of Object.keys(parsed)) {
    const at = what + ' : ' + key;
    const value = own(parsed, key);
    if (!isJsonObject(value)) throw new GlyphRuleError(at + ' : { "char": "F900", "cells": 1 } attendu');
    const first = parseHex(own(value, 'char'), at + '.char');
    const count = own(value, 'cells');
    if (typeof count !== 'number' || !(Math.trunc(count) >= 1)) throw new GlyphRuleError(at + '.cells : entier positif attendu');
    remembered.set(key, { first, cells: Math.trunc(count) });
  }
  return remembered;
}

/** The memory file: sorted, one icon per line. Keys are written as they are (not JSON-escaped), like the builder. */
export function writeChars(remembered: ReadonlyMap<string, Run>): string {
  const keys = sortedIds(remembered.keys());
  let json = '{\n';
  keys.forEach((k, i) => {
    const r = remembered.get(k) ?? { first: 0, cells: 0 };
    json += '  "' + k + '": { "char": "' + hex(r.first) + '", "cells": ' + String(r.cells) + ' }' + (i + 1 < keys.length ? ',\n' : '\n');
  });
  return json + '}\n';
}

/** Same ids with the same runs. */
export function sameRuns(a: ReadonlyMap<string, Run>, b: ReadonlyMap<string, Run>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, r] of a) {
    const o = b.get(k);
    if (o?.first !== r.first || o.cells !== r.cells) return false;
  }
  return true;
}
