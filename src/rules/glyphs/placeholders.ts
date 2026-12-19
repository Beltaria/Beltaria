// Placeholders and level badges: what %beltariacontent_...% resolves to for a set of icons.
import { hex, JOIN, WHITE, type Glyph } from './glyph';

/** Each UTF-16 unit as a \uXXXX escape (upper-case hex). */
export function escapedHex(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) out += '\\u' + hex(text.charCodeAt(i));
  return out;
}

/** Placeholder identifier: %beltariacontent_<params>%. */
export const IDENTIFIER = 'beltariacontent';
/** glyph_<id>: the coloured form. */
export const GLYPH_PREFIX = 'glyph_';
/** glyph_raw_<id>: the raw form, coloured by the text before it. */
export const RAW_PREFIX = GLYPH_PREFIX + 'raw_';
/** level_<style>_<level>: a level badge. */
export const LEVEL_PREFIX = 'level_';
/** Suffix of a badge's left edge icon. */
export const LEFT = '_left';
/** Suffix of a badge's right edge icon. */
export const RIGHT = '_right';
/** Longest level a badge renders. */
export const MAX_DIGITS = 9;
/** Longest team prefix the 1.8 client shows above a head. */
export const NAMETAG_PREFIX_MAX = 16;

/** Strips every character up to U+0020 at both ends (not Unicode spaces). */
export function javaTrim(s: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && s.charCodeAt(a) <= 32) a++;
  while (b > a && s.charCodeAt(b - 1) <= 32) b--;
  return s.slice(a, b);
}

/** ASCII digits only, leading zeros dropped (one kept), at most MAX_DIGITS; else null. */
export function levelDigits(level: string): string | null {
  if (level === '') return null;
  for (let i = 0; i < level.length; i++) {
    const c = level.charAt(i);
    if (c < '0' || c > '9') return null;
  }
  let start = 0;
  while (start < level.length - 1 && level.charAt(start) === '0') start++;
  const digits = level.slice(start);
  return digits.length > MAX_DIGITS ? null : digits;
}

/** The badge: left edge, each digit, right edge, joined; null when a piece is missing or the level is not a number. */
export function levelRender(glyphs: ReadonlyMap<string, Glyph>, style: string, level: string): string | null {
  if (style === '') return null;
  const digits = levelDigits(javaTrim(level));
  if (digits === null) return null;
  const left = glyphs.get(style + LEFT);
  const right = glyphs.get(style + RIGHT);
  if (!left || !right) return null;
  let text = WHITE + left.raw;
  for (const d of digits) {
    const digit = glyphs.get(style + '_' + d);
    if (!digit) return null;
    text += JOIN + digit.raw;
  }
  return text + JOIN + right.raw;
}

/** What `params` (the part after "beltariacontent_") resolves to, or null when it does not. */
export function resolve(glyphs: ReadonlyMap<string, Glyph>, params: string): string | null {
  if (params.startsWith(RAW_PREFIX)) return glyphs.get(params.slice(RAW_PREFIX.length))?.raw ?? null;
  if (params.startsWith(GLYPH_PREFIX)) return glyphs.get(params.slice(GLYPH_PREFIX.length))?.text ?? null;
  if (params.startsWith(LEVEL_PREFIX)) {
    const rest = params.slice(LEVEL_PREFIX.length);
    const split = rest.lastIndexOf('_');
    return split < 0 ? null : levelRender(glyphs, rest.slice(0, split), rest.slice(split + 1));
  }
  return null;
}

/** The placeholder as players see it: resolved, or left as typed. */
export function placeholder(glyphs: ReadonlyMap<string, Glyph>, params: string): string {
  return resolve(glyphs, params) ?? '%' + IDENTIFIER + '_' + params + '%';
}

/** One listed icon of the in-game icon list. */
export interface IconListLine {
  readonly text: string;
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  /** The raw form as a YAML double-quoted escape sequence. */
  readonly escaped: string;
}

/**
 * The in-game icon list as data: a count and one entry per icon in sorted order. The empty case is
 * `count: 0`; the caller words it (the in-game text names a server command, which this site never shows).
 */
export function iconList(glyphs: ReadonlyMap<string, Glyph>): { readonly count: number; readonly lines: readonly IconListLine[] } {
  const ids = [...glyphs.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const lines: IconListLine[] = [];
  for (const id of ids) {
    const g = glyphs.get(id);
    if (!g) continue;
    lines.push({ text: g.text, id: g.id, label: g.label, placeholder: '%' + IDENTIFIER + '_' + GLYPH_PREFIX + g.id + '%', escaped: escapedHex(g.raw) });
  }
  return { count: lines.length, lines };
}

/** The non-empty list as chat lines with colour codes, exactly as the game prints them. */
export function iconListChat(glyphs: ReadonlyMap<string, Glyph>): readonly string[] | null {
  const list = iconList(glyphs);
  if (list.count === 0) return null;
  return [
    '\u00a76' + String(list.count) + ' icone(s) - placeholder, puis sequence YAML entre guillemets doubles :',
    ...list.lines.map((l) => l.text + '\u00a77 ' + l.id + ' \u00a78' + l.label + ' \u00a7e' + l.placeholder + ' \u00a7f' + l.escaped),
  ];
}
