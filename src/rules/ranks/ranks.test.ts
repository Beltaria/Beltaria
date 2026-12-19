// Unit tests of the rank port alone: happy path, edges, errors and hostile input.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assembleLevel, BadgeSettingsError, checkSettings, DEFAULT_COLOURS, DEFAULT_SETTINGS, letterBlock, levelEntryNames, PIECE_NAMES, rankCuts, renderLevel, renderRank, type BadgeSettings } from './badge';
import { GLYPHS, normalize, resizeGlyph } from './font';
import { advanceOf, glyphIdProblem, MAX_PIECE, rankId, sampleLevel, styleId } from './geometry';
import { checkColours, ColourError, mix, PRESETS } from './palette';
import { levelFacts, rankFacts } from './facts';

const pixel = (img: { width: number; data: Uint8ClampedArray }, x: number, y: number) => {
  const i = (y * img.width + x) * 4;
  return Array.from(img.data.subarray(i, i + 4));
};

describe('settings and colours are checked at the boundary', () => {
  const bad: [keyof BadgeSettings, unknown][] = [
    ['weight', 0], ['weight', 3], ['spacing', -1], ['spacing', 4], ['rows', 4], ['rows', 15], ['wide', 3],
    ['border', 4], ['corners', 3], ['padX', 9], ['bevel', 0], ['bevel', 6], ['rows', 9.5], ['padX', Number.NaN],
    ['padX', Infinity], ['sx', 2], ['sy', -1], ['bgMode', 'radial'], ['bgMode', '__proto__'],
  ];
  it.each(bad)('%s = %s is refused', (key, value) => {
    const s: BadgeSettings = { ...DEFAULT_SETTINGS, [key]: value };
    expect(() => { checkSettings(s); }).toThrow(BadgeSettingsError);
    expect(() => renderRank(s, DEFAULT_COLOURS, 'A')).toThrow(BadgeSettingsError);
    expect(() => renderLevel(s, DEFAULT_COLOURS)).toThrow(BadgeSettingsError);
  });

  it('shadow (0,0) is refused: the form offers three directions only', () => {
    expect(() => { checkSettings({ ...DEFAULT_SETTINGS, sx: 0, sy: 0 }); }).toThrow(/ombre/);
  });

  it.each(['', '#fff', 'red', '#12345g', '#1234567', 'rgb(0,0,0)', ' #ffffff'])('colour %j is refused', (c) => {
    expect(() => { checkColours({ ...DEFAULT_COLOURS, bg: c }); }).toThrow(ColourError);
    expect(() => renderRank(DEFAULT_SETTINGS, { ...DEFAULT_COLOURS, fg: c }, 'A')).toThrow(/fg/);
  });

  it('every preset is valid', () => {
    for (const c of PRESETS.values()) expect(() => { checkColours(c); }).not.toThrow();
  });
});

describe('rank badge', () => {
  it('the default "A" is 12 x 16 with a 4-px hole after it', () => {
    const b = renderRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'A');
    expect([b.width, b.image.height, b.image.data.length]).toEqual([12, 16, 12 * 16 * 4]);
    expect(b.advance).toMatchObject({ cells: 1, last: 12, gap: 4, footprint: 16, gui: 9 });
    expect(pixel(b.image, 0, 0)).toEqual([0x95, 0x25, 0x25, 255]);   // border
    expect(pixel(b.image, 1, 1)).toEqual([0x2b, 0x0f, 0x0f, 255]);   // background
    expect(pixel(b.image, 5, 8)).toEqual([0x49, 0x1a, 0x1a, 255]);   // letter shadow
    const f = rankFacts(b, '');
    expect(f.id).toBe('a');
    expect(f.after).toEqual([{ code: 'gap', last: 12, gap: 4, trimTo: 8, fillTo: 16 }]);
  });

  it('rounded corners leave the corner pixels transparent', () => {
    const b = renderRank({ ...DEFAULT_SETTINGS, corners: 2, border: 2 }, DEFAULT_COLOURS, 'A');
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [b.width - 1, 15], [b.width - 2, 15]] as const) expect(pixel(b.image, x, y)[3]).toBe(0);
    expect(pixel(b.image, 1, 1)).toEqual([0x95, 0x25, 0x25, 255]);
  });

  it('a text with nothing drawable gives a 1-px wide badge and a no-text issue', () => {
    const s = { ...DEFAULT_SETTINGS, border: 0, padX: 0, shadowOn: false };
    for (const t of ['', '😀', '_____', '\u0000\u202e', 'œ€<>"&']) {
      const b = renderRank(s, DEFAULT_COLOURS, t);
      expect(b.text, t).toBe('');
      expect(b.width).toBe(1);
      expect(rankFacts(b, '').before[0]).toEqual({ code: 'no-text' });
      expect(rankFacts(b, '').id).toBe('grade');
    }
  });

  it('accents are dropped, lower case raised, unknown characters removed', () => {
    expect(normalize('Légendaire œ€_!')).toBe('LEGENDAIRE !');
    expect(normalize('constructor')).toBe('CONSTRUCTOR');
  });

  it('letters taller than the room are reported, not cut', () => {
    const b = renderRank({ ...DEFAULT_SETTINGS, rows: 14, border: 3, innerOn: true, outlineOn: true }, DEFAULT_COLOURS, 'E');
    expect(b.fits).toBe(false);
    expect(rankFacts(b, '').before).toContainEqual({ code: 'letters-too-tall', blockH: 17, room: 8 });
  });

  it('a 40-letter bold double-width text is too wide for the pack', () => {
    const b = renderRank({ ...DEFAULT_SETTINGS, weight: 2, wide: 2, spacing: 3 }, DEFAULT_COLOURS, 'W'.repeat(40));
    const f = rankFacts(b, 'w');
    expect(f.cells).toBeGreaterThan(32);
    expect(f.after.map((i) => i.code)).toEqual(expect.arrayContaining(['too-wide', 'nametag-too-long', 'nametag-seams']));
  });

  it('the image is never wider than its declared width and is frozen', async () => {
    await fc.assert(fc.property(fc.string({ maxLength: 40 }), (t) => {
      const b = renderRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, t);
      expect(b.image.data.length).toBe(b.width * 16 * 4);
      expect(Object.isFrozen(b.image)).toBe(true);
    }), { numRuns: 100 });
  });

  it('cuts are every 16 columns inside the image', () => {
    expect(rankCuts(16)).toEqual([]);
    expect(rankCuts(17)).toEqual([16]);
    expect(rankCuts(48)).toEqual([16, 32]);
  });

  it('letterBlock refuses a character the font lacks (text not normalised)', () => {
    expect(() => letterBlock(DEFAULT_SETTINGS, 'a')).toThrow(RangeError);
    expect(() => letterBlock(DEFAULT_SETTINGS, '_')).toThrow(/police/);
  });

  it('resizeGlyph keeps the font height when asked for 9 rows and the bar row always', () => {
    const e = GLYPHS.get('E') ?? [];
    expect(resizeGlyph(e, 9)).toBe(e);
    expect(resizeGlyph(e, 5)).toEqual(['#####', '#....', '####.', '#....', '#####']);
  });
});

describe('ids', () => {
  it('glyphIdProblem: format first, then the raw_ prefix', () => {
    expect(['raw_x', 'Bad Id', 'vip', 'a.b-c_1', '', 'raw', 'RAW_x', '__proto__'].map(glyphIdProblem))
      .toEqual(['reserved', 'invalid', null, null, 'invalid', null, 'invalid', null]);
  });

  it('a typed id is trimmed, never corrected; else it comes from the text; else "grade"', () => {
    expect(rankId('  Bad Id ', 'X')).toBe('Bad Id');
    expect(rankId('', 'RAW X')).toBe('raw_x');
    expect(rankId('', '!!!')).toBe('grade');
    expect(rankId('', 'LEGENDAIRE')).toBe('legendaire');
  });

  it('the ids "." and ".." pass the pack check (legacy behaviour, pinned)', () => {
    expect(glyphIdProblem('.')).toBeNull();
    expect(glyphIdProblem('..')).toBeNull();
    expect(rankFacts(renderRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'A'), '..').before).toEqual([]);
  });

  it('styleId keeps a-z 0-9 _, trims underscores, falls back to "niveau"', () => {
    expect(styleId('Niveau 2')).toBe('niveau_2');
    expect(styleId('__x__')).toBe('x');
    expect(styleId('../..')).toBe('niveau');
    expect(styleId('')).toBe('niveau');
    expect(styleId('RAW_')).toBe('raw');
  });

  it('style ids never hold a path separator or a dot', async () => {
    await fc.assert(fc.property(fc.string({ maxLength: 30 }), (s) => { expect(styleId(s)).toMatch(/^[a-z0-9_]+$/); }), { numRuns: 300 });
  });

  it('sampleLevel keeps digits, drops leading zeros, falls back to 0', () => {
    expect(['475', '0475', '000', 'abc', '4a7-5', '', '٣'].map(sampleLevel)).toEqual(['475', '475', '0', '0', '475', '0', '0']);
  });
});

describe('level badge', () => {
  it('twelve even pieces of at most half a cell with the default settings', () => {
    const level = renderLevel(DEFAULT_SETTINGS, DEFAULT_COLOURS);
    expect(level.pieces.map((p) => p.name)).toEqual(PIECE_NAMES);
    for (const p of level.pieces) {
      expect(p.width % 2).toBe(0);
      expect(p.width).toBeLessThanOrEqual(MAX_PIECE);
      expect(p.image.data.length).toBe(p.width * 16 * 4);
    }
  });

  it('assembleLevel puts the pieces end to end and records the joins', () => {
    const level = renderLevel(DEFAULT_SETTINGS, DEFAULT_COLOURS);
    const w = (n: string) => level.pieces.find((p) => p.name === n)?.width ?? 0;
    const a = assembleLevel('47', level.pieces);
    expect(a.width).toBe(w('left') + w('4') + w('7') + w('right'));
    expect(a.cuts).toEqual([w('left'), w('left') + w('4'), w('left') + w('4') + w('7')]);
    const right = level.pieces[11];
    if (!right) throw new Error('right piece missing');
    expect(pixel(a.image, a.width - 1, 0)).toEqual(pixel(right.image, right.width - 1, 0));
  });

  it('assembleLevel refuses a non-digit or a missing piece', () => {
    const level = renderLevel(DEFAULT_SETTINGS, DEFAULT_COLOURS);
    expect(() => assembleLevel('4a', level.pieces)).toThrow(RangeError);
    expect(() => assembleLevel('__proto__', level.pieces)).toThrow(RangeError);
    expect(() => assembleLevel('1', level.pieces.slice(0, 5))).toThrow(/absente/);
  });

  it('wide settings make pieces too wide; raw_ style and long levels are reported', () => {
    const level = renderLevel({ ...DEFAULT_SETTINGS, wide: 2, weight: 2, spacing: 3, padX: 8 }, DEFAULT_COLOURS);
    const f = levelFacts(level, 'raw_x', '1234', 40, 'diagonal');
    expect(f.before.map((i) => i.code)).toEqual(['style-reserved', 'pieces-too-wide']);
    expect(f.after.map((i) => i.code)).toEqual(['nametag-too-long', 'horizontal-background', 'nametag-seams']);
    expect(f.cost).toBe(18);
  });

  it('level facts give the archive, folders and placeholders', () => {
    const f = levelFacts(renderLevel(DEFAULT_SETTINGS, DEFAULT_COLOURS), 'niveau', '475', 30, 'flat');
    expect(f.archive).toBe('niveau.zip');
    expect(f.folders).toEqual(PIECE_NAMES.map((n) => `niveau_${n}`));
    expect(f.placeholderTemplate).toBe('%beltariacontent_level_niveau_{player_level}%');
    expect(f.placeholderSample).toBe('%beltariacontent_level_niveau_475%');
    expect(f.after).toEqual([{ code: 'nametag-seams' }]);
    expect(levelEntryNames('niveau', renderLevel(DEFAULT_SETTINGS, DEFAULT_COLOURS).pieces)[0]).toBe('niveau_left/texture.png');
  });
});

describe('geometry and colours', () => {
  it('advanceOf: a one-column cell is declared two columns wide', () => {
    expect(advanceOf(1)).toMatchObject({ cells: 1, last: 1, drawn: 2, gap: 1 });
    expect(advanceOf(8)).toMatchObject({ gap: 0, footprint: 8, gui: 5 });
    expect(advanceOf(9)).toMatchObject({ gap: 7, footprint: 16, gui: 9 });
    expect(advanceOf(0)).toMatchObject({ cells: 1, last: 0 });
  });

  it('mix clamps and rounds', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mix('#000000', '#ffffff', 2)).toBe('#ffffff');
    expect(mix('#ffffff', '#000000', 2)).toBe('#000000');
  });
});
