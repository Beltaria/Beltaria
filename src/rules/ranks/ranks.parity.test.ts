/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- the oracle is untyped legacy JavaScript */
// Differential tests: the port against the legacy rank generator, run as is (testing/legacy-ranks).
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { crc32 } from '../../core/crc32';
import { legacyRankPage, FORM_DEFAULTS, type LegacyRankPage } from '../testing/legacy-ranks';
import { assembleLevel, BG_MODES, DEFAULT_COLOURS, DEFAULT_SETTINGS, frameOf, letterBlock, levelEntryNames, rankCuts, renderLevel, renderRank, type BadgeSettings } from './badge';
import { dilate, GLYPH_ROWS, GLYPHS, normalize, resizeGlyph, textMask } from './font';
import { advanceOf, CELL, glyphIdProblem, HEIGHT, MAX_CELLS, MAX_PIECE, rankId, sampleLevel, styleId } from './geometry';
import { hex, MC, mix, PRESETS, rgb, scale, tone, type BadgeColours } from './palette';
import { levelFacts, rankFacts, type LevelIssue, type RankIssue } from './facts';

const digest = (d: Uint8ClampedArray): string => `${String(d.length)}:${crc32(new Uint8Array(d.buffer, d.byteOffset, d.byteLength)).toString(16)}`;

function form(s: BadgeSettings, c: BadgeColours): Record<string, string | boolean> {
  return {
    weight: String(s.weight), spacing: String(s.spacing), rows: String(s.rows), wide: String(s.wide),
    outlineOn: s.outlineOn, shadowOn: s.shadowOn, shadowDir: `${String(s.sx)},${String(s.sy)}`,
    borderWidth: String(s.border), innerOn: s.innerOn, corners: String(s.corners), padX: String(s.padX),
    bgMode: s.bgMode, bevelOn: s.bevelOn, bevel: String(s.bevel), ...c,
  };
}

const colourArb = fc.integer({ min: 0, max: 0xffffff }).map((n) => '#' + n.toString(16).padStart(6, '0'));
const coloursArb: fc.Arbitrary<BadgeColours> = fc.record({
  fg: colourArb, bg: colourArb, bg2: colourArb, border: colourArb, inner: colourArb, shadow: colourArb, outline: colourArb,
});
const settingsArb: fc.Arbitrary<BadgeSettings> = fc.record({
  weight: fc.integer({ min: 1, max: 2 }), spacing: fc.integer({ min: 0, max: 3 }), rows: fc.integer({ min: 5, max: 14 }),
  wide: fc.integer({ min: 1, max: 2 }), outlineOn: fc.boolean(), shadowOn: fc.boolean(),
  dir: fc.constantFrom([1, 1], [0, 1], [1, 0]), border: fc.integer({ min: 0, max: 3 }), innerOn: fc.boolean(),
  corners: fc.integer({ min: 0, max: 2 }), padX: fc.integer({ min: 0, max: 8 }), bgMode: fc.constantFrom(...BG_MODES),
  bevelOn: fc.boolean(), bevel: fc.integer({ min: 1, max: 5 }),
}).map(({ dir, ...s }) => ({ ...s, sx: dir[0], sy: dir[1] }));
const fontChars = [...GLYPHS.keys()].join('') + 'abcéèàüÉçœ€_@#\u0301😀';
const textArb = fc.string({ unit: fc.constantFrom(...fontChars.split('')), maxLength: 24 });
const idArb = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.string({ unit: fc.constantFrom(...'abz09_.-R '.split('')), maxLength: 8 }),
  fc.constantFrom('raw_x', 'raw', 'vip', '__proto__', 'constructor', '<b>x', '  vip  ', 'a&b'),
);

let shared: LegacyRankPage | null = null;
const legacy = (): LegacyRankPage => (shared ??= legacyRankPage());

/** Each legacy fact line, as the issue code it states, or 'summary'. */
function rankLineCodes(html: string): string[] {
  return html.split('<div>').slice(1).map((l) => {
    if (l.includes('Aucun caractère dessinable')) return 'no-text';
    if (l.includes('Les lettres (')) return 'letters-too-tall';
    if (l.includes('id="idError"')) return 'id-problem';
    if (l.includes('Trop large')) return 'too-wide';
    if (l.includes('id="gapWarn"')) return 'gap';
    if (l.includes('Plus de 16 caractères')) return 'nametag-too-long';
    if (l.includes("joint d'un pixel")) return 'nametag-seams';
    return 'summary';
  });
}

function levelLineCodes(html: string): string[] {
  return html.split('<div>').slice(1).map((l) => {
    if (l.includes('Les chiffres (')) return 'digits-too-tall';
    if (l.includes('Un style ne commence pas')) return 'style-reserved';
    if (l.includes('Trop large')) return 'pieces-too-wide';
    if (l.includes('Plus de 16 caractères')) return 'nametag-too-long';
    if (l.includes('Dégradé horizontal')) return 'horizontal-background';
    if (l.includes("joint d'un pixel")) return 'nametag-seams';
    return 'summary';
  });
}

const escapeHtml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** Rank mode on both sides: pixels, numbers and facts must agree. */
function checkRank(s: BadgeSettings, c: BadgeColours, text: string, typedId: string): void {
  const page = legacy();
  page.set({ ...FORM_DEFAULTS, ...form(s, c), mode: 'rank', text, rankId: typedId });
  const old = page.api.update();
  const mine = renderRank(s, c, text);
  expect(mine.text).toBe(old.text);
  expect(mine.width).toBe(old.width);
  expect([mine.fits, mine.blockH, mine.room]).toEqual([old.fits, old.blockH, old.room]);
  expect(mine.advance).toEqual(old.advance);
  expect(digest(mine.image.data)).toBe(digest(old.canvas.data));
  const f = rankFacts(mine, typedId);
  const html = page.html('facts');
  const codes = (issues: readonly RankIssue[]) => issues.map((i) => i.code);
  expect(rankLineCodes(html)).toEqual([...codes(f.before), 'summary', 'summary', 'summary', ...codes(f.after)]);
  const id = escapeHtml(f.id);
  expect(html).toContain(`<b>${String(f.width)} × 16</b> px — <b>${String(f.cells)}</b> case`);
  expect(html).toContain(`<b>${String(f.guiWidth)}</b> px d'interface de large`);
  expect(html).toContain(`<b>${String(f.guiAdvance)}</b> avec l'espace`);
  expect(html).toContain(`<b>${String(f.prefixCost)}</b> caractères (<code>%beltariacontent_glyph_${id}%</code>), <b>${String(f.rawCost)}</b> en forme brute`);
  for (const issue of [...f.before, ...f.after]) {
    if (issue.code === 'gap') {
      expect(html).toContain(`n'a que ${String(issue.last)} px sur 16`);
      expect(html).toContain(`laisse ${String(issue.gap)} px vides`);
      expect(html).toContain(`Rogner à ${String(issue.trimTo)} px au plus`);
      expect(html).toContain(`jusqu'à ${String(issue.fillTo)} px`);
    }
    if (issue.code === 'id-problem') {
      expect(html).toContain(issue.problem === 'reserved' ? 'ne commence pas par <code>raw_</code>' : `Identifiant <code>${id}</code> invalide`);
    }
    if (issue.code === 'letters-too-tall') expect(html).toContain(`(${String(issue.blockH)} lignes avec contour et ombre) ne tiennent pas dans les ${String(issue.room)} lignes`);
  }
}

/** Level mode on both sides: the twelve pieces, the assembled sample and the facts. */
function checkLevel(s: BadgeSettings, c: BadgeColours, typedStyle: string, typedSample: string): void {
  const page = legacy();
  page.set({ ...FORM_DEFAULTS, ...form(s, c), mode: 'level', style: typedStyle, sample: typedSample });
  const old = page.api.update();
  const mine = renderLevel(s, c);
  expect([mine.fits, mine.blockH, mine.room]).toEqual([old.fits, old.blockH, old.room]);
  expect(mine.pieces.map((p) => [p.name, p.width, digest(p.image.data)])).toEqual(
    old.pieces.map((p: any) => [p.name, p.width, digest(p.canvas.data)]));
  const sample = sampleLevel(typedSample);
  expect(sample).toBe(page.api.sampleLevel());
  const style = styleId(typedStyle);
  expect(style).toBe(page.api.styleId());
  const a = assembleLevel(sample, mine.pieces);
  const b = page.api.assembleLevel(sample, old.pieces);
  expect([a.width, a.cuts, digest(a.image.data)]).toEqual([b.width, b.cuts, digest(b.canvas.data)]);
  const f = levelFacts(mine, style, sample, a.width, s.bgMode);
  const html = page.html('facts');
  const codes = (issues: readonly LevelIssue[]) => issues.map((i) => i.code);
  expect(levelLineCodes(html)).toEqual([...codes(f.before), 'summary', 'summary', 'summary', 'summary', ...codes(f.after)]);
  expect(html).toContain(`bord gauche <b>${String(f.leftWidth)}</b> px, chiffres <b>${String(f.digitMin)}</b> à <b>${String(f.digitMax)}</b> px, bord droit <b>${String(f.rightWidth)}</b> px`);
  expect(html).toContain(`Niveau ${sample} : <b>${String(f.sampleWidth)} × 16</b> px (<b>${String(f.sampleWidth / 2)}</b> px`);
  expect(html).toContain(`Archive <code>${f.archive}</code>`);
  expect(html).toContain(`<code>${f.placeholderTemplate}</code>`);
  expect(html).toContain(`<code>${f.placeholderSample}</code>`);
  expect(html).toContain(`Coût : <b>${String(f.cost)}</b> caractères`);
  for (const issue of f.before) {
    if (issue.code === 'pieces-too-wide') {
      expect(html).toContain(issue.pieces.map((p) => `<code>${p.name}</code> (${String(p.width)} px)`).join(', '));
    }
  }
}

describe('constants and tables match the legacy page', () => {
  it('font, presets, colour codes, geometry', () => {
    const api = legacy().api;
    expect(Object.fromEntries(GLYPHS)).toEqual(api.GLYPHS);
    expect(GLYPH_ROWS).toBe(api.GLYPH_ROWS);
    expect([HEIGHT, CELL, MAX_CELLS, MAX_PIECE]).toEqual([api.HEIGHT, api.CELL, api.MAX_CELLS, api.MAX_PIECE]);
    expect(MC).toEqual(api.MC);
    expect(Object.fromEntries(PRESETS)).toEqual(api.PRESETS);
    expect([...PRESETS.keys()]).toEqual(Object.keys(api.PRESETS));
  });

  it('the defaults are the form\'s initial values', () => {
    const page = legacyRankPage();
    const s = page.api.settings();
    expect({ ...DEFAULT_SETTINGS, bevel: DEFAULT_SETTINGS.bevel / 10 }).toEqual(s);
    const c = Object.fromEntries(Object.keys(DEFAULT_COLOURS).map((k) => [k, FORM_DEFAULTS[k]]));
    expect(c).toEqual(DEFAULT_COLOURS);
  });
});

describe('the existing spec cases, case for case', () => {
  it('advanceOf for widths 1 to 48 (and far beyond)', () => {
    for (let w = 1; w <= 2000; w++) expect(advanceOf(w), `w=${String(w)}`).toEqual(legacy().api.advanceOf(w));
  });

  it('glyphIdProblem on the spec ids', () => {
    for (const id of ['raw_x', 'Bad Id', 'vip', 'a.b-c_1', '', 'raw']) {
      const old: string | null = legacy().api.glyphIdProblem(id);
      const mine = glyphIdProblem(id);
      expect(mine === null, id).toBe(old === null);
      if (mine === 'reserved') expect(old).toContain('raw_');
      if (mine === 'invalid') expect(old).toContain('invalide');
    }
  });

  it('the default badge "Légendaire", the 12-px "A", and "A" trimmed to half a cell', () => {
    checkRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'Légendaire', '');
    checkRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'A', '');
    const a = renderRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'A');
    expect([a.width, a.advance.gap, a.advance.footprint, a.advance.gui]).toEqual([12, 4, 16, 9]);
    checkRank({ ...DEFAULT_SETTINGS, padX: 0, border: 0 }, DEFAULT_COLOURS, 'A', '');
    expect(renderRank({ ...DEFAULT_SETTINGS, padX: 0, border: 0 }, DEFAULT_COLOURS, 'A').advance.gap).toBe(0);
  });

  it('the spec rank id sequence: Vip, Raw X, Bad Id, <b>x, vip', () => {
    checkRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'Vip', '');
    checkRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'Raw X', '');
    checkRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'Raw X', 'Bad Id');
    checkRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'Raw X', '<b>x');
    checkRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'Raw X', 'vip');
    expect(rankFacts(renderRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'Raw X'), 'vip').placeholder).toBe('%beltariacontent_glyph_vip%');
  });

  it('level mode with style "niveau" and sample 475', () => {
    checkLevel(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'niveau', '475');
    const level = renderLevel(DEFAULT_SETTINGS, DEFAULT_COLOURS);
    expect(levelEntryNames('niveau', level.pieces)).toEqual(['left', ...'0123456789'.split(''), 'right'].map((p) => `niveau_${p}/texture.png`));
    for (const p of level.pieces) expect([p.width <= 8, p.width % 2]).toEqual([true, 0]);
    expect(levelFacts(level, 'niveau', '475', 0, 'flat').cost).toBe(15);
  });

  it('the phone-width case text "Fondateur supreme"', () => {
    checkRank(DEFAULT_SETTINGS, DEFAULT_COLOURS, 'Fondateur supreme', '');
  });

  it('every preset on the default badge and the level pieces', () => {
    for (const c of PRESETS.values()) {
      checkRank(DEFAULT_SETTINGS, c, 'Légendaire', '');
      checkLevel(DEFAULT_SETTINGS, c, 'niveau', '475');
    }
  });
});

describe('generated inputs', () => {
  it('rank badges: pixels, numbers and facts', async () => {
    await fc.assert(fc.property(settingsArb, coloursArb, textArb, idArb, (s, c, t, id) => { checkRank(s, c, t, id); }), { numRuns: 250 });
  });

  it('level pieces, the assembled sample and facts', async () => {
    const styleArb = fc.oneof(fc.string({ maxLength: 10 }), fc.constantFrom('raw_x', 'RAW_', '__x__', 'Niveau 2', ''));
    const sampleArb = fc.oneof(fc.string({ unit: fc.constantFrom(...'0123456789a- '.split('')), maxLength: 9 }), fc.string({ maxLength: 9 }));
    await fc.assert(fc.property(settingsArb, coloursArb, styleArb, sampleArb, (s, c, st, sa) => { checkLevel(s, c, st, sa); }), { numRuns: 150 });
  });

  it('every bevel, corner, border and background combination on one text', () => {
    for (const bgMode of BG_MODES) {
      for (let border = 0; border <= 3; border++) {
        for (let corners = 0; corners <= 2; corners++) {
          for (const innerOn of [false, true]) {
            checkRank({ ...DEFAULT_SETTINGS, bgMode, border, corners, innerOn, bevelOn: true, bevel: 1 + border }, DEFAULT_COLOURS, 'Ab', '');
          }
        }
      }
    }
  });

  it('text helpers: normalize, resizeGlyph, textMask, dilate, letterBlock, frameOf', async () => {
    const api = legacy().api;
    for (const g of GLYPHS.values()) for (let rows = 1; rows <= 20; rows++) expect(resizeGlyph(g, rows)).toEqual(api.resizeGlyph(g, rows));
    await fc.assert(fc.property(fc.string({ maxLength: 30 }), textArb, (a, b) => {
      expect(normalize(a)).toBe(api.normalize(a));
      expect(normalize(b)).toBe(api.normalize(b));
    }), { numRuns: 300 });
    await fc.assert(fc.property(settingsArb, textArb, (s, t) => {
      const text = normalize(t);
      const glyphs = text.split('').map((ch) => GLYPHS.get(ch) ?? []);
      const mask = textMask(glyphs, s.weight, s.spacing, s.rows, s.wide);
      expect(mask).toEqual(api.textMask(glyphs, s.weight, s.spacing, s.rows, s.wide));
      expect(dilate(mask)).toEqual(api.dilate(mask));
      const legacySettings = { ...s, bevel: s.bevel / 10 };
      const mine = letterBlock(s, text);
      const old = api.letterBlock(legacySettings, text);
      expect([mine.width, mine.height, mine.letters, mine.halo, mine.shape]).toEqual([old.width, old.height, old.letters, old.halo, old.shape]);
      expect(frameOf(s)).toBe(api.frameOf(legacySettings));
    }), { numRuns: 200 });
  });

  it('ids: glyphIdProblem, rankId, styleId, sampleLevel', async () => {
    const page = legacy();
    await fc.assert(fc.property(idArb, idArb, fc.string({ maxLength: 12 }), (id, text, other) => {
      const old: string | null = page.api.glyphIdProblem(id);
      const mine = glyphIdProblem(id);
      expect(mine === null).toBe(old === null);
      if (mine === 'reserved') expect(old).toContain('ne commence pas par <code>raw_</code>');
      if (mine === 'invalid') expect(old).toContain('invalide');
      page.set({ rankId: id, style: other, sample: other });
      expect(rankId(id, text)).toBe(page.api.rankId(text));
      expect(styleId(other)).toBe(page.api.styleId());
      expect(sampleLevel(other)).toBe(page.api.sampleLevel());
    }), { numRuns: 400 });
  });

  it('colour arithmetic: rgb, hex, scale, mix, tone', async () => {
    const api = legacy().api;
    await fc.assert(fc.property(colourArb, colourArb, fc.double({ min: -2, max: 3, noNaN: true }),
      fc.array(fc.double({ min: -400, max: 700, noNaN: true }), { minLength: 3, maxLength: 3 }), (a, b, t, c) => {
        expect(rgb(a)).toEqual(api.rgb(a));
        expect(hex(c)).toBe(api.hex(c));
        expect(scale(a, t)).toBe(api.scale(a, t));
        expect(mix(a, b, t)).toBe(api.mix(a, b, t));
        expect(tone(a)).toEqual(api.tone(a));
      }), { numRuns: 400 });
  });

  it('rank cuts are the legacy cut columns', () => {
    for (let w = 1; w <= 600; w++) {
      const cuts: number[] = [];
      for (let x = 16; x < w; x += 16) cuts.push(x);
      expect(rankCuts(w)).toEqual(cuts);
    }
  });
});
