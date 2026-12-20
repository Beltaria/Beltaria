// Line index of ores.yml: YAML path -> line, for "ores.yml:12" pointers and for text edits that
// keep comments and layout. A line scanner, not a parser: block mappings and block lists only, a
// list indented under its key or written at the key's own indent.

export type PathPart = string | number;

export interface LineNode {
  readonly path: readonly PathPart[];
  /** 0-based line. */
  readonly line: number;
  readonly indent: number;
  /** Block list item ("- ..."). */
  readonly seqItem?: true;
  /** End of "key:" (column), key nodes only. */
  readonly colon?: number;
  /** Value span on the line. */
  readonly vs: number;
  readonly ve: number;
  /** A value sits on the key line. */
  readonly inline?: boolean;
  /** Last line of the node's block. */
  readonly end: number;
}

export interface LineIndex {
  readonly lines: readonly string[];
  readonly nodes: readonly LineNode[];
  /** Line break of the text: CRLF if it contains one, else LF. */
  readonly nl: '\r\n' | '\n';
}

interface MutableNode {
  path: PathPart[];
  line: number;
  indent: number;
  seqItem?: true;
  colon?: number;
  vs: number;
  ve: number;
  inline?: boolean;
  end: number;
  seq?: number;
}

function unquote(k: string): string {
  if (k.startsWith('"')) {
    try {
      return String(JSON.parse(k));
    } catch {
      return k.slice(1, -1);
    }
  }
  if (k.startsWith('\'')) return k.slice(1, -1).replace(/''/g, '\'');
  return k.trim();
}

/** Start and end of the value after "key:": up to a comment ("#" after a blank), outside quotes. */
function valueSpan(raw: string, from: number): { vs: number; ve: number } {
  let i = from;
  while (i < raw.length && (raw[i] === ' ' || raw[i] === '\t')) i++;
  const vs = i;
  let q: string | null = null;
  let end = raw.length;
  for (; i < raw.length; i++) {
    const c = raw[i] ?? '';
    if (q === '"') {
      if (c === '\\') i++;
      else if (c === '"') q = null;
      continue;
    }
    if (q === '\'') {
      if (c === '\'') q = null;
      continue;
    }
    if ((c === '"' || c === '\'') && (i === vs || /[\s[{,:]/.test(raw[i - 1] ?? ''))) {
      q = c;
      continue;
    }
    if (c === '#' && (i === vs || /\s/.test(raw[i - 1] ?? ''))) {
      end = i;
      break;
    }
  }
  let ve = end;
  while (ve > vs && /\s/.test(raw[ve - 1] ?? '')) ve--;
  return { vs, ve };
}

const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"\-[{][^#]*?|-[^\s#][^#]*?)\s*:(?=\s|$)/;

/** One node per block key and per block list item. Duplicate keys keep every node; lookups take the last. */
export function indexLines(text: string): LineIndex {
  const nl = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const nodes: MutableNode[] = [];
  const stack: MutableNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    if (/^\s*(#.*)?$/.test(raw) || /^(---|\.\.\.)\s*$/.test(raw)) continue;
    const indent = (/^ */.exec(raw)?.[0] ?? '').length;
    const rest = raw.slice(indent);
    const item = /^-(\s|$)/.test(rest);
    // A list may sit at its key's own indent ("key:" then "- x" under the "k"): such an item belongs
    // to the nearest key at that indent whose value is not on its line, never to an item before it.
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (!top || top.indent < indent) break;
      if (item && top.indent === indent && !top.seqItem && !top.inline) break;
      stack.pop();
    }
    for (const s of stack) s.end = i;
    const parent = stack[stack.length - 1] ?? null;
    if (item) {
      if (parent) parent.seq = (parent.seq ?? 0) + 1;
      const n: MutableNode = { path: (parent ? parent.path : []).concat([parent ? (parent.seq ?? 0) - 1 : 0]), line: i, indent, seqItem: true, end: i, vs: indent + 1, ve: raw.length };
      nodes.push(n);
      stack.push(n);
      continue;
    }
    const km = KEY.exec(rest);
    if (!km) continue;
    const colon = indent + km[0].length;
    const { vs, ve } = valueSpan(raw, colon);
    const n: MutableNode = { path: (parent ? parent.path : []).concat([unquote(km[1] ?? '')]), line: i, indent, colon, vs, ve, inline: ve > vs, end: i };
    nodes.push(n);
    stack.push(n);
  }
  return { lines, nodes, nl };
}

const samePath = (a: readonly PathPart[], b: readonly PathPart[]): boolean => a.length === b.length && a.every((x, i) => String(x) === String(b[i]));

/** Last node at `path`, or null. */
export function findNode(idx: LineIndex, path: readonly PathPart[]): LineNode | null {
  for (let i = idx.nodes.length - 1; i >= 0; i--) {
    const n = idx.nodes[i];
    if (n && samePath(n.path, path)) return n;
  }
  return null;
}

/** 1-based line of a dotted path "a.b.c": the most precise key present in the file; null if none. */
export function lineOf(text: string, dottedPath: string | null | undefined, idx?: LineIndex): number | null {
  const ix = idx ?? indexLines(text);
  const parts = (dottedPath ?? '').split('.');
  for (let n = parts.length; n > 0; n--) {
    const want = parts.slice(0, n).join('.');
    for (let i = ix.nodes.length - 1; i >= 0; i--) {
      const nd = ix.nodes[i];
      if (nd && !nd.seqItem && nd.path.join('.') === want) return nd.line + 1;
    }
  }
  return null;
}

export interface DuplicateKey {
  readonly path: string;
  /** 1-based line of the repeated key, and of the previous occurrence. */
  readonly line: number;
  readonly first: number;
}

/** Keys written twice at the same place: the parser keeps the last one silently. */
export function duplicateKeys(idx: LineIndex): DuplicateKey[] {
  const seen = new Map<string, number>();
  const out: DuplicateKey[] = [];
  for (const n of idx.nodes) {
    if (n.seqItem) continue;
    const k = JSON.stringify(n.path);
    const prev = seen.get(k);
    if (prev !== undefined) out.push({ path: n.path.join('.'), line: n.line + 1, first: prev + 1 });
    seen.set(k, n.line);
  }
  return out;
}
