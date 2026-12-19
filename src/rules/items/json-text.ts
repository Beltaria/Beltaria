// Text written to files: numbers as the plugin's JSON writer prints Java floats, and pack.json edits
// that keep every other byte of the file (neighbour keys, entries, spacing, line endings).
import { fail, has, isObj, jsonText } from './common';

const f = Math.fround;

/** 1.0E-4, the way Java prints scientific notation. */
function javaSci(n: number): string {
  const parts = n.toExponential().split('e');
  const m = parts[0] ?? '';
  // Infinity has no exponent part: the legacy writer prints "Infinity.0ENaN"; kept as is.
  const e = parts.length > 1 ? Number(parts[1]) : NaN;
  return (m.includes('.') ? m : m + '.0') + 'E' + String(e);
}

/** A number as the plugin writes a Java float: shortest decimal that reads back to the same float. */
export function javaFloat(v: number): string {
  const x = f(v);
  if (x === Math.trunc(x) && Math.abs(x) < 9.2e18) return String(Object.is(x, -0) ? 0 : x);
  for (let p = 1; p <= 9; p++) {
    const s = x.toPrecision(p);
    if (f(Number(s)) === x) {
      let out = String(Number(s));
      if (Math.abs(x) < 1e-3 || Math.abs(x) >= 1e7) out = javaSci(Number(s));
      return out;
    }
  }
  return String(x);
}

export interface JsonMember {
  readonly key: string;
  readonly keyStart: number;
  readonly valueStart: number;
  readonly valueEnd: number;
  readonly node: JsonNode;
}

export type JsonNode =
  | { readonly type: 'object'; readonly start: number; readonly end: number; readonly members: readonly JsonMember[] }
  | { readonly type: 'array'; readonly start: number; readonly end: number; readonly items: readonly JsonNode[] }
  | { readonly type: 'string' | 'scalar'; readonly start: number; readonly end: number };

/**
 * Positions of every value in a JSON text, for edits that keep the rest of the text. Lenient where the
 * legacy scanner is: any Unicode space counts as whitespace, and a string's content is decoded with
 * JSON.parse (which throws its own SyntaxError on a bad escape).
 */
export function scanJson(text: string): JsonNode {
  let i = 0;
  const ch = (k: number): string => text.charAt(k);
  const ws = (): void => {
    while (i < text.length && /\s/.test(ch(i))) i++;
  };
  const str = (): string => {
    const s = i;
    i++;
    while (i < text.length && ch(i) !== '"') i += ch(i) === '\\' ? 2 : 1;
    if (i >= text.length) fail('pack.json : chaîne non fermée');
    i++;
    return JSON.parse(text.slice(s, i)) as string;
  };
  const value = (): JsonNode => {
    ws();
    const start = i;
    const c = ch(i);
    if (c === '{') {
      i++;
      const members: JsonMember[] = [];
      ws();
      if (ch(i) === '}') {
        i++;
        return { type: 'object', start, end: i, members };
      }
      for (;;) {
        ws();
        const keyStart = i;
        if (ch(i) !== '"') fail('pack.json : clé attendue');
        const key = str();
        ws();
        if (ch(i) !== ':') fail('pack.json : « : » attendu');
        i++;
        const v = value();
        members.push({ key, keyStart, valueStart: v.start, valueEnd: v.end, node: v });
        ws();
        if (ch(i) === ',') {
          i++;
          continue;
        }
        if (ch(i) === '}') {
          i++;
          break;
        }
        fail('pack.json : « , » ou « } » attendu');
      }
      return { type: 'object', start, end: i, members };
    }
    if (c === '[') {
      i++;
      const items: JsonNode[] = [];
      ws();
      if (ch(i) === ']') {
        i++;
        return { type: 'array', start, end: i, items };
      }
      for (;;) {
        items.push(value());
        ws();
        if (ch(i) === ',') {
          i++;
          continue;
        }
        if (ch(i) === ']') {
          i++;
          break;
        }
        fail('pack.json : « , » ou « ] » attendu');
      }
      return { type: 'array', start, end: i, items };
    }
    if (c === '"') {
      str();
      return { type: 'string', start, end: i };
    }
    const m = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 64));
    if (!m) fail('pack.json : valeur attendue');
    i += m[0].length;
    return { type: 'scalar', start, end: i };
  };
  return value();
}

/** Compact JSON in pack.json's style: { "a": [0, 1, 2], "b": true } */
export function compact(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(compact).join(', ') + ']';
  if (isObj(v)) {
    const keys = Object.keys(v);
    return keys.length ? '{ ' + keys.map((k) => JSON.stringify(k) + ': ' + compact(v[k])).join(', ') + ' }' : '{}';
  }
  return jsonText(v);
}

function lineIndent(text: string, pos: number): string {
  const ls = text.lastIndexOf('\n', pos - 1) + 1;
  const m = /^[ \t]*/.exec(text.slice(ls, pos));
  return m ? m[0] : '';
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

interface Original {
  readonly node: JsonNode;
  readonly text: string;
}

function membersOf(node: JsonNode): readonly JsonMember[] {
  return node.type === 'object' ? node.members : [];
}

/** One key per line; a value that did not change keeps its original text. */
function entryText(entry: unknown, indent: string, step: string, nl: string, orig: Original | null): string {
  // Same reading as the legacy page: Object.keys of whatever value is given (throws on null).
  const obj = entry as Readonly<Record<string, unknown>>;
  const keys = Object.keys(obj);
  if (!keys.length) return '{}';
  const origVal: unknown = orig ? JSON.parse(orig.text.slice(orig.node.start, orig.node.end)) : null;
  const lines = keys.map((k) => {
    let val = compact(obj[k]);
    if (orig && origVal !== null && typeof origVal === 'object' && has(origVal, k) && sameJson((origVal as Record<string, unknown>)[k], obj[k])) {
      const m = membersOf(orig.node)
        .filter((x) => x.key === k)
        .pop();
      if (m) val = orig.text.slice(m.valueStart, m.valueEnd);
    }
    return indent + step + JSON.stringify(k) + ': ' + val;
  });
  return '{' + nl + lines.join(',' + nl) + nl + indent + '}';
}

/**
 * Replaces (or adds) entry `category.id` in pack.json's text; the rest of the file is kept byte for
 * byte, in its order. Line endings follow the file (CRLF if it has any).
 */
export function replaceEntry(packText: string, category: string, id: string, entry: unknown): string {
  const root = scanJson(packText);
  if (root.type !== 'object') return fail('pack.json : objet attendu à la racine');
  const nl = packText.includes('\r\n') ? '\r\n' : '\n';
  const stepOf = (node: { readonly members: readonly JsonMember[] }, fallbackIndent: string): string => {
    const m = node.members[0];
    if (!m) return '  ';
    const inner = lineIndent(packText, m.keyStart);
    return inner.length > fallbackIndent.length ? inner.slice(fallbackIndent.length) : '  ';
  };
  const rootIndent = lineIndent(packText, root.start);
  const step = stepOf(root, rootIndent);
  const catMember = root.members.filter((m) => m.key === category).pop();
  if (!catMember) {
    // Missing section: added at the end of the root object.
    const body =
      rootIndent + step + JSON.stringify(category) + ': {' + nl +
      rootIndent + step + step + JSON.stringify(id) + ': ' + entryText(entry, rootIndent + step + step, step, nl, null) + nl +
      rootIndent + step + '}';
    const last = root.members[root.members.length - 1];
    if (!last) return packText.slice(0, root.start) + '{' + nl + body + nl + rootIndent + '}' + packText.slice(root.end);
    return packText.slice(0, last.valueEnd) + ',' + nl + body + packText.slice(last.valueEnd);
  }
  const cat = catMember.node;
  if (cat.type !== 'object') return fail(`pack.json : ${category} doit être un objet identifiant -> réglages`);
  const catIndent = lineIndent(packText, catMember.keyStart);
  const idMember = cat.members.filter((m) => m.key === id).pop();
  if (idMember) {
    const ind = lineIndent(packText, idMember.keyStart);
    const node = idMember.node;
    const firstMember = membersOf(node)[0];
    const innerStep =
      firstMember && packText.slice(node.start, node.end).includes('\n')
        ? lineIndent(packText, firstMember.keyStart).slice(ind.length) || step
        : step;
    const origVal: unknown = JSON.parse(packText.slice(idMember.valueStart, idMember.valueEnd));
    if (sameJson(origVal, entry)) return packText; // nothing to change: identical bytes
    const t = entryText(entry, ind, innerStep, nl, { node, text: packText });
    return packText.slice(0, idMember.valueStart) + t + packText.slice(idMember.valueEnd);
  }
  const last = cat.members[cat.members.length - 1];
  const ind = last ? lineIndent(packText, last.keyStart) : catIndent + step;
  const t = JSON.stringify(id) + ': ' + entryText(entry, ind, step, nl, null);
  if (!last) return packText.slice(0, cat.start) + '{' + nl + ind + t + nl + catIndent + '}' + packText.slice(cat.end);
  return packText.slice(0, last.valueEnd) + ',' + nl + ind + t + packText.slice(last.valueEnd);
}

/** An entry ready to paste into its category's section (two-space indentation, nested once). */
export function entrySnippet(id: string, entry: unknown, nl?: string): string {
  return '    ' + JSON.stringify(id) + ': ' + entryText(entry, '    ', '  ', nl || '\n', null);
}
