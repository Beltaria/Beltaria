// Badge geometry in the 1.8 client's text, and the ids a badge is saved under.

/** Badge height in image pixels: always 16. */
export const HEIGHT = 16;
/** Width of one cell: the pack builder cuts an image every 16 px. */
export const CELL = 16;
/** The pack builder refuses an icon wider than this many cells. */
export const MAX_CELLS = 32;
/** A level piece wider than half a cell would advance a whole cell: a gap would follow it. */
export const MAX_PIECE = HEIGHT / 2;
/** Team prefix limit of the 1.8 client, in characters. */
export const PREFIX_MAX = 16;

/** How much room an image of `width` px (transparent margins already removed) really takes in the text. */
export interface Advance {
  readonly cells: number;
  /** Width drawn in the last cell. */
  readonly last: number;
  /** Image px the client reserves for the last cell. */
  readonly drawn: number;
  /** Transparent image px left after the last cell (negative or 0: none). */
  readonly gap: number;
  /** Image px the badge occupies in the text. */
  readonly footprint: number;
  /** Interface px the client advances, the space after included. */
  readonly gui: number;
}

/**
 * Every cell but the last is 16 px and advances 8 interface px (9 minus the 1 px pull-back of the
 * joiner); the last advances trunc((end + 1) / 2 + 1), with end = (last * 16 - 1) / height,
 * raised to 15 above 7 and to at least 1. A last cell wider than half a cell therefore counts whole.
 */
export function advanceOf(width: number): Advance {
  const cells = Math.max(1, Math.ceil(width / CELL));
  const last = width - CELL * (cells - 1);
  let end = Math.floor((last * 16 - 1) / HEIGHT);
  if (end > 7) end = 15;
  end = Math.max(end, 1);
  const drawn = ((end + 1) * HEIGHT) / 16;
  return {
    cells, last, drawn, gap: drawn - last, footprint: CELL * (cells - 1) + drawn,
    gui: 8 * (cells - 1) + Math.trunc((end + 1) / 2 + 1),
  };
}

/** Why the pack would refuse an icon id: not lower case letters, digits, '_', '.', '-' only; or the reserved 'raw_' prefix. */
export type IdProblem = 'invalid' | 'reserved';

export function glyphIdProblem(id: string): IdProblem | null {
  if (!/^[a-z0-9_.-]+$/.test(id)) return 'invalid';
  if (id.startsWith('raw_')) return 'reserved';
  return null;
}

/** The rank id: the typed id trimmed (checked, not corrected), else derived from the drawn text, else 'grade'. */
export function rankId(typed: string, text: string): string {
  return typed.trim() || text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'grade';
}

/** The level style id as the pack accepts it, else 'niveau'. */
export function styleId(typed: string): string {
  return typed.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'niveau';
}

/** The preview level: its digits, leading zeros dropped, '0' when none. */
export function sampleLevel(typed: string): string {
  return typed.replace(/[^0-9]/g, '').replace(/^0+(?=.)/, '') || '0';
}
