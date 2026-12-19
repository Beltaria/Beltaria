// Targeted edits of ores.yml that keep the rest of the text: comments, key order, list style and
// line breaks (LF or CRLF). Every function takes text and returns new text.
import { findNode, indexLines, type LineIndex, type LineNode, type PathPart } from './lines';
import { JDouble, hasOwn, isMap, isNum, javaDouble, numOf, toText } from './values';
import { load } from './yaml';

const RESERVED = /^(?:yes|no|true|false|on|off|null|~|y|n)$/i;

/** A scalar as YAML text: plain when it is a safe identifier, JSON-quoted otherwise. */
export function scalarText(v: unknown): string {
  if (v instanceof JDouble) return javaDouble(v.v);
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v === null || v === undefined) return '~';
  const s = toText(v);
  if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(s) && !RESERVED.test(s)) return s;
  return JSON.stringify(s);
}

/** A value in YAML flow style: "[a, b]", "{ k: v }", "{}". */
export function flowText(v: unknown): string {
  if (Array.isArray(v)) return '[' + (v as unknown[]).map(flowText).join(', ') + ']';
  if (isMap(v)) {
    const k = Object.keys(v);
    return k.length ? '{ ' + k.map((x) => scalarText(x) + ': ' + flowText(v[x])).join(', ') + ' }' : '{}';
  }
  return scalarText(v);
}

/** A mapping in YAML block style, one key per line; empty maps and lists stay inline. */
export function blockLines(obj: Readonly<Record<string, unknown>>, indent: number): string[] {
  const pad = ' '.repeat(indent);
  const out: string[] = [];
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (isMap(v) && Object.keys(v).length) {
      out.push(pad + scalarText(k) + ':');
      out.push(...blockLines(v, indent + 2));
    } else out.push(pad + scalarText(k) + ': ' + flowText(v));
  }
  return out;
}

/** Structural equality of YAML values; integers and decimals compare by value. */
export function deepEq(a: unknown, b: unknown): boolean {
  if (isNum(a) && isNum(b)) return Object.is(numOf(a), numOf(b)) || numOf(a) === numOf(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    const bb = b as unknown[];
    return a.length === bb.length && (a as unknown[]).every((x, i) => deepEq(x, bb[i]));
  }
  if (isMap(a) || isMap(b)) {
    if (!isMap(a) || !isMap(b)) return false;
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => hasOwn(b, k) && deepEq(a[k], b[k]));
  }
  return a === b;
}

/** Thrown when an edit cannot be placed in the text (anchor, alias or flow-style parent). */
export class EditError extends Error {
  constructor(message: string, readonly path: readonly PathPart[]) {
    super(message);
    this.name = 'EditError';
  }
}

const join = (lines: readonly string[], idx: LineIndex): string => lines.join(idx.nl);

function childIndent(idx: LineIndex, node: LineNode): number {
  const kid = idx.nodes.find((n) => n.line > node.line && n.line <= node.end && n.indent > node.indent);
  return kid ? kid.indent : node.indent + 2;
}

function mustFind(idx: LineIndex, path: readonly PathPart[], what: string): LineNode {
  const n = findNode(idx, path);
  if (!n) throw new EditError(what + path.join('.'), path);
  return n;
}

/** Original spacing and comment after the value, to keep on the rewritten line. */
const tail = (raw: string, n: LineNode): string => (n.inline ? raw.slice(n.ve) : raw.slice(n.colon));

function replaceValue(text: string, path: readonly PathPart[], valueText: string): string {
  const idx = indexLines(text);
  const n = mustFind(idx, path, 'clé introuvable : ');
  const lines = idx.lines.slice();
  const raw = lines[n.line] ?? '';
  const comment = tail(raw, n);
  lines[n.line] = raw.slice(0, n.colon) + ' ' + valueText + (comment.trim() ? comment : '');
  if (n.end > n.line) lines.splice(n.line + 1, n.end - n.line);
  return join(lines, idx);
}

function replaceWithBlock(text: string, path: readonly PathPart[], obj: Readonly<Record<string, unknown>>): string {
  const idx = indexLines(text);
  const n = mustFind(idx, path, 'clé introuvable : ');
  const lines = idx.lines.slice();
  const raw = lines[n.line] ?? '';
  const comment = tail(raw, n);
  const ind = n.end > n.line && !n.inline ? childIndent(idx, n) : n.indent + 2;
  lines.splice(n.line, n.end - n.line + 1, raw.slice(0, n.colon) + (comment.trim() ? comment : ''), ...blockLines(obj, ind));
  return join(lines, idx);
}

function removeKey(text: string, path: readonly PathPart[]): string {
  const idx = indexLines(text);
  const n = findNode(idx, path);
  if (!n) return text;
  const lines = idx.lines.slice();
  lines.splice(n.line, n.end - n.line + 1);
  return join(lines, idx);
}

/** Adds `key` to the block at `parentPath`, right after `afterKey` when present, else at the block's end. */
function insertKey(text: string, parentPath: readonly PathPart[], key: string, value: unknown, afterKey: string | null): string {
  const idx = indexLines(text);
  const parent = mustFind(idx, parentPath, 'bloc introuvable : ');
  const ind = childIndent(idx, parent);
  const pad = ' '.repeat(ind);
  const added = isMap(value) && Object.keys(value).length ? [pad + scalarText(key) + ':', ...blockLines(value, ind + 2)] : [pad + scalarText(key) + ': ' + flowText(value)];
  const after = afterKey != null ? findNode(idx, parentPath.concat([afterKey])) : null;
  const lines = idx.lines.slice();
  lines.splice((after ? after.end : parent.end) + 1, 0, ...added);
  return join(lines, idx);
}

/**
 * Writes `newV` at `path`, touching only the lines that change: an unchanged value keeps its
 * text, its comments and its style (inline or block list).
 */
export function applyValue(text: string, path: readonly PathPart[], oldV: unknown, newV: unknown): string {
  if (deepEq(oldV, newV)) return text;
  const idx = indexLines(text);
  const n = findNode(idx, path);
  if (!n) throw new EditError('clé introuvable dans le texte : ' + path.join('.') + ' (ancre ou alias YAML ?)', path);
  const blockNode = !n.inline && n.end > n.line;
  if (isMap(oldV) && isMap(newV) && blockNode && Object.keys(newV).length) {
    let t = text;
    for (const k of Object.keys(oldV).filter((key) => !hasOwn(newV, key))) t = removeKey(t, path.concat([k]));
    let prev: string | null = null; // an added key goes after the one before it in newV
    for (const k of Object.keys(newV)) {
      if (hasOwn(oldV, k)) t = applyValue(t, path.concat([k]), oldV[k], newV[k]);
      else t = insertKey(t, path, k, newV[k], prev);
      prev = k;
    }
    return t;
  }
  if (isMap(newV) && Object.keys(newV).length) return replaceWithBlock(text, path, newV);
  return replaceValue(text, path, flowText(newV));
}

/** Replaces entry `id` with `raw` (or appends it at the end of the file); the rest is kept. */
export function setOre(text: string, id: string, raw: unknown): string {
  const loaded = load(text);
  const data = loaded.kind === 'ok' ? loaded.data : {};
  const idx = indexLines(text);
  if (hasOwn(data, id) && findNode(idx, [id])) return applyValue(text, [id], data[id], raw);
  return appendOre(text, id, raw);
}

/** Appends entry `id` at the end of the file, after one blank line. */
export function appendOre(text: string | null | undefined, id: string, raw: unknown): string {
  const src = text ?? '';
  const nl = /\r\n/.test(src) ? '\r\n' : '\n';
  let t = src;
  const body = isMap(raw) && Object.keys(raw).length ? [scalarText(id) + ':', ...blockLines(raw, 2)] : [scalarText(id) + ': {}'];
  if (t && !/\r?\n$/.test(t)) t += nl;
  if (t.trim()) t += nl;
  return t + body.join(nl) + nl;
}

export const removeOre = (text: string, id: string): string => removeKey(text, [id]);

/** Renames entry `id` in place; its body and comments stay. */
export function renameOre(text: string, id: string, newId: string): string {
  const idx = indexLines(text);
  const n = findNode(idx, [id]);
  if (!n) throw new EditError('minerai introuvable : ' + id, [id]);
  const lines = idx.lines.slice();
  const raw = lines[n.line] ?? '';
  lines[n.line] = raw.slice(0, n.indent) + scalarText(newId) + raw.slice(n.colon === undefined ? 0 : n.colon - 1);
  return join(lines, idx);
}

/** The entry's lines as written (inner comments included); '' when absent. */
export function entryText(text: string, id: string): string {
  const idx = indexLines(text);
  const n = findNode(idx, [id]);
  if (!n) return '';
  return idx.lines.slice(n.line, n.end + 1).join(idx.nl);
}

/** Raw parsed data of an entry; null when absent or unreadable. */
export function rawOre(text: string, id: string): unknown {
  const l = load(text);
  if (l.kind !== 'ok' || !hasOwn(l.data, id)) return null;
  return l.data[id];
}

/** Top-level keys in parse order; [] when the text does not load. */
export function rawIds(text: string): string[] {
  const l = load(text);
  return l.kind === 'ok' ? Object.keys(l.data) : [];
}

/** Lines removed and added between two texts (longest common subsequence; capped at 4e6 cells). */
export function changedLines(a: string, b: string): { removed: number; added: number } {
  const x = a.split(/\r?\n/);
  const y = b.split(/\r?\n/);
  const n = x.length;
  const m = y.length;
  if (n * m > 4e6) return { removed: n, added: m };
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i] as Uint16Array;
    const below = dp[i + 1] as Uint16Array;
    for (let j = m - 1; j >= 0; j--) row[j] = x[i] === y[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0);
  }
  const common = dp[0]?.[0] ?? 0;
  return { removed: n - common, added: m - common };
}
