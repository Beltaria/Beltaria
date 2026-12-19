// What the Grades tab says: the old page's facts and order, plain text parts, no server command.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BG_MODES } from '../../src/rules/ranks/badge';
import { INITIAL_FORM, type RankForm } from './form';
import { viewOf } from './view';
import { levelLines, lineText, rankLines, type FactLine } from './wording';

const linesOf = (edits: Partial<RankForm>): FactLine[] => {
  const v = viewOf({ ...INITIAL_FORM, ...edits });
  return v.kind === 'rank' ? rankLines(v.facts, v.dotsProblem) : levelLines(v.facts);
};
const text = (lines: readonly FactLine[]): string => lines.map(lineText).join('\n');

describe('rank lines', () => {
  it('"A": 12 px, one cell with its 4 px hole', () => {
    const lines = linesOf({ text: 'A' });
    expect(text(lines)).toContain('8 px d’interface de large dans le texte');
    expect(lineText(lines.find((l) => l.issue === 'gap') ?? { tone: '', issue: null, parts: [] })).toContain('4 px vides');
    const trimmed = linesOf({ text: 'A', settings: { ...INITIAL_FORM.settings, padX: 0, border: 0 } });
    expect(trimmed.some((l) => l.issue === 'gap')).toBe(false);
  });

  it('the path, the placeholder and the cost name the id; markup stays text', () => {
    const lines = linesOf({ rankId: '<b>x' });
    const t = text(lines);
    expect(t).toContain('glyphs/<b>x/texture.png');
    expect(lines[0]).toMatchObject({ tone: 'error', issue: 'id-problem' });
    expect(lineText(lines[0] ?? { tone: '', issue: null, parts: [] })).toContain('invalide');
    expect(text(linesOf({ rankId: 'vip' }))).toContain('%beltariacontent_glyph_vip%');
    expect(linesOf({ text: 'Raw X' }).find((l) => l.issue === 'id-problem')?.parts.some((p) => typeof p !== 'string' && p.code === 'raw_')).toBe(true);
  });

  it('problems come first in the old order: no text, letters too tall, id', () => {
    const lines = linesOf({ text: '€', rankId: 'Bad', settings: { ...INITIAL_FORM.settings, rows: 14, border: 3 } });
    expect(lines.slice(0, 3).map((l) => l.issue)).toEqual(['no-text', 'letters-too-tall', 'id-problem']);
  });

  it('an id made only of dots is reported (closed at the screen boundary)', () => {
    for (const rankId of ['.', '..']) {
      const dots = linesOf({ rankId }).find((l) => l.issue === 'id-dots');
      expect(dots?.tone, rankId).toBe('error');
      expect(lineText(dots ?? { tone: '', issue: null, parts: [] })).toContain('dossier spécial');
    }
    expect(linesOf({ rankId: 'a.b' }).some((l) => l.issue === 'id-dots')).toBe(false);
  });
});

describe('level lines', () => {
  it('475 costs 15 characters; both placeholders; the archive and its folders', () => {
    const t = text(linesOf({ mode: 'level' }));
    expect(t).toContain('Coût : 15 caractères pour 3 chiffres');
    expect(t).toContain('%beltariacontent_level_niveau_{player_level}%');
    expect(t).toContain('%beltariacontent_level_niveau_475%');
    expect(t).toContain('niveau.zip');
    expect(t).toContain('niveau_left');
  });

  it('a raw_ style and a horizontal background are reported', () => {
    const lines = linesOf({ mode: 'level', style: 'raw_or', settings: { ...INITIAL_FORM.settings, bgMode: 'horizontal' } });
    expect(lines[0]?.issue).toBe('style-reserved');
    expect(lines.some((l) => l.issue === 'horizontal-background')).toBe(true);
  });
});

describe('no server command, no private path', () => {
  it('property: whatever the form, no line holds a command, a plugins/ path or the old placeholder prefix', async () => {
    await fc.assert(fc.property(
      fc.constantFrom('rank' as const, 'level' as const), fc.string({ maxLength: 40 }), fc.string({ maxLength: 40 }),
      fc.constantFrom(...BG_MODES), fc.integer({ min: 0, max: 8 }),
      (mode, typed, other, bgMode, padX) => {
        const t = text(linesOf({ mode, text: typed, rankId: other, style: other, sample: typed, settings: { ...INITIAL_FORM.settings, bgMode, padX } }));
        for (const bad of ['/content ', 'plugins/', '%beltaria_']) {
          if (!typed.includes(bad) && !other.includes(bad)) expect(t).not.toContain(bad);
        }
      },
    ), { numRuns: 150 });
  });
});
