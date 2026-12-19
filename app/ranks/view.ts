// What the Grades tab shows and offers for one form value: the drawn badge (or the twelve level
// pieces and the sample level assembled), its facts, the preview geometry inputs, and the files a
// download or a send to the Icônes tab would carry. Pure: form in, frozen data out.
import { assembleLevel, rankCuts, renderLevel, renderRank, type AssembledLevel, type BadgeImage, type LevelPieces, type RankBadge } from '../../src/rules/ranks/badge';
import { levelFacts, rankFacts, type LevelFacts, type RankFacts } from '../../src/rules/ranks/facts';
import { sampleLevel, styleId } from '../../src/rules/ranks/geometry';
import { dotsIdProblem } from '../glyphs/boundary';
import type { RankForm } from './form';

/** What both previews draw: the image, where the client puts the next character, the hole after it, the cuts. */
export interface PreviewInput {
  readonly image: BadgeImage;
  /** Interface px from the badge's start to the next character (the space after included). */
  readonly nextGui: number;
  /** Transparent image px the client leaves after the badge. */
  readonly gap: number;
  readonly cuts: readonly number[];
}

export interface RankView {
  readonly kind: 'rank';
  readonly badge: RankBadge;
  readonly facts: RankFacts;
  /** The screen boundary's refusal of an id made only of dots (the rules accept it), or null. */
  readonly dotsProblem: string | null;
  readonly preview: PreviewInput;
}

export interface LevelView {
  readonly kind: 'level';
  readonly style: string;
  readonly sample: string;
  readonly level: LevelPieces;
  readonly assembled: AssembledLevel;
  readonly facts: LevelFacts;
  readonly preview: PreviewInput;
}

export type BadgeView = RankView | LevelView;

export function viewOf(form: RankForm): BadgeView {
  if (form.mode === 'rank') {
    const badge = renderRank(form.settings, form.colours, form.text);
    const facts = rankFacts(badge, form.rankId);
    return {
      kind: 'rank', badge, facts, dotsProblem: dotsIdProblem(facts.id),
      preview: { image: badge.image, nextGui: badge.advance.gui, gap: badge.advance.gap, cuts: rankCuts(badge.width) },
    };
  }
  const style = styleId(form.style);
  const sample = sampleLevel(form.sample);
  const level = renderLevel(form.settings, form.colours);
  const assembled = assembleLevel(sample, level.pieces);
  return {
    kind: 'level', style, sample, level, assembled,
    facts: levelFacts(level, style, sample, assembled.width, form.settings.bgMode),
    // The old page's preview of a level: no trailing-cell rule, half the width plus the 1 px space.
    preview: { image: assembled.image, nextGui: assembled.width / 2 + 1, gap: 0, cuts: assembled.cuts },
  };
}
