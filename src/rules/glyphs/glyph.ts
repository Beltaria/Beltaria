// Text icons: the character area they live in, how one icon becomes text, and which ids a pack accepts.
// Pure functions, no DOM. Every message is the pack builder's French text, verbatim.

/** First character of the icon area (font page F9). */
export const FIRST = 0xf900;
/** Last character of the icon area (font page FD). */
export const LAST = 0xfdff;
/** Negative-advance character: moves the pen back one GUI pixel. Reserved, never an icon. */
export const BACKSPACE = 0xfaff;
/** Zero-width character placed after the backspace. Reserved, never an icon. */
export const ZERO_WIDTH = 0xfafe;
/** Last character an icon may take. */
export const LAST_FREE = 0xfdff;
/** What joins two cells of a wide icon: backspace then zero-width. */
export const JOIN = String.fromCharCode(BACKSPACE, ZERO_WIDTH);
/** The colour code placed before the coloured form of an icon. */
export const WHITE = '\u00a7f';
/** Start of the private-use area: players' input loses every character from here to LAST. */
export const PRIVATE_FIRST = 0xe000;

/** File name of the pack descriptor. */
export const DESCRIPTOR = 'pack.json';
/** Folder holding one sub-folder per icon. */
export const GLYPHS = 'glyphs';
/** Prefix an icon id may not start with: it would shadow the raw placeholder form. */
export const GLYPH_RESERVED_PREFIX = 'raw_';
/** The image file expected in each icon folder. */
export const TEXTURE_FILE = 'texture.png';
/** Ids are folder names and placeholder suffixes. */
export const ID_PATTERN = /^[a-z0-9_.-]+$/;

/** Raised when a pack rule refuses an input; the message is the pack builder's text. */
export class GlyphRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GlyphRuleError';
  }
}

/** One icon placed in the font: `cells` consecutive characters from `first`. */
export interface Glyph {
  readonly id: string;
  readonly first: number;
  readonly cells: number;
  /** The characters joined by JOIN: takes the colour of the text before it. */
  readonly raw: string;
  /** WHITE + raw: keeps the image colours. */
  readonly text: string;
  /** "id U+F900" or "id U+F900-U+F902". */
  readonly label: string;
}

/** Upper-case hex, padded to 4. */
export function hex(c: number): string {
  return (c >>> 0).toString(16).toUpperCase().padStart(4, '0');
}

/** "U+" + hex. */
export function codePoint(c: number): string {
  return 'U+' + hex(c);
}

/** True when `cells` characters from `first` stay in the area and cover neither reserved character. */
export function isFree(first: number, cells: number): boolean {
  const last = first + cells - 1;
  return cells >= 1 && first >= FIRST && last <= LAST_FREE && (last < ZERO_WIDTH || first > BACKSPACE);
}

/** True for any character of the icon area, reserved ones included. */
export function isGlyph(c: number): boolean {
  return c >= FIRST && c <= LAST;
}

/** True for what is stripped from player input: private-use area through the icon area. */
export function isIcon(c: number): boolean {
  return c >= PRIVATE_FIRST && c <= LAST;
}

/** True when `text` holds at least one character `isIcon` accepts. */
export function containsPrivate(text: string | null): boolean {
  if (text === null) return false;
  for (let i = 0; i < text.length; i++) if (isIcon(text.charCodeAt(i))) return true;
  return false;
}

/** `text` without the characters `isIcon` accepts (compared per UTF-16 unit). */
export function strip(text: string): string {
  if (!containsPrivate(text)) return text;
  let kept = '';
  for (let i = 0; i < text.length; i++) if (!isIcon(text.charCodeAt(i))) kept += text.charAt(i);
  return kept;
}

/** An icon of `cells` characters from `first`; refuses an empty id, no cell, or a run outside the free area. */
export function glyph(id: string, first: number, cells = 1): Glyph {
  if (id === '') throw new GlyphRuleError("Identifiant d'icone absent");
  if (cells < 1) throw new GlyphRuleError(id + ' : au moins une case attendue');
  if (!isFree(first, cells)) {
    throw new GlyphRuleError(
      id + ' : ' + codePoint(first) + (cells > 1 ? ' sur ' + String(cells) + ' cases' : '') + ' hors de ' +
        codePoint(FIRST) + '-' + codePoint(LAST_FREE) + ' ; ' + codePoint(ZERO_WIDTH) + ' et ' + codePoint(BACKSPACE) +
        ' sont reserves',
    );
  }
  let raw = '';
  for (let i = 0; i < cells; i++) {
    if (i > 0) raw += JOIN;
    raw += String.fromCharCode(first + i);
  }
  return Object.freeze({
    id,
    first,
    cells,
    raw,
    text: WHITE + raw,
    label: id + ' ' + codePoint(first) + (cells > 1 ? '-' + codePoint(first + cells - 1) : ''),
  });
}

/** The character of cell `index`; RangeError outside 0..cells-1. */
export function glyphCell(g: Glyph, index: number): number {
  if (index < 0 || index >= g.cells) {
    throw new RangeError(g.id + ' : case ' + String(index) + ' sur ' + String(g.cells));
  }
  return g.first + index;
}

/** Refuses an id that is not a lower-case folder name or that starts with the reserved prefix. */
export function checkGlyphId(id: string, what: string): void {
  if (!ID_PATTERN.test(id) || id.startsWith(GLYPH_RESERVED_PREFIX)) {
    throw new GlyphRuleError(
      what + ' : identifiant invalide, attendu en minuscules sur [a-z0-9_.-], sans le prefixe ' +
        GLYPH_RESERVED_PREFIX + " - c'est un nom de dossier et la fin d'un placeholder",
    );
  }
}
