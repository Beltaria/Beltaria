// Advice the pack builder does not enforce: level badge pieces that leave gaps or overlap, wide last cells.
import { joinAdvance } from './font-metrics';

/** A level piece wider than half a cell: the next piece is drawn over it. */
export interface WideIssue {
  readonly code: 'wide';
  /** Width in GUI pixels. */
  readonly drawn: number;
  /** Widest piece, in image pixels. */
  readonly half: number;
}

/** A level piece whose width does not land on a whole GUI pixel: the next piece covers its last column. */
export interface OddIssue {
  readonly code: 'odd';
  readonly drawn: number;
  /** Where the next piece starts, in GUI pixels. */
  readonly next: number;
  /** Image pixels per GUI pixel: widths should be a multiple of it. */
  readonly multiple: number;
}

export type LevelPieceIssue = WideIssue | OddIssue;

/** Issues of a level piece `width` x `height`: at most half a cell, and a width that is a whole number of GUI pixels. */
export function levelPieceIssues(width: number, height: number): LevelPieceIssue[] {
  const drawn = (width * 8) / height;
  if (width * 2 > height) return [{ code: 'wide', drawn, half: height / 2 }];
  const next = joinAdvance(width, height);
  if (next * height !== width * 8) return [{ code: 'odd', drawn, next, multiple: height / 8 }];
  return [];
}

/** A last cell wider than half a cell but not full: it is declared full, so the client leaves a gap after it. */
export interface LastCellGap {
  /** Width of the last cell, in image pixels. */
  readonly last: number;
  /** Its width in GUI pixels. */
  readonly drawn: number;
  /** Empty GUI pixels the client adds after it. */
  readonly gap: number;
}

export function lastCellGap(width: number, height: number): LastCellGap | null {
  const cells = Math.floor((width + height - 1) / height);
  const last = width - (cells - 1) * height;
  if (last * 2 > height && last < height) return { last, drawn: (last * 8) / height, gap: 8 - (last * 8) / height };
  return null;
}

/** The pieces of a level style, in display order. */
export const PIECES: readonly string[] = Object.freeze(['left', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'right']);

export interface LevelStyle {
  readonly style: string;
  /** Ids present, in PIECES order. */
  readonly present: readonly string[];
  /** Ids missing, in PIECES order. */
  readonly missing: readonly string[];
}

const PIECE_ID = /^(.+)_(left|right|[0-9])$/;

/** The level styles among `ids` (<style>_left, _0.._9, _right), sorted. A style needs an edge or three digits to count. */
export function levelStyles(ids: Iterable<string>): LevelStyle[] {
  const by = new Map<string, Set<string>>();
  for (const id of ids) {
    const m = PIECE_ID.exec(id);
    if (!m) continue;
    const style = m[1] ?? '';
    const piece = m[2] ?? '';
    let set = by.get(style);
    if (!set) {
      set = new Set();
      by.set(style, set);
    }
    set.add(piece);
  }
  const out: LevelStyle[] = [];
  for (const style of [...by.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const p = by.get(style) ?? new Set<string>();
    const digits = PIECES.filter((x) => /^[0-9]$/.test(x) && p.has(x)).length;
    if (!(p.has('left') || p.has('right') || digits >= 3)) continue;
    out.push({
      style,
      present: PIECES.filter((x) => p.has(x)).map((x) => style + '_' + x),
      missing: PIECES.filter((x) => !p.has(x)).map((x) => style + '_' + x),
    });
  }
  return out;
}

/** The level style `id` is a piece of, among `ids`, or null. */
export function levelStyleOf(id: string, ids: Iterable<string>): LevelStyle | null {
  return levelStyles(ids).find((s) => s.present.includes(id)) ?? null;
}
