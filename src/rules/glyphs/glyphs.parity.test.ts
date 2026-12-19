// Differential tests: the port against the legacy icon checker's own code, evaluated from its page.
// (a) the inputs of the legacy page's browser tests, case for case; (b) generated inputs.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  atlasView, BLUE, blank, filled, idArb, imageArb, legacyAtlasView, legacyImage, obj, outcome, plain, RED, setRGB, vanilla,
  type MutableImage,
} from '../testing/glyph-fixtures';
import { legacyGlyphs } from '../testing/legacy-glyphs';
import { assemble, type Assembly, type GlyphFolder } from './assemble';
import { BACKSPACE_SIZE, buildAtlas, cellsOf, HEIGHTS, MAX_CELLS, pagePath, pageRGB, size, SIZES_LENGTH, SIZES_PATH, trimOf, type AtlasSource } from './atlas';
import { allocate, parseChar, parseHex, readChars, writeChars, type Run } from './chars';
import { idFromFileName, imageIoFormat } from './files';
import * as M from './font-metrics';
import * as G from './glyph';
import { lastCellGap, levelPieceIssues, levelStyles, PIECES } from './level-checks';
import { escapedHex, iconList, iconListChat, javaTrim, levelDigits, levelRender, placeholder, resolve } from './placeholders';
import * as P from './placeholders';

const L = legacyGlyphs();
const RUNS = { numRuns: 300 };

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return --
   the oracle is untyped legacy JavaScript; every value it returns is compared, never trusted */

const source = (g: G.Glyph, image: MutableImage): AtlasSource => ({ glyph: g, image, what: 'pack.json : glyphs.' + g.id });
const legacySource = (g: G.Glyph, image: MutableImage) => ({ glyph: L.glyph(g.id, g.first, g.cells), image: legacyImage(image), what: 'pack.json : glyphs.' + g.id });

function sameAtlas(sources: [G.Glyph, MutableImage][], v: Uint8Array | null): void {
  const port = outcome(() => atlasView(buildAtlas(sources.map(([g, i]) => source(g, i)), v)));
  const legacy = outcome(() => legacyAtlasView(L.buildAtlas(sources.map(([g, i]) => legacySource(g, i)), v)));
  expect(port).toEqual(legacy);
}

function allocView(a: ReturnType<typeof allocate>) {
  return { firsts: Object.fromEntries(a.firsts), remembered: Object.fromEntries(a.remembered), notes: a.notes, noteIds: a.noteIds };
}

function legacyAllocView(a: any) {
  return { firsts: plain(a.firsts), remembered: plain(a.remembered), notes: a.notes, noteIds: a.noteIds };
}

function sameAllocation(cells: Map<string, number>, imposed: Map<string, number>, remembered: Map<string, Run>): void {
  expect(allocView(allocate(cells, imposed, remembered))).toEqual(legacyAllocView(L.allocate(obj(cells), obj(imposed), obj(remembered))));
}

function assemblyView(a: Assembly) {
  return {
    notes: a.notes,
    fatal: a.fatal,
    imposed: Object.fromEntries(a.imposed),
    cells: Object.fromEntries(a.cells),
    images: [...a.images.keys()].sort(),
    glyphs: Object.fromEntries(a.glyphs),
    remembered: Object.fromEntries(a.remembered),
    allocation: a.allocation && allocView(a.allocation),
    charsOut: a.charsOut,
    charsChanged: a.charsChanged,
    charsInput: a.charsInput,
    charsBroken: a.charsBroken,
    atlas: a.atlas && atlasView(a.atlas),
    collisions: a.collisions,
  };
}

function legacyAssemblyView(a: any) {
  return {
    notes: a.notes,
    fatal: a.fatal,
    imposed: plain(a.imposed),
    cells: plain(a.cells),
    images: Object.keys(a.images).sort(),
    glyphs: plain(a.glyphs),
    remembered: plain(a.remembered),
    allocation: a.allocation && legacyAllocView(a.allocation),
    charsOut: a.charsOut,
    charsChanged: a.charsChanged,
    charsInput: a.charsInput,
    charsBroken: a.charsBroken,
    atlas: a.atlas && legacyAtlasView(a.atlas),
    collisions: a.collisions,
  };
}

interface AssembleCase {
  folders: GlyphFolder[];
  packJson?: string | null;
  charsJson?: string | null;
  assetPaths?: string[];
  vanillaSizes?: Uint8Array | null;
}

function sameAssembly(c: AssembleCase): Assembly | null {
  let result: Assembly | null = null;
  const port = outcome(() => {
    result = assemble({
      folders: c.folders,
      packJson: c.packJson ?? null,
      charsJson: c.charsJson ?? null,
      assetPaths: c.assetPaths ?? [],
      vanillaSizes: c.vanillaSizes ?? null,
    });
    return assemblyView(result);
  });
  const legacy = outcome(() =>
    legacyAssemblyView(
      L.assemble({
        folders: c.folders.map((f) => ({ ...f, image: legacyImage(f.image) })),
        packJson: c.packJson,
        charsJson: c.charsJson,
        assetPaths: c.assetPaths,
        vanillaSizes: c.vanillaSizes,
      }),
    ),
  );
  expect(port).toEqual(legacy);
  return result;
}

const folder = (id: string, w: number, h: number): GlyphFolder => ({ id, hasTexture: true, image: filled(w, h, 0xffffaa00 | 0), unreadable: null });

describe('constants match the legacy page', () => {
  it('has the same areas, files, limits and tables', () => {
    expect([G.FIRST, G.LAST, G.LAST_FREE, G.BACKSPACE, G.ZERO_WIDTH, G.JOIN, G.WHITE, G.PRIVATE_FIRST]).toEqual([
      L.FIRST, L.LAST, L.LAST_FREE, L.BACKSPACE, L.ZERO_WIDTH, L.JOIN, L.WHITE, L.PRIVATE_FIRST,
    ]);
    expect([G.DESCRIPTOR, G.GLYPHS, G.GLYPH_RESERVED_PREFIX, G.TEXTURE_FILE, SIZES_PATH, SIZES_LENGTH, MAX_CELLS, BACKSPACE_SIZE]).toEqual([
      L.DESCRIPTOR, L.GLYPHS, L.GLYPH_RESERVED_PREFIX, L.TEXTURE_FILE, L.SIZES_PATH, L.SIZES_LENGTH, L.MAX_CELLS, L.BACKSPACE_SIZE,
    ]);
    expect([...HEIGHTS]).toEqual([...L.HEIGHTS]);
    expect([P.IDENTIFIER, P.GLYPH_PREFIX, P.RAW_PREFIX, P.LEVEL_PREFIX, P.MAX_DIGITS, P.NAMETAG_PREFIX_MAX]).toEqual([
      L.IDENTIFIER, L.GLYPH_PREFIX, L.RAW_PREFIX, L.LEVEL_PREFIX, L.MAX_DIGITS, L.NAMETAG_PREFIX_MAX,
    ]);
    expect(M.ASCII_TABLE).toBe(L.ASCII_TABLE);
    expect(M.ASCII_TABLE).toHaveLength(256);
    expect(M.STYLE_CODES).toBe(L.STYLE_CODES);
    expect([...PIECES]).toEqual([...L.PIECES]);
  });
});

describe('font atlas: the legacy browser cases', () => {
  it('measures and draws every width the same way', () => {
    for (const h of HEIGHTS) for (let w = 1; w <= 2 * h; w++) {
      expect(size(w, h)).toBe(L.size(w, h));
      const s = size(w, h);
      expect([M.unicodeCharWidth(s), M.unicodeAdvance(s), M.unicodeRenderWidth(s)]).toEqual([L.unicodeCharWidth(s), L.unicodeAdvance(s), L.unicodeRenderWidth(s)]);
      expect(M.joinAdvance(w, h)).toBe(L.joinAdvance(w, h));
    }
    expect(M.unicodeAdvance(BACKSPACE_SIZE)).toBe(-1);
    expect(M.unicodeCharWidth(BACKSPACE_SIZE)).toBe(-1);
  });

  it('builds the same files for one icon, a cropped one, a scaled one, a wide one and one past the reserved characters', () => {
    sameAtlas([[G.glyph('vip', 0xf900), filled(16, 16, RED)]], vanilla());
    sameAtlas([[G.glyph('vip', G.FIRST + 5), filled(16, 16, RED)]], vanilla());
    const dot = blank(16, 16);
    for (let x = 4; x <= 9; x++) setRGB(dot, x, 8, x === 4 ? BLUE : RED);
    sameAtlas([[G.glyph('dot', 0xf911), dot]], vanilla());
    const small = filled(8, 8, BLUE);
    setRGB(small, 0, 0, RED);
    sameAtlas([[G.glyph('fine', 0xf900), filled(32, 32, RED)], [G.glyph('small', 0xf901), small]], vanilla());
    const wide = filled(40, 16, RED);
    setRGB(wide, 16, 0, BLUE);
    setRGB(wide, 32, 0, BLUE);
    sameAtlas([[G.glyph('admin', 0xf910, 3), wide]], vanilla());
    sameAtlas([[G.glyph('banniere', 0xfb00, 2), filled(32, 16, RED)]], vanilla());
    sameAtlas([], vanilla());
  });

  it('refuses the same images with the same messages', () => {
    sameAtlas([[G.glyph('douze', 0xf900), filled(12, 12, RED)]], vanilla());
    sameAtlas([[G.glyph('vide', 0xf900), blank(16, 16)]], vanilla());
    sameAtlas([[G.glyph('banniere', 0xf900), filled(16 * 33, 16, RED)]], vanilla());
    sameAtlas([[G.glyph('mal_compte', 0xf900), filled(32, 16, RED)]], vanilla());
    sameAtlas([[G.glyph('admin', 0xf900, 3), filled(48, 16, RED)], [G.glyph('vip', 0xf902), filled(16, 16, RED)]], vanilla());
    sameAtlas([[G.glyph('vip', 0xf900), filled(16, 16, RED)]], null);
    sameAtlas([[G.glyph('vip', 0xf900), filled(16, 16, RED)]], new Uint8Array(100));
  });

  it('reads page pixels the same way', () => {
    const a = buildAtlas([source(G.glyph('vip', 0xf900), filled(16, 16, RED))], vanilla());
    const page = a.pages[0];
    expect(page).toBeDefined();
    if (!page) return;
    for (const [x, y] of [[0, 0], [15, 15], [16, 0], [255, 255]] as const) expect(pageRGB(page, x, y)).toBe(L.pageRGB(page, x, y));
    expect(pagePath(0xfb12)).toBe(L.pagePath(0xfb12));
  });
});

describe('font atlas: generated inputs', () => {
  it('trims, counts cells and builds like the legacy code', async () => {
    await fc.assert(
      fc.property(fc.array(fc.tuple(imageArb, fc.integer({ min: 0xf8f0, max: 0xfe05 })), { minLength: 0, maxLength: 4 }), (items) => {
        for (const [img] of items) {
          expect(trimOf(img)).toEqual(L.trimOf(legacyImage(img)));
          expect(outcome(() => cellsOf(img, 'x'))).toEqual(outcome(() => L.cellsOf(legacyImage(img), 'x')));
        }
        const sources: [G.Glyph, MutableImage][] = [];
        for (const [img, first] of items) {
          const cells = outcome(() => cellsOf(img, 'x'));
          const count = 'ok' in cells ? cells.ok : 1;
          const g = outcome(() => G.glyph('g' + String(first), first, count));
          if ('ok' in g) sources.push([g.ok, img]);
        }
        sameAtlas(sources, vanilla());
      }),
      { numRuns: 150 },
    );
  });
});

describe('icons: the legacy browser cases', () => {
  it('makes the same icons and refuses the same ones', () => {
    const cases: [string, number, number | undefined][] = [
      ['vip', 0xf900, undefined], ['admin', 0xf910, 3], ['x', 0xdfff, undefined], ['x', G.ZERO_WIDTH, undefined], ['x', G.BACKSPACE, undefined],
      ['x', 0xfafc, 3], ['x', 0xfafe, 3], ['', 0xf900, undefined], ['x', 0xf900, 0], ['long', 0xfdff, 2], ['x', 0xfdfe, 2], ['x', 0xfafc, 2], ['x', 0xfb00, 2],
    ];
    for (const [id, first, cells] of cases) {
      expect(outcome(() => G.glyph(id, first, cells))).toEqual(outcome(() => L.glyph(id, first, cells)));
    }
    const admin = G.glyph('admin', 0xf910, 3);
    for (const i of [-1, 0, 2, 3]) expect(outcome(() => G.glyphCell(admin, i))).toEqual(outcome(() => L.glyphCell(L.glyph('admin', 0xf910, 3), i)));
    expect([G.isGlyph(G.BACKSPACE), G.isGlyph(G.ZERO_WIDTH), G.isIcon(G.BACKSPACE)]).toEqual([L.isGlyph(L.BACKSPACE), L.isGlyph(L.ZERO_WIDTH), L.isIcon(L.BACKSPACE)]);
    expect(G.strip('a\uF900\uFAFF\uFAFEb\uE000')).toBe(L.strip('a\uF900\uFAFF\uFAFEb\uE000'));
    expect([G.codePoint(0xf90a), G.hex(0xe9)]).toEqual([L.codePoint(0xf90a), L.hex(0xe9)]);
  });

  it('agrees on generated ids, characters and widths', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 8 }), fc.integer({ min: 0xdff0, max: 0x10010 }), fc.integer({ min: -2, max: 40 }), (id, first, cells) => {
        expect(outcome(() => G.glyph(id, first, cells))).toEqual(outcome(() => L.glyph(id, first, cells)));
        expect(G.isFree(first, cells)).toBe(L.isFree(first, cells));
        expect([G.isGlyph(first), G.isIcon(first), G.hex(first), G.codePoint(first)]).toEqual([L.isGlyph(first), L.isIcon(first), L.hex(first), L.codePoint(first)]);
        expect(outcome(() => { G.checkGlyphId(id, 'w'); })).toEqual(outcome(() => { L.checkGlyphId(id, 'w'); }));
      }),
      RUNS,
    );
    await fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom('a', 'b', '\uE000', '\uF900', '\uFAFF', '\uFDFF', '\uFE00', '\uDFFF', 'é') }), (text) => {
        expect(G.strip(text)).toBe(L.strip(text));
        expect(G.containsPrivate(text)).toBe(L.containsPrivate(text));
      }),
      RUNS,
    );
  });
});

describe('character allocation: the legacy browser cases', () => {
  const m = <V>(o: Record<string, V>) => new Map(Object.entries(o));
  it('allocates the same way', () => {
    sameAllocation(m({ vip: 1, admin: 3 }), m({}), m({}));
    const full = 0xfafd - G.FIRST;
    sameAllocation(m({ plein: full, rang: 3 }), m({}), m({ plein: { first: G.FIRST, cells: full } }));
    const first = allocate(m({ vip: 1, mvp: 1 }), m({}), m({})).remembered;
    sameAllocation(m({ vip: 1, mvp: 1, aaa: 1 }), m({}), new Map(first));
    const before = allocate(m({ vip: 1, mvp: 2 }), m({}), m({})).remembered;
    sameAllocation(m({ vip: 1, elite: 1 }), m({}), new Map(before));
    const without = allocate(m({ vip: 1, elite: 1 }), m({}), before).remembered;
    sameAllocation(m({ vip: 1, elite: 1, mvp: 2 }), m({}), new Map(without));
    const narrow = allocate(m({ admin: 1, vip: 1 }), m({}), m({})).remembered;
    sameAllocation(m({ admin: 3, vip: 1 }), m({}), new Map(narrow));
    sameAllocation(m({ vip: 1, admin: 1 }), m({ vip: 0xfa00 }), m({}));
    sameAllocation(m({ admin: 2, vip: 1, elite: 1 }), m({ admin: G.FIRST, vip: G.FIRST + 1 }), m({}));
    sameAllocation(m({ grade1: 4 }), m({}), m({ grade1: { first: 0xe000, cells: 4 }, ancienne: { first: 0xe004, cells: 1 } }));
    const crowded = new Map<string, Run>();
    for (let c = G.FIRST; c <= G.LAST_FREE; c += 2) crowded.set('g' + String(c), { first: c, cells: 1 });
    sameAllocation(m({ banniere: 3 }), m({}), crowded);
  });

  it('reads and writes the memory file the same way', () => {
    const runs = m({ vip: { first: 0xf903, cells: 1 }, admin: { first: 0xf900, cells: 3 } });
    expect(writeChars(runs)).toBe(L.writeChars(obj(runs)));
    for (const text of [writeChars(runs), '{ "vip": { "char": "F900" } }', null, '{ "vip": ', '[]', '{"a":1}', '{"a":{"char":"F900","cells":2.9}}', '{"__proto__":{"char":"F900","cells":1}}']) {
      const port = outcome(() => Object.fromEntries(readChars(text)));
      const legacy = outcome(() => plain(L.readChars(text)));
      expect(port).toEqual(legacy);
    }
    for (const raw of ['u+f90a', 'F90A', '0041', G.hex(G.BACKSPACE), 'Z000', 'FAFE', 'FDFF', 'U+E000', 'U+', 12, null]) {
      expect(outcome(() => parseChar(raw, 'x'))).toEqual(outcome(() => L.parseChar(raw, 'x')));
      expect(outcome(() => parseHex(raw, 'x'))).toEqual(outcome(() => L.parseHex(raw, 'x')));
    }
  });
});

describe('character allocation: generated inputs', () => {
  const runArb = fc.record({ first: fc.integer({ min: 0xe000, max: 0xfe10 }), cells: fc.integer({ min: 1, max: 9 }) });
  it('places, refuses and notes like the legacy code', async () => {
    await fc.assert(
      fc.property(
        fc.dictionary(idArb, fc.integer({ min: 1, max: 32 }), { maxKeys: 30 }),
        fc.dictionary(idArb, fc.integer({ min: 0xf8f0, max: 0xfe05 }), { maxKeys: 5 }),
        fc.dictionary(idArb, runArb, { maxKeys: 12 }),
        (cells, imposed, remembered) => {
          sameAllocation(new Map(Object.entries(cells)), new Map(Object.entries(imposed)), new Map(Object.entries(remembered)));
        },
      ),
      RUNS,
    );
  });

  it('reads any memory text and writes any memory like the legacy code', async () => {
    const charText = fc.oneof(fc.constantFrom('F900', 'u+fa00', 'FAFF', 'E000', 'zz', ''), fc.stringMatching(/^[0-9A-Fa-f]{4}$/));
    const entry = fc.oneof(
      fc.record({ char: charText, cells: fc.oneof(fc.integer({ min: -2, max: 40 }), fc.double({ noNaN: true, min: -3, max: 9 }), fc.constant('2')) }),
      fc.record({ char: fc.integer() }),
      fc.constant(null),
      fc.constant([1]),
    );
    const texts = fc.oneof(
      fc.dictionary(idArb, entry, { maxKeys: 6 }).map((o) => JSON.stringify(o)),
      fc.json(),
      fc.string({ maxLength: 20 }),
    );
    await fc.assert(
      fc.property(texts, (text) => {
        expect(outcome(() => Object.fromEntries(readChars(text)))).toEqual(outcome(() => plain(L.readChars(text))));
      }),
      RUNS,
    );
    await fc.assert(
      fc.property(fc.dictionary(idArb, runArb, { maxKeys: 10 }), (o) => {
        const runs = new Map(Object.entries(o));
        expect(writeChars(runs)).toBe(L.writeChars(obj(runs)));
      }),
      RUNS,
    );
  });
});

describe('pack assembly: the legacy browser cases', () => {
  it('assembles the same icons, memory, notes and font', () => {
    sameAssembly({ folders: [folder('vip', 16, 16), folder('admin', 40, 16)] });
    const first = sameAssembly({ folders: [folder('vip', 16, 16)] });
    const second = sameAssembly({ folders: [folder('vip', 16, 16), folder('aaa', 16, 16)], charsJson: first?.charsOut ?? null });
    sameAssembly({ folders: [folder('vip', 16, 16), folder('aaa', 16, 16)], charsJson: second?.charsOut ?? null });
    sameAssembly({ folders: [folder('vip', 16, 16)], packJson: '{ "glyphs": { "vip": { "char": "U+f910" } } }' });
    sameAssembly({ folders: [], packJson: '{ "glyphs": { "vip": { "char": "F900" } } }' });
    sameAssembly({ folders: [folder('ok', 16, 16), folder('vip', 51, 9)] });
    sameAssembly({ folders: [folder('ok', 16, 16), { id: 'vip', hasTexture: false, image: null, unreadable: null }] });
    sameAssembly({ folders: [folder('ok', 16, 16), folder('raw_vip', 16, 16)] });
    for (const pj of [
      '{ "glyphs": { "vip": { "char": "Z000" } } }', '{ "glyphs": { "vip": { "char": "0041" } } }', '{ "glyphs": { "vip": { "char": "E000" } } }',
      '{ "glyphs": { "vip": { "char": "FAFF" } } }', '{ "glyphs": { "vip": "F900" } }', '{ "glyphs": [] }', '[1]', '{ bad', 'null', '{}',
    ]) {
      sameAssembly({ folders: [folder('ok', 16, 16), folder('vip', 16, 16)], packJson: pj });
    }
    sameAssembly({ folders: [folder('vip', 16, 16)], charsJson: '{ "vip": ' });
    sameAssembly({ folders: [folder('grade1', 64, 16)], charsJson: '{ "grade1": { "char": "E000", "cells": 4 } }' });
    sameAssembly({ folders: [folder('vip', 16, 16)], assetPaths: ['assets/minecraft/font/glyph_sizes.bin'] });
    sameAssembly({ folders: [] });
    sameAssembly({ folders: [folder('vip', 16, 16)], vanillaSizes: vanilla() });
    sameAssembly({ folders: [folder('vip', 16, 16)], vanillaSizes: new Uint8Array(3) });
    const f = (id: string, image: MutableImage | null, unreadable: GlyphFolder['unreadable'] = null): GlyphFolder => ({ id, hasTexture: true, image, unreadable });
    sameAssembly({
      folders: [
        f('Majuscule', filled(16, 16, RED)), f('raw_x', filled(16, 16, RED)), f('h12', filled(12, 12, RED)), f('vide', blank(16, 16)),
        f('large', filled(16 * 33, 16, RED)), f('ok32', filled(16 * 32, 16, RED)), f('illisible', null), f('corrompu', null, { kind: 'io', detail: 'x' }),
        f('format', null, { kind: 'format', detail: 'y' }),
      ],
    });
  });
});

describe('pack assembly: generated inputs', () => {
  const folderArb = fc.record({
    id: idArb,
    hasTexture: fc.boolean(),
    image: fc.option(imageArb, { freq: 6 }),
    unreadable: fc.option(fc.record({ kind: fc.constantFrom('format' as const, 'io' as const), detail: fc.constantFrom('a', 'b') }), { freq: 6 }),
  });
  const settingsArb = fc.oneof(
    fc.record({ char: fc.oneof(fc.constantFrom('F900', 'F901', 'FA00', 'FAFE', 'E000', 'u+f9ff', 'zz'), fc.integer()) }),
    fc.record({}),
    fc.constantFrom('F900', 1, null),
  );
  const packArb = fc.option(
    fc.oneof(
      fc.dictionary(idArb, settingsArb, { maxKeys: 4 }).map((g) => JSON.stringify({ glyphs: g })),
      fc.constantFrom('{', '[]', 'null', '{"glyphs":3}', '{"name":"x"}'),
    ),
  );
  it('agrees with the legacy code on folders, descriptor, memory and assets', async () => {
    await fc.assert(
      fc.property(
        fc.array(folderArb, { maxLength: 6 }),
        packArb,
        fc.option(fc.oneof(fc.constantFrom('{ "vip": ', '{}', '{"vip":{"char":"F900","cells":1},"gone":{"char":"F905","cells":2}}', '{"old":{"char":"E000","cells":3}}'), fc.json())),
        fc.subarray([SIZES_PATH, 'assets/minecraft/textures/font/unicode_page_f9.png', 'assets/x.png']),
        (folders, packJson, charsJson, assetPaths) => {
          sameAssembly({ folders, packJson, charsJson, assetPaths });
        },
      ),
      { numRuns: 120 },
    );
  });
});

describe('placeholders and level badges', () => {
  const setup = () => {
    const glyphs = new Map<string, G.Glyph>();
    glyphs.set('or_left', G.glyph('or_left', 0xf900));
    for (let d = 0; d <= 9; d++) glyphs.set('or_' + String(d), G.glyph('or_' + String(d), 0xf901 + d));
    glyphs.set('or_right', G.glyph('or_right', 0xf90b));
    glyphs.set('vip', G.glyph('vip', 0xf910));
    glyphs.set('admin', G.glyph('admin', 0xf911, 2));
    ['tier_or_left', 'tier_or_4', 'tier_or_2', 'tier_or_right'].forEach((id, i) => glyphs.set(id, G.glyph(id, 0xf920 + i)));
    return glyphs;
  };
  const levels = ['475', '1', '999', ' 007 ', '000', '0', '', ' ', '-3', '+3', '1.5', '1,234', '12k', 'abc', '\u0663', '{player_level}', '1234567890', '123456789', '\t12\n'];

  it('renders the legacy cases the same way', () => {
    const glyphs = setup();
    const legacy = obj(glyphs);
    for (const level of levels) for (const style of ['or', 'argent', '', 'tier_or']) {
      expect(levelRender(glyphs, style, level)).toBe(L.levelRender(legacy, style, level));
    }
    for (let level = 0; level <= 10000; level += 7) expect(levelRender(glyphs, 'or', String(level))).toBe(L.levelRender(legacy, 'or', String(level)));
    for (const p of ['glyph_vip', 'glyph_raw_vip', 'glyph_raw_admin', 'level_tier_or_42', 'level_tier_or_43', 'level_42', 'level_', 'level_tier_or_{player_level}', 'glyph_inconnu', 'glyph_raw_inconnu', 'vip', 'glyph_', 'level_or_475']) {
      expect(resolve(glyphs, p)).toBe(L.resolve(legacy, p));
      expect(placeholder(glyphs, p)).toBe(L.placeholder(legacy, p));
    }
    const one = new Map([['admin', G.glyph('admin', 0xf910, 2)]]);
    expect(iconListChat(one)).toEqual(L.commandLines(obj(one)));
    expect(iconListChat(glyphs)).toEqual(L.commandLines(legacy));
    expect(iconListChat(new Map())).toBeNull();
    expect(iconList(new Map()).count).toBe(0);
    expect(L.commandLines({})).toHaveLength(1);
    expect(escapedHex('\uF910\uFAFF\uFAFE\uF911')).toBe(L.escaped('\uF910\uFAFF\uFAFE\uF911'));
  });

  it('agrees on generated levels, styles and parameters', async () => {
    const glyphs = setup();
    const legacy = obj(glyphs);
    const levelArb = fc.oneof(fc.string({ maxLength: 12 }), fc.string({ unit: fc.constantFrom('0', '1', '9', ' ', '\t', '\u00a0', '-'), maxLength: 12 }));
    await fc.assert(
      fc.property(levelArb, fc.constantFrom('or', 'tier_or', 'x', ''), (level, style) => {
        expect(javaTrim(level)).toBe(L.javaTrim(level));
        expect(levelDigits(level)).toBe(L.levelDigits(level));
        expect(levelRender(glyphs, style, level)).toBe(L.levelRender(legacy, style, level));
        const p = 'level_' + style + '_' + level;
        expect(resolve(glyphs, p)).toBe(L.resolve(legacy, p));
      }),
      RUNS,
    );
    await fc.assert(
      fc.property(fc.string({ maxLength: 16 }), (p) => {
        expect(placeholder(glyphs, p)).toBe(L.placeholder(legacy, p));
        expect(escapedHex(p)).toBe(L.escaped(p));
      }),
      RUNS,
    );
  });
});

describe('client font metrics', () => {
  it('agrees on every width byte', () => {
    for (let b = -300; b < 600; b++) {
      expect([M.javaStart(b), M.unicodeCharWidth(b), M.unicodeRenderWidth(b), M.unicodeAdvance(b)]).toEqual([
        L.javaStart(b), L.unicodeCharWidth(b), L.unicodeRenderWidth(b), L.unicodeAdvance(b),
      ]);
    }
    expect(M.mcColorTable()).toEqual(L.mcColorTable());
  });

  it('agrees on generated strings and width tables', async () => {
    const unit = fc.constantFrom('a', 'W', ' ', '\u00a7', 'l', 'L', 'r', 'R', 'k', '0', '\uF900', '\uFAFF', '\uFAFE', 'é', '\u0000', '\u2588');
    await fc.assert(
      fc.property(fc.string({ unit, maxLength: 20 }), fc.uint8Array({ minLength: 256, maxLength: 256 }), (text, table) => {
        const sizeOf = (c: number) => table[c & 255] ?? 0;
        const asciiWidth = (j: number) => (j * 3) % 9;
        expect(M.stringWidth(text, sizeOf, asciiWidth)).toBe(L.stringWidth(text, sizeOf, asciiWidth));
        expect(M.drawnAdvance(text, sizeOf, asciiWidth)).toBe(L.drawnAdvance(text, sizeOf, asciiWidth));
        for (let i = 0; i < text.length; i++) {
          const c = text.charCodeAt(i);
          expect(M.charWidth(c, sizeOf, asciiWidth)).toBe(L.charWidth(c, sizeOf, asciiWidth));
          expect(M.asciiIndex(c)).toBe(L.asciiIndex(c));
        }
      }),
      RUNS,
    );
    await fc.assert(
      fc.property(fc.constantFrom(128, 256), fc.integer({ min: 1, max: 0x7fffffff }), (side, seed) => {
        const img = blank(side, side);
        let s = seed;
        for (let i = 3; i < img.data.length; i += 4 * 7) {
          s = (Math.imul(s, 1103515245) + 12345) >>> 0;
          img.data[i] = s & 1 ? 255 : 0;
        }
        expect(M.asciiWidths(img.data, side, side)).toEqual(L.asciiWidths(img.data, side, side));
      }),
      { numRuns: 20 },
    );
  });
});

describe('level piece checks', () => {
  it('agrees on the legacy cases and on every small size', () => {
    for (const [w, h] of [[9, 16], [7, 16], [8, 16], [6, 32], [3, 8], [25, 16], [40, 16]] as const) {
      expect(levelPieceIssues(w, h)).toEqual(L.levelPieceIssues(w, h));
      expect(lastCellGap(w, h)).toEqual(L.lastCellGap(w, h));
    }
    for (const h of [8, 16, 32, 64, 9]) for (let w = 1; w <= 3 * h; w++) {
      expect(levelPieceIssues(w, h)).toEqual(L.levelPieceIssues(w, h));
      expect(lastCellGap(w, h)).toEqual(L.lastCellGap(w, h));
    }
  });

  it('finds the same level styles', async () => {
    expect(levelStyles(['or_left', 'or_0', 'or_1', 'grade_1', 'vip'])).toEqual(L.levelStyles(['or_left', 'or_0', 'or_1', 'grade_1', 'vip']));
    const piece = fc.constantFrom('_left', '_right', '_0', '_5', '_9', '_10', '', '_x');
    await fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom('or', 'a_b', '_', 'x', '__proto__'), piece).map(([s, p]) => s + p), { maxLength: 20 }), (ids) => {
        expect(levelStyles(ids)).toEqual(L.levelStyles(ids));
      }),
      RUNS,
    );
  });
});

describe('dropped files', () => {
  it('detects the same image formats and derives the same ids', async () => {
    await fc.assert(
      fc.property(
        fc.oneof(fc.uint8Array({ maxLength: 10 }), fc.constantFrom([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0], [0x89, 0x50, 0x4e, 0x47], [0xff, 0xd8, 0xff], [0x47, 0x49, 0x46, 0x38], [0x42, 0x4d]).map((a) => Uint8Array.from(a))),
        (bytes) => {
          expect(imageIoFormat(bytes)).toBe(L.imageIoFormat(bytes));
        },
      ),
      RUNS,
    );
    for (const name of ['Grade VIP.png', 'a/b\\Éclair.PNG', 'noext', '.hidden', 'x.tar.gz', '']) expect(idFromFileName(name)).toBe(L.idFromFileName(name));
    await fc.assert(
      fc.property(fc.string({ maxLength: 16 }), (name) => {
        expect(idFromFileName(name)).toBe(L.idFromFileName(name));
      }),
      RUNS,
    );
  });
});
