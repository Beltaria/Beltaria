// What the screen says about a badge, as structured data: the screen writes the sentences. Issues
// keep the legacy page's order: `before` comes above the summary lines, `after` below them.
import type { LevelPieces, RankBadge, BgMode } from './badge';
import { CELL, glyphIdProblem, HEIGHT, MAX_CELLS, MAX_PIECE, PREFIX_MAX, rankId, type IdProblem } from './geometry';

export type RankIssue =
  | { readonly code: 'no-text' }
  | { readonly code: 'letters-too-tall'; readonly blockH: number; readonly room: number }
  | { readonly code: 'id-problem'; readonly problem: IdProblem; readonly id: string }
  | { readonly code: 'too-wide'; readonly maxCells: number; readonly maxWidth: number }
  /** A transparent hole after the badge: trim to `trimTo` px at most, or fill up to `fillTo` px. */
  | { readonly code: 'gap'; readonly last: number; readonly gap: number; readonly trimTo: number; readonly fillTo: number }
  | { readonly code: 'nametag-too-long' }
  | { readonly code: 'nametag-seams' };

export interface RankFacts {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly cells: number;
  /** Interface px in the text, and with the space after. */
  readonly guiWidth: number;
  readonly guiAdvance: number;
  /** Characters in a team prefix: frozen form, raw form. */
  readonly prefixCost: number;
  readonly rawCost: number;
  readonly placeholder: string;
  readonly before: readonly RankIssue[];
  readonly after: readonly RankIssue[];
}

export function rankFacts(badge: RankBadge, typedId: string): RankFacts {
  const cells = Math.ceil(badge.width / CELL);
  const adv = badge.advance;
  const id = rankId(typedId, badge.text);
  const before: RankIssue[] = [];
  const after: RankIssue[] = [];
  if (!badge.text) before.push({ code: 'no-text' });
  if (!badge.fits) before.push({ code: 'letters-too-tall', blockH: badge.blockH, room: badge.room });
  const problem = glyphIdProblem(id);
  if (problem) before.push({ code: 'id-problem', problem, id });
  if (cells > MAX_CELLS) after.push({ code: 'too-wide', maxCells: MAX_CELLS, maxWidth: MAX_CELLS * CELL });
  if (adv.gap > 0) {
    after.push({ code: 'gap', last: adv.last, gap: adv.gap, trimTo: CELL * (cells - 1) + CELL / 2, fillTo: CELL * cells });
  }
  if (3 * cells > PREFIX_MAX) after.push({ code: 'nametag-too-long' });
  if (cells > 1) after.push({ code: 'nametag-seams' });
  return {
    id, width: badge.width, height: HEIGHT, cells, guiWidth: adv.footprint / 2, guiAdvance: adv.gui,
    prefixCost: 3 * cells, rawCost: 3 * cells - 2, placeholder: `%beltariacontent_glyph_${id}%`, before, after,
  };
}

export type LevelIssue =
  | { readonly code: 'digits-too-tall'; readonly blockH: number; readonly room: number }
  | { readonly code: 'style-reserved' }
  | { readonly code: 'pieces-too-wide'; readonly pieces: readonly { readonly name: string; readonly width: number }[]; readonly max: number }
  | { readonly code: 'nametag-too-long' }
  | { readonly code: 'horizontal-background' }
  | { readonly code: 'nametag-seams' };

export interface LevelFacts {
  readonly style: string;
  readonly leftWidth: number;
  readonly rightWidth: number;
  readonly digitMin: number;
  readonly digitMax: number;
  readonly sample: string;
  readonly sampleWidth: number;
  /** Prefix characters for the sample: 3 per digit plus 6. */
  readonly cost: number;
  readonly archive: string;
  readonly folders: readonly string[];
  readonly placeholderTemplate: string;
  readonly placeholderSample: string;
  readonly before: readonly LevelIssue[];
  readonly after: readonly LevelIssue[];
}

/** `style` and `sample` as styleId and sampleLevel give them; `sampleWidth` is the assembled badge width. */
export function levelFacts(level: LevelPieces, style: string, sample: string, sampleWidth: number, bgMode: BgMode): LevelFacts {
  const widths = level.pieces.map((p) => p.width);
  const digits = level.pieces.slice(1, 11).map((p) => p.width);
  const wide = level.pieces.filter((p) => p.width > MAX_PIECE).map((p) => ({ name: p.name, width: p.width }));
  const cost = 3 * sample.length + 6;
  const before: LevelIssue[] = [];
  const after: LevelIssue[] = [];
  if (!level.fits) before.push({ code: 'digits-too-tall', blockH: level.blockH, room: level.room });
  if (style.startsWith('raw_')) before.push({ code: 'style-reserved' });
  if (wide.length) before.push({ code: 'pieces-too-wide', pieces: wide, max: MAX_PIECE });
  if (cost > PREFIX_MAX) after.push({ code: 'nametag-too-long' });
  if (bgMode === 'horizontal' || bgMode === 'diagonal') after.push({ code: 'horizontal-background' });
  after.push({ code: 'nametag-seams' });
  return {
    style, leftWidth: widths[0] ?? 0, rightWidth: widths[11] ?? 0,
    digitMin: Math.min(...digits), digitMax: Math.max(...digits), sample, sampleWidth, cost,
    archive: `${style}.zip`, folders: level.pieces.map((p) => `${style}_${p.name}`),
    placeholderTemplate: `%beltariacontent_level_${style}_{player_level}%`,
    placeholderSample: `%beltariacontent_level_${style}_${sample}%`, before, after,
  };
}
