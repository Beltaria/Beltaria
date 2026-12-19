// Unit tests of the icon rules on their own: happy path, edges, errors and hostile input.
// Every id, path, text and pixel below stands for something read from the user's folder: untrusted.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { blank, filled, RED, setRGB, vanilla } from '../testing/glyph-fixtures';
import { assemble, type AssembleInput, type GlyphFolder } from './assemble';
import { buildAtlas, cellsOf, checkImage, trimOf } from './atlas';
import { allocate, readChars, sameRuns, writeChars } from './chars';
import { asciiSizeProblem, classifyBatch, idFromFileName, imageIoFormat, normalizePath, vanillaSizesProblem } from './files';
import { checkGlyphId, FIRST, glyph, GlyphRuleError, JOIN, LAST } from './glyph';
import { levelStyleOf } from './level-checks';
import { iconList, iconListChat, levelRender } from './placeholders';
import { charsState, exportEntryNames, fmt, friendlyNote, glyphCosts, iconWarnings, levelCost, retiredIds, selectSubject, subjects } from './report';

const input = (folders: GlyphFolder[], extra: Partial<AssembleInput> = {}): AssembleInput => ({
  folders, packJson: null, charsJson: null, assetPaths: [], vanillaSizes: null, ...extra,
});
const icon = (id: string, w = 16, h = 16): GlyphFolder => ({ id, hasTexture: true, image: filled(w, h, RED), unreadable: null });

describe('icons', () => {
  it('builds a frozen icon with its coloured and raw forms', () => {
    const g = glyph('admin', 0xf910, 3);
    expect(Object.isFrozen(g)).toBe(true);
    expect(g.raw).toBe('\uF910' + JOIN + '\uF911' + JOIN + '\uF912');
    expect(g.text).toBe('\u00a7f' + g.raw);
    expect(g.label).toContain('U+F910');
  });

  it('refuses characters with a rule error naming the id; the id format is checked separately', () => {
    expect(() => glyph('', FIRST)).toThrow(GlyphRuleError);
    expect(() => glyph('x', LAST, 2)).toThrow(/^x : /);
    expect(() => glyph('x', FIRST, 0)).toThrow(GlyphRuleError);
    expect(() => { checkGlyphId('Bad', 'w'); }).toThrow(GlyphRuleError);
    expect(() => { checkGlyphId('raw_x', 'w'); }).toThrow(GlyphRuleError);
    expect(glyph('Bad', FIRST).id).toBe('Bad');
  });

  it('treats ids that collide with object built-ins as ordinary ids', () => {
    const r = assemble(input([icon('__proto__'), icon('constructor'), icon('valueof')]));
    expect(r.fatal).toEqual([]);
    expect([...r.glyphs.keys()].sort()).toEqual(['__proto__', 'constructor', 'valueof']);
    expect(Object.prototype).not.toHaveProperty('first');
    const back = readChars(r.charsOut);
    expect(back.get('__proto__')).toEqual({ first: r.glyphs.get('__proto__')?.first, cells: 1 });
  });
});

describe('pixels at the boundary', () => {
  it('refuses pixel data that does not match the size', () => {
    expect(() => { checkImage({ width: 2, height: 2, data: new Uint8Array(15) }, 'w'); }).toThrow(RangeError);
    expect(() => { checkImage({ width: 0, height: 16, data: new Uint8Array(0) }, 'w'); }).toThrow(/dimensions/);
    expect(() => { checkImage({ width: 1.5, height: 2, data: new Uint8Array(12) }, 'w'); }).toThrow(RangeError);
    expect(() => buildAtlas([{ glyph: glyph('vip', FIRST), image: { width: 16, height: 16, data: new Uint8Array(4) }, what: 'w' }], vanilla())).toThrow(RangeError);
    expect(() => assemble(input([{ id: 'vip', hasTexture: true, image: { width: 16, height: 16, data: [] }, unreadable: null }]))).toThrow(RangeError);
  });

  it('trims transparent columns and counts cells on the kept width', () => {
    const img = blank(40, 16);
    setRGB(img, 3, 0, RED);
    setRGB(img, 20, 15, RED);
    expect(trimOf(img)).toMatchObject({ width: 18, marginLeft: 3, marginRight: 19 });
    expect(cellsOf(img, 'w')).toBe(2);
    expect(trimOf(blank(16, 16))).toBeNull();
    expect(() => cellsOf(blank(16, 16), 'w')).toThrow(GlyphRuleError);
  });

  it('accepts 32 cells and refuses 33', () => {
    expect(cellsOf(filled(16 * 32, 16, RED), 'w')).toBe(32);
    expect(() => cellsOf(filled(16 * 33, 16, RED), 'w')).toThrow(/32 au plus/);
  });
});

describe('memory file', () => {
  it('round-trips any set of runs', async () => {
    await fc.assert(
      fc.property(fc.dictionary(fc.stringMatching(/^[a-z0-9_.-]{1,8}$/), fc.record({ first: fc.integer({ min: 0xe000, max: 0xfdff }), cells: fc.integer({ min: 1, max: 32 }) })), (o) => {
        const runs = new Map(Object.entries(o));
        expect(sameRuns(readChars(writeChars(runs)), runs)).toBe(true);
      }),
    );
  });

  it('keeps the legacy quirks: strict JSON, truncated and infinite cell counts', () => {
    expect(() => readChars("{ 'vip': 1 }")).toThrow(/JSON invalide/);
    expect(readChars('{"vip":{"char":"F900","cells":2.9}}').get('vip')).toEqual({ first: 0xf900, cells: 2 });
    expect(readChars('{"vip":{"char":"F900","cells":1e999}}').get('vip')?.cells).toBe(Infinity);
    expect(() => readChars('{"vip":{"char":"F900","cells":0.5}}')).toThrow(GlyphRuleError);
    expect(readChars(null).size).toBe(0);
  });

  it('writes keys unescaped, as the legacy page does: a quote in a key gives invalid JSON', () => {
    const text = writeChars(new Map([['a"b', { first: FIRST, cells: 1 }]]));
    expect(() => readChars(text)).toThrow(/JSON invalide/);
  });

  it('never places two icons on the same character, whatever the memory says', async () => {
    await fc.assert(
      fc.property(
        fc.dictionary(fc.stringMatching(/^[a-z]{1,3}$/), fc.integer({ min: 1, max: 6 }), { maxKeys: 20 }),
        fc.dictionary(fc.stringMatching(/^[a-z]{1,3}$/), fc.record({ first: fc.integer({ min: FIRST - 4, max: LAST }), cells: fc.integer({ min: 1, max: 6 }) }), { maxKeys: 20 }),
        (cells, memory) => {
          const a = allocate(new Map(Object.entries(cells)), new Map(), new Map(Object.entries(memory)));
          const used = new Set<number>();
          for (const [id, first] of a.firsts) {
            const n = cells[id] ?? 0;
            for (let c = first; c < first + n; c++) {
              expect(used.has(c)).toBe(false);
              used.add(c);
            }
          }
        },
      ),
    );
  });
});

describe('pack assembly', () => {
  it('assembles, then keeps the same characters on the next build', () => {
    const first = assemble(input([icon('vip'), icon('admin', 40)]));
    expect(first.fatal).toEqual([]);
    expect(charsState(first)).toBe('first');
    const again = assemble(input([icon('vip'), icon('admin', 40)], { charsJson: first.charsOut }));
    expect(charsState(again)).toBe('same');
    expect(again.glyphs.get('admin')?.first).toBe(first.glyphs.get('admin')?.first);
    const gone = assemble(input([icon('admin', 40)], { charsJson: first.charsOut }));
    expect(retiredIds(gone)).toEqual(['vip']);
  });

  it('reports a broken memory file and a broken descriptor without throwing', () => {
    expect(charsState(assemble(input([icon('vip')], { charsJson: '{ "vip": ' })))).toBe('broken');
    expect(assemble(input([icon('vip')], { packJson: '{ bad' })).fatal).toHaveLength(1);
    expect(charsState(assemble(input([])))).toBe('nothing');
  });

  it('keeps the legacy quirk: a descriptor whose text is null is accepted', () => {
    expect(assemble(input([icon('vip')], { packJson: 'null' })).fatal).toEqual([]);
  });

  it('throws when the client width table has the wrong length (legacy behaviour)', () => {
    expect(() => assemble(input([icon('vip')], { vanillaSizes: new Uint8Array(3) }))).toThrow();
  });

  it('survives hostile folder ids', () => {
    for (const id of ['../x', 'a/b', '', ' ', '\u0000', 'é', 'A', 'raw_x', 'a b', 'a\\b']) {
      const r = assemble(input([icon(id), icon('ok')]));
      expect(r.glyphs.has(id)).toBe(false);
      expect(r.glyphs.has('ok')).toBe(true);
    }
  });

  it('keeps the legacy rule that accepts the ids "." and ".." (the id pattern allows dots)', () => {
    const r = assemble(input([icon('.'), icon('..')]));
    expect([...r.glyphs.keys()].sort()).toEqual(['.', '..']);
    // The export entry names then climb out of the icon folder: the screen must refuse or rename them.
    expect(exportEntryNames(r, ['..'], false)).toEqual(['glyphs/../texture.png']);
  });
});

describe('placeholders', () => {
  const glyphs = new Map([['vip', glyph('vip', 0xf900)]]);
  it('lists icons for the chat and as structured lines', () => {
    expect(iconList(glyphs).lines[0]).toMatchObject({ id: 'vip', placeholder: '%beltariacontent_glyph_vip%', escaped: '\\uF900' });
    expect(iconListChat(glyphs)?.[0]).toContain('1 icone(s)');
    expect(iconListChat(new Map())).toBeNull();
  });

  it('renders nothing when the style has no pieces, whatever the level text', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 30 }), (level) => {
        expect(levelRender(glyphs, 'or', level)).toBeNull();
      }),
    );
  });
});

describe('dropped files', () => {
  it('finds icons, memory, descriptor and client files by path', () => {
    const b = classifyBatch(['\\pack\\pack.json', 'pack/glyphs/vip/texture.png', 'pack/glyphs/vip/notes.txt', 'pack/glyphs/chars.json', 'pack/assets/minecraft/font/default.json', 'pack/other.txt', 'pack/dir/'], false);
    expect(b.packRoot).toBe('pack/');
    expect(b.files.map((f) => f.kind)).toEqual(['pack', 'icon', 'folder', 'chars', 'ignored', 'ignored', 'skipped']);
    expect(b.assetPaths).toEqual(['assets/minecraft/font/default.json']);
  });

  it('reads a level archive (no glyphs folder, no descriptor) and bare images', () => {
    const b = classifyBatch(['or_left/texture.png', 'Grade VIP.PNG', 'ascii.png'], false);
    expect(b.files).toEqual([
      { kind: 'icon', path: 'or_left/texture.png', id: 'or_left', bareName: false },
      { kind: 'icon', path: 'Grade VIP.PNG', id: 'grade_vip', bareName: true },
      { kind: 'ascii', path: 'ascii.png' },
    ]);
  });

  it('keeps only the font image and width table from the client jar', () => {
    const b = classifyBatch(['assets/minecraft/textures/font/ascii.png', 'assets/minecraft/font/glyph_sizes.bin', 'glyphs/x/texture.png'], true);
    expect(b.files.map((f) => f.kind)).toEqual(['ascii', 'sizes', 'skipped']);
  });

  it('passes traversal-looking ids through untouched; the builder refuses them', () => {
    const b = classifyBatch(['glyphs/../texture.png', '//glyphs/..%2f/texture.png'], false);
    expect(b.files.map((f) => (f.kind === 'icon' ? f.id : f.kind))).toEqual(['..', '..%2f']);
    expect(normalizePath('\\\\a\\b')).toBe('a/b');
  });

  it('checks client files and image signatures', () => {
    expect(asciiSizeProblem(128, 128)).toBeNull();
    expect(asciiSizeProblem(96, 96)).toMatch(/carré/);
    expect(asciiSizeProblem(256, 128)).not.toBeNull();
    expect(vanillaSizesProblem(65536)).toBeNull();
    expect(vanillaSizesProblem(3)).toMatch(/3 octets/);
    expect(imageIoFormat([0x89, 0x50, 0x4e, 0x47])).toBeNull();
    expect(imageIoFormat([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])).toBe('png');
    expect(idFromFileName('C:\\x\\Éclair doré.png')).toBe('eclair_dore');
  });
});

describe('report helpers', () => {
  it('formats numbers the French way', () => {
    expect([fmt(3), fmt(4.5), fmt(1 / 3), fmt(2.1)]).toEqual(['3', '4,5', '0,33', '2,1']);
  });

  it('explains builder notes and stays silent on unknown ones', () => {
    expect(friendlyNote('vip : image haute de 12 px')).toMatch(/Hauteur refusée/);
    expect(friendlyNote('rien')).toBe('');
  });

  it('warns about margins, a wide level piece and a wide last cell', () => {
    const img = blank(20, 16);
    for (let x = 2; x < 11; x++) setRGB(img, x, 0, RED);
    const piece = iconWarnings(img, true);
    expect(piece.warnings.map((w) => w.code)).toEqual(['level-piece', 'margins']);
    const wide = iconWarnings(filled(25, 16, RED), false);
    expect(wide.warnings.map((w) => w.code)).toEqual(['last-cell-gap']);
    expect(iconWarnings(filled(12, 12, RED), false).warnings).toEqual([]);
  });

  it('picks preview subjects and keeps the current one', () => {
    const r = assemble(input(['or_left', 'or_0', 'or_1', 'or_2', 'or_3', 'or_4', 'or_5', 'or_6', 'or_7', 'or_8', 'or_9', 'or_right'].map((id) => icon(id, 8))));
    const ids = [...r.glyphs.keys()];
    const list = subjects(r, ids);
    expect(list.at(-1)).toEqual({ kind: 'level', key: 'l:or', style: 'or', missing: [] });
    expect(selectSubject(list, 'g:or_5')).toBe('g:or_5');
    expect(selectSubject(list, 'g:gone')).toBe('g:or_0');
    expect(selectSubject(list.filter((s) => s.kind === 'level'), '')).toBe('l:or');
    expect(levelStyleOf('or_5', ids)?.style).toBe('or');
    expect(levelStyleOf('vip', ids)).toBeNull();
  });

  it('counts placeholder costs and the export entries', () => {
    expect(glyphCosts(glyph('vip', FIRST))).toEqual({ text: 3, raw: 1, tag: 4, tagFits: true });
    expect(glyphCosts(glyph('long', FIRST, 7)).tagFits).toBe(false);
    expect(levelCost(3)).toBe(15);
    const r = assemble(input([icon('vip'), icon('admin')]));
    expect(exportEntryNames(r, ['vip', 'admin', 'vip', 'absent'], true)).toEqual(['glyphs/admin/texture.png', 'glyphs/vip/texture.png', 'glyphs/chars.json']);
    expect(exportEntryNames(r, [], true)).toEqual([]);
  });
});
