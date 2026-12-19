// Unit tests of the item rules: what the browser tests assert, the editor rules that only lived in the
// page's UI code (no oracle for them), and hostile input from a user's folder.
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-non-null-assertion --
   broken inputs are built by mutating untyped copies of the synthetic fixtures, whose keys are fixed */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { writeZip } from '../../core/zip-write';
import { ZipError } from '../../core/zip-error';
import { copy, PACK, parsePack, WING_MODEL } from '../testing/item-fixtures';
import { buildEntry } from './build-entry';
import { fr, ItemRuleError, jsonText } from './common';
import { LIMITS } from './constants';
import { parseTurnText, setShift, setSlotComponent } from './edit';
import {
  commit, EDIT_LIMITS, fmtPx, HIST_MAX, newHistory, outOfLimits, readNum, redo, round4, shiftLimits, snapChanged, turnText, undo,
} from './editor-state';
import {
  currentDisplay, entryPath, findPackPath, flatImageName, indexArmor, indexEntries, normPath, readPackText, textureSlot, textureSlotFor,
} from './folder';
import { gizmoInverse } from './gizmo';
import { javaFloat, replaceEntry } from './json-text';
import { readModel } from './model-reader';
import { buildOreEntry, orePackProblems } from './ores';
import { readEntry } from './pack-entry';
import { armorProblem, convertSkin, sortFrameFiles, voxelCells, voxelFrameCount, voxelFrameHeight, voxelInGameScale, type RgbaImage } from './pixels';
import { contextPrefix } from './render-chain';
import { zipFiles } from './zip-files';

const rgba = (width: number, height: number, fill: [number, number, number, number] = [0, 0, 0, 0]): RgbaImage => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(fill, i * 4);
  return { width, height, data };
};
const pixel = (img: RgbaImage, x: number, y: number): number[] => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
const setPixel = (img: RgbaImage, x: number, y: number, v: number[]): void => { img.data.set(v, (y * img.width + x) * 4); };

// A source file name, a `Class.CONSTANT` reference or a server folder path.
const PRIVATE_NAME = /\.java\b|\b[A-Z][a-z]+[A-Z][A-Za-z]*\.[A-Z][A-Z_]+\b|plugins\//;

describe('model.json reading', () => {
  it('accepts the wing model and refuses each broken variant with a French message', () => {
    expect(() => readModel(JSON.stringify(WING_MODEL))).not.toThrow();
    const m = copy(WING_MODEL) as any;
    m.parent = 'item/generated';
    expect(() => readModel(JSON.stringify(m))).toThrow(/« parent » refusé/);
    const b = copy(WING_MODEL) as any;
    b.elements[1].to = [33, 16, 8];
    expect(() => readModel(JSON.stringify(b))).toThrow("hors bornes à l'indice 0 : 33, attendu entre -16 et 32");
    expect(() => readModel('{ "elements": [ }')).toThrow(ItemRuleError);
    expect(() => readModel('{ "elements": [ }')).toThrow(/JSON invalide/);
  });

  it('hostile input: non-string, non-object roots, NaN-like values, __proto__ keys', () => {
    for (const t of [null, 42, '[]', '"x"', 'null', '{"elements":"no"}', '{"elements":[{"from":[1e999,0,0],"to":[0,0,0],"faces":{}}]}']) {
      expect(() => readModel(t)).toThrow(ItemRuleError);
    }
    const proto = '{"__proto__":{"polluted":true},"textures":{"0":"./texture"},"elements":[{"from":[0,0,0],"to":[1,1,1],"faces":{"north":{"uv":[0,0,1,1],"texture":"#0"}}}]}';
    expect(() => readModel(proto)).not.toThrow();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('no message names a private source file or class', () => {
    const msgs: string[] = [];
    const tryIt = (fn: () => unknown) => { try { fn(); } catch (e) { msgs.push((e as Error).message); } };
    const m = copy(WING_MODEL) as any;
    m.elements[0].from = [-17, 0, 0];
    tryIt(() => readModel(JSON.stringify(m)));
    tryIt(() => readEntry('wings', 'w', { gui: { fit: 40 } }, 'x'));
    tryIt(() => readEntry('wings', 'w', { head: { translation: [0, 0, 0], scale: [9, 9, 9] } }, 'x'));
    const r = buildEntry({ category: 'wings', id: 'w', entry: { head: { scale: [5, 5, 5], translation: [0, 30, 0] } }, folders: { wings: 'x' }, modelText: JSON.stringify(WING_MODEL), files: ['model.json', 'texture.png'] });
    msgs.push(...r.errors.map((e) => e.text), ...r.warnings.map((e) => e.text), ...r.notes.map((e) => e.text));
    msgs.push(...orePackProblems({ ores: { mithril: {}, oak_wood: 3 } }, null).map((p) => p.text));
    expect(msgs.length).toBeGreaterThan(4);
    for (const t of msgs) expect(t).not.toMatch(PRIVATE_NAME);
  });
});

describe('pack.json entries and edits', () => {
  it('reads turns and refuses front with rotation', () => {
    expect(readEntry('wings', 'w', { thirdperson: { turn: [[0, 90, 0], [0, 0, -45]] } }, 'b').fits.slots.thirdperson?.turns).toEqual([[0, 90, 0], [0, 0, -45]]);
    expect(() => readEntry('wings', 'w', { gui: { front: true, rotation: [0, 0, 0] } }, 'b')).toThrow("« front » et « rotation » s'excluent");
    expect(() => readEntry('wings', 'Fairy Wings', {}, 'x')).toThrow(ItemRuleError);
  });

  it('setSlotComponent keeps key order, removes emptied contexts, never mutates its input', () => {
    const entry = parsePack().wings!.test_wings!;
    const before = JSON.stringify(entry);
    const c = setSlotComponent(entry, 'gui', 'front', null);
    const d = setSlotComponent(c.entry, 'gui', 'rotation', [10, 20, 30]);
    expect(d.ok).toBe(true);
    expect(Object.keys(d.entry as object)).toEqual(['shift', 'head', 'gui', 'source']);
    expect(Object.keys(setSlotComponent(entry, 'head', 'translation', null).entry as object)).toEqual(['shift', 'gui', 'source']);
    expect(setSlotComponent(entry, 'gui', 'rotation', [0, 0, 0]).ok).toBe(false);
    expect(setSlotComponent(entry, 'thirdperson_righthand', 'scale', [1, 1, 1]).ok).toBe(false);
    expect(JSON.stringify(entry)).toBe(before);
  });

  it('edits refuse non-finite values and a primitive entry fails like the legacy page', () => {
    expect(setSlotComponent({}, 'head', 'scale', [1, Number.NaN, 1]).ok).toBe(false);
    expect(setSlotComponent({}, 'head', 'translation', [Infinity, 0, 0]).ok).toBe(false);
    expect(setShift({}, [0, 1]).ok).toBe(false);
    expect(setShift(null, [0, 1, 2]).entry).toEqual({ shift: [0, 1, 2] });
    expect(() => setShift(true, [0, 1, 2])).toThrow(TypeError);
    expect(() => setSlotComponent('x', 'head', 'scale', [1, 1, 1])).toThrow(TypeError);
  });

  it('parseTurnText accepts the three written forms', () => {
    expect(parseTurnText('0, 0, -45')).toEqual({ ok: true, value: [0, 0, -45] });
    expect(parseTurnText('0,90,0 ; 0,0,-45')).toEqual({ ok: true, value: [[0, 90, 0], [0, 0, -45]] });
    expect(parseTurnText('[[0,90,0],[0,0,-45]]').ok).toBe(true);
    expect(parseTurnText('0, 0').ok).toBe(false);
  });
});

describe('pack.json rewrite', () => {
  it('only the entry changes, LF and CRLF kept', () => {
    const obj = parsePack();
    const edited = setSlotComponent(obj.wings!.test_wings, 'head', 'translation', [0, -20, 0]).entry;
    expect(replaceEntry(PACK, 'wings', 'test_wings', obj.wings!.test_wings)).toBe(PACK);
    const want = '"head": { "translation": [0, -20, 0] }';
    expect(replaceEntry(PACK, 'wings', 'test_wings', edited)).toBe(PACK.replace('"head": { "translation": [0, -23, 0] }', want));
    const crlf = PACK.replace(/\n/g, '\r\n');
    expect(replaceEntry(crlf, 'wings', 'test_wings', edited)).toBe(crlf.replace('"head": { "translation": [0, -23, 0] }', want));
    expect(Object.keys((JSON.parse(replaceEntry(PACK, 'auras', 'halo', {})) as object))).toContain('auras');
  });

  it('a rewrite is always valid JSON that reads back the new entry', async () => {
    await fc.assert(fc.property(fc.dictionary(fc.string(), fc.jsonValue({ maxDepth: 2 }), { maxKeys: 4 }), fc.string({ minLength: 1 }), (entry, id) => {
      const out = replaceEntry(PACK, 'wings', id, entry);
      const parsed = JSON.parse(out) as { wings: Record<string, unknown> };
      expect(JSON.stringify(Object.getOwnPropertyDescriptor(parsed.wings, id)?.value)).toBe(JSON.stringify(JSON.parse(JSON.stringify(entry))));
    }), { numRuns: 150 });
  });

  it('refuses a pack.json whose root is not an object', () => {
    expect(() => replaceEntry('[]', 'wings', 'a', {})).toThrow(ItemRuleError);
    expect(() => replaceEntry('{ "wings": [1] }', 'wings', 'a', {})).toThrow(ItemRuleError);
  });

  it('javaFloat writes Java float text, legacy quirks pinned', () => {
    expect(javaFloat(0.1)).toBe('0.1');
    expect(javaFloat(-0)).toBe('0');
    expect(javaFloat(1e-4)).toBe('1.0E-4');
    expect(javaFloat(12345678)).toBe('12345678');
    expect(javaFloat(0.5881242)).toBe('0.5881242');
    // Rule ported as is: a float overflow is written as "Infinity.0ENaN" (Java would write "Infinity").
    expect(javaFloat(1e39)).toBe('Infinity.0ENaN');
    expect(javaFloat(Number.NaN)).toBe('NaN');
  });
});

describe('ores', () => {
  it('unknown host refuses the whole pack; a wrong case is accepted but never applied', () => {
    const r = buildOreEntry({ id: 'mithril_ore', entry: {}, declared: true, folders: {}, files: ['texture.png'] });
    expect(r.ok).toBe(false);
    expect(r.errors[0]?.text).toContain("refuse l'assemblage du pack ENTIER");
    const c = buildOreEntry({ id: 'Smooth_Stone', entry: { thirdperson: { scale: [0.2, 0.2, 0.2] } }, declared: true, folders: {}, files: ['texture.png'] });
    expect(c.ok).toBe(true);
    expect(c.warnings[0]?.text).toContain("il n'est jamais appliqué");
  });
  it('hostile pack values never throw', async () => {
    await fc.assert(fc.property(fc.jsonValue({ maxDepth: 3 }), (v) => {
      expect(() => orePackProblems(v, null)).not.toThrow();
      expect(() => orePackProblems({ ores: v }, null)).not.toThrow();
    }), { numRuns: 150 });
  });
});

describe('render chain and handle', () => {
  it('an unknown context or handle mode is a contextual error', () => {
    const t = { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] } as const;
    expect(() => contextPrefix('nope', t)).toThrow('Contexte inconnu : nope');
    expect(() => gizmoInverse('gui', t, {}, { mode: 'nope' } as never)).toThrow(ItemRuleError);
  });
});

describe('editor rules (UI-only in the legacy page)', () => {
  it('slider limits are the plugin limits', () => {
    expect(EDIT_LIMITS.translation).toEqual({ min: -24, max: 24, step: 0.05 });
    expect(EDIT_LIMITS.scale.max).toBe(LIMITS.MAX_SCALE);
    expect(EDIT_LIMITS.fit).toEqual({ min: 0.25, max: 32, step: 0.25 });
  });

  it('round4, readNum, outOfLimits, turnText, fmtPx', () => {
    expect(round4(-0.00001)).toBe(0);
    expect(Object.is(round4(-0.00001), -0)).toBe(false);
    expect(round4(1.23456)).toBe(1.2346);
    expect(readNum('1,5')).toBe(1.5);
    expect(readNum('2.5px')).toBe(2.5);
    expect(readNum('abc')).toBeNull();
    expect(readNum('Infinity')).toBeNull();
    expect(readNum('')).toBeNull();
    expect(outOfLimits({ min: -24, max: 24 }, 24 + 1e-10)).toBe(false);
    expect(outOfLimits({ min: -24, max: 24 }, 24.001)).toBe(true);
    expect(outOfLimits({ min: null, max: 24 }, 1000)).toBe(false);
    expect(turnText([0, 0, -45])).toBe('0, 0, -45');
    expect(turnText([[0, 90, 0], [0, 0, -45]])).toBe('0, 90, 0 ; 0, 0, -45');
    expect(turnText('x')).toBe('');
    expect(fmtPx(12.345)).toBe('12,35');
    expect(fmtPx(8)).toBe('8');
  });

  it('snapChanged keeps an unmoved axis and applies a floor', () => {
    expect(snapChanged([1.03, 2, 3.13], [1, 2, 3], 0.25)).toEqual([1, 2, 3.25]);
    expect(snapChanged([0.33, 5, 5], [0.33 + 5e-8, 5, 5], 0.25)).toEqual([0.33 + 5e-8, 5, 5]);
    expect(snapChanged([0.01, 1, 1], [1, 1, 1], 0.05, 0.05)).toEqual([0.05, 1, 1]);
  });

  it('shiftLimits keeps every corner in [-16 ; 32], falls back without a model or room', () => {
    const lim = shiftLimits({ elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: {} }] as never });
    expect(lim[0]).toEqual({ min: -16, max: 16, step: 0.05, bc: true });
    const wide = shiftLimits({ elements: [{ from: [-16, -4, 2.02], to: [32, 8, 4], faces: {} }] as never });
    expect(wide[0]).toEqual({ min: 0, max: 0, step: 0.05, bc: true });
    expect(wide[2]).toEqual({ min: -18, max: 28, step: 0.05, bc: true });
    expect(shiftLimits(null)[1]).toEqual({ min: -16, max: 16, step: 0.05, bc: false });
  });

  it('history: commit only on change, undo/redo, cap at HIST_MAX, a gesture in progress is committed first', () => {
    let h = newHistory({ a: 1 });
    expect(commit(h, { a: 1 })).toBe(h);
    h = commit(h, { a: 2 });
    const u = undo(h, { a: 3 }); // { a: 3 } not committed yet: committed, then undone
    expect(u.moved).toBe(true);
    expect(u.entry).toEqual({ a: 2 });
    const r = redo(u.history, u.entry);
    expect(r.entry).toEqual({ a: 3 });
    expect(redo(r.history, r.entry).moved).toBe(false);
    let big = newHistory(0);
    for (let i = 1; i <= HIST_MAX + 5; i++) big = commit(big, i);
    expect(big.undo.length).toBe(HIST_MAX);
    expect(big.undo[0]).toBe('5');
    expect(commit(u.history, { a: 9 }).redo).toEqual([]);
  });
});

describe('folder reading', () => {
  it('paths: normalised, pack.json outside entry folders, entry paths', () => {
    expect(normPath('.\\a\\b')).toBe('a/b');
    expect(normPath('//x/y')).toBe('x/y');
    expect(findPackPath(['x/wings/a/pack.json', 'deep/dir/pack.json', 'pack.json'])).toBe('pack.json');
    expect(findPackPath(['wings/a/pack.json'])).toBeNull();
    expect(entryPath('wings/test_wings/model.json')).toMatchObject({ category: 'wings', id: 'test_wings', file: 'model.json' });
    // Rule ported as is: the id pattern allows dots, so '..' is a valid id for the legacy rules. Whoever
    // joins an id into a write path must refuse it; the rules do not.
    expect(entryPath('wings/../model.json')).toMatchObject({ category: 'wings', id: '..' });
    expect(() => readEntry('wings', '..', {}, 'x')).not.toThrow();
    expect(entryPath('model.json')).toBeNull();
  });

  it('readPackText returns structured data, never a thrown error', () => {
    expect(readPackText(PACK).ok).toBe(true);
    expect(readPackText('[1]')).toEqual({ ok: false, detail: 'objet attendu à la racine' });
    const bad = readPackText('{ "a": ');
    expect(bad.ok).toBe(false);
  });

  it('indexEntries: folders, ores, declared-only entries, loose files', () => {
    const pack = parsePack();
    const idx = indexEntries(['src/wings/test_wings/model.json', 'src/wings/test_wings/texture.png', 'src/ores/oak_wood/texture.png'], pack);
    const keys = idx.entries.map((e) => e.key);
    expect(keys).toEqual(['wings/other_wings', 'wings/test_wings', 'items/flat_sword', 'items/temoin', 'ores/oak_wood']);
    const tw = idx.entries.find((e) => e.key === 'wings/test_wings')!;
    expect(tw).toMatchObject({ dir: 'src/wings/test_wings/', hasModel: true, declared: true, loose: false });
    const loose = indexEntries(['my_wings/model.json', 'my_wings/texture.png', 'my_wings/notes.txt'], null);
    expect(loose.entries[0]).toMatchObject({ key: '*loose', id: 'my_wings', category: 'wings', names: ['model.json', 'texture.png'] });
    expect(indexEntries(['Bad Name/model.json'], pack)).toMatchObject({ looseUndeclared: true });
  });

  it('indexEntries on hostile paths and packs never throws', async () => {
    const seg = fc.constantFrom('wings', 'ores', 'armor', '__proto__', 'constructor', '..', 'model.json', 'texture.png', 'x');
    await fc.assert(fc.property(fc.array(fc.array(seg, { minLength: 1, maxLength: 4 }).map((a) => a.join('/')), { maxLength: 6 }), fc.option(fc.dictionary(fc.constantFrom('wings', 'ores', 'items', '__proto__'), fc.jsonValue({ maxDepth: 2 })), { nil: null }), (paths, pack) => {
      expect(() => indexEntries(paths, pack)).not.toThrow();
    }), { numRuns: 200 });
  });

  it('indexArmor pairs layers, layer.png serving both', () => {
    expect(indexArmor(['armor/b/layer.png', 'x/armor/a/layer_1.png', 'armor/c/layer_2.png'])).toEqual([
      { name: 'a', l1: 'x/armor/a/layer_1.png', l2: null, problem: 'layer_2.png absente (ni layer.png)' },
      { name: 'b', l1: 'armor/b/layer.png', l2: 'armor/b/layer.png', problem: '' },
      { name: 'c', l1: null, l2: 'armor/c/layer_2.png', problem: 'layer_1.png absente (ni layer.png)' },
    ]);
  });

  it('texture slots, flat image, face references', () => {
    expect(textureSlot('texture.png')).toBe('');
    expect(textureSlot('texture_3.png')).toBe('_3');
    expect(textureSlot('texture_old.png')).toBeNull();
    expect(flatImageName(['bow_pulling_0.png', 'bow_standby.png'])).toBe('bow_standby.png');
    expect(flatImageName(['bow_pulling_0.png'])).toBe('bow_pulling_0.png');
    expect(flatImageName(['notes.txt'])).toBeNull();
    const model = { textures: { 0: './texture', 1: '#0', 2: './texture_2', loop: '#loop' } } as never;
    expect(textureSlotFor('#1', model)).toBe('');
    expect(textureSlotFor('#2', model)).toBe('_2');
    expect(textureSlotFor('#loop', model)).toBeNull();
    // Own keys only: an inherited name is a missing texture, not a crash.
    expect(textureSlotFor('#constructor', model)).toBeNull();
    expect(textureSlotFor('#__proto__', model)).toBeNull();
    expect(textureSlotFor('./oak_wood', { textures: {} }, 'oak_wood')).toBe('');
  });

  it('currentDisplay: identity for unwritten contexts, vanilla for a flat image', () => {
    const r = buildEntry({ category: 'wings', id: 'test_wings', entry: parsePack().wings!.test_wings, folders: { wings: 'x' }, modelText: JSON.stringify(WING_MODEL), files: ['model.json', 'texture.png'] });
    const d = currentDisplay(r, false)!;
    expect(d.gui3d).toBe(true);
    expect(d.display.ground).toEqual({ rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] });
    const flat = buildEntry({ category: 'items', id: 's', entry: { material: 'diamond_sword' }, folders: { items: 'g' }, modelText: null, files: ['texture.png'] });
    expect(currentDisplay(flat, true)?.gui3d).toBe(false);
    expect(currentDisplay(flat, false)).toBeNull();
    expect(currentDisplay(null, true)).toBeNull();
  });
});

describe('pixels', () => {
  it('convertSkin: 64x32 gets mirrored left limbs and a 64x64 size; input untouched', () => {
    const skin = rgba(64, 32, [10, 20, 30, 255]);
    setPixel(skin, 4, 20, [200, 0, 0, 255]); // right leg, front face, top-left
    const before = [...skin.data];
    const out = convertSkin(skin);
    expect([out.width, out.height]).toEqual([64, 64]);
    expect(pixel(out, 23, 52)).toEqual([200, 0, 0, 255]); // mirrored into the left leg front
    expect([...skin.data]).toEqual(before);
  });

  it('convertSkin: overlay cleared only when fully opaque, forced-opaque areas', () => {
    const full = convertSkin(rgba(64, 64, [1, 2, 3, 255]));
    expect(pixel(full, 40, 4)[3]).toBe(0); // hat area, fully opaque before: cleared
    const holed = rgba(64, 64, [1, 2, 3, 255]);
    setPixel(holed, 40, 4, [0, 0, 0, 0]);
    expect(pixel(convertSkin(holed), 41, 4)[3]).toBe(255); // a hole somewhere: kept
    expect(pixel(convertSkin(rgba(64, 64)), 4, 4)[3]).toBe(255); // head forced opaque
  });

  it('convertSkin refuses other sizes and inconsistent data', () => {
    expect(() => convertSkin(rgba(32, 32))).toThrow(ItemRuleError);
    expect(() => convertSkin({ width: 64, height: 64, data: new Uint8ClampedArray(10) })).toThrow(/octets/);
    expect(() => convertSkin({ width: -64, height: 64, data: new Uint8ClampedArray(0) })).toThrow(/invalides/);
    expect(() => convertSkin({ width: Number.NaN, height: 64, data: new Uint8ClampedArray(0) })).toThrow(ItemRuleError);
  });

  it('armorProblem: any 2:1 size is fine', () => {
    expect(armorProblem(64, 32, 'layer_1')).toBeNull();
    expect(armorProblem(512, 256, 'layer_1')).toBeNull();
    expect(armorProblem(64, 64, 'layer_2')).toMatchObject({ which: 'layer_2', width: 64, height: 64 });
    expect(armorProblem(64, 64, 'layer_2')?.text).not.toMatch(PRIVATE_NAME);
  });

  it('voxel frames and cells', () => {
    expect(voxelFrameCount(16, 64)).toBe(4);
    expect(voxelFrameCount(16, 40)).toBe(1);
    expect(voxelFrameHeight(16, 64)).toBe(16);
    expect(voxelFrameHeight(16, 40)).toBe(40);
    const img = rgba(2, 2);
    setPixel(img, 0, 0, [255, 0, 0, 255]);
    setPixel(img, 1, 1, [0, 0, 255, 10]); // alpha 10: not a cell
    expect(voxelCells(img, 0, 0, 2, 2)).toEqual([{ x: -0.5, y: 0.5, color: 0xff0000 }]);
    expect(voxelCells(img, 5, 5, 2, 2)).toEqual([]); // outside the image
    expect(voxelInGameScale(16)).toBeCloseTo(0.8, 12);
    expect(voxelInGameScale(64)).toBeCloseTo(0.2, 12);
    expect(sortFrameFiles(['b.png', 'a.png'])).toEqual(['a.png', 'b.png']);
  });
});

describe('zip loading', () => {
  const enc = new TextEncoder();
  it('lists files, skips directories and resource forks, reads checked bytes', async () => {
    const zip = writeZip([
      { name: 'pack/', data: new Uint8Array(0) },
      { name: 'pack/pack.json', data: enc.encode('{}') },
      { name: '__MACOSX/pack/._pack.json', data: enc.encode('x') },
      { name: 'pack/wings/a/model.json', data: enc.encode('{"a":1}') },
    ]);
    const files = zipFiles(zip);
    expect(files.map((f) => f.path)).toEqual(['pack/pack.json', 'pack/wings/a/model.json']);
    expect(new TextDecoder().decode(await files[1]!.read())).toBe('{"a":1}');
  });
  it('a corrupt zip is a ZipError, a bad CRC fails on read', async () => {
    expect(() => zipFiles(enc.encode('not a zip at all, definitely not'))).toThrow(ZipError);
    const zip = writeZip([{ name: 'a.txt', data: enc.encode('hello') }]);
    const tampered = zip.slice();
    const at = tampered.indexOf(enc.encode('hello')[0]!, 30);
    tampered[at] = 'j'.charCodeAt(0);
    await expect(zipFiles(tampered)[0]!.read()).rejects.toThrow(ZipError);
  });
});

describe('number text helpers', () => {
  it('fr and jsonText', () => {
    expect(fr(-0.0000001)).toBe('0');
    expect(fr(22.5)).toBe('22,5');
    expect(fr('x')).toBe('"x"');
    expect(fr(undefined)).toBe('undefined');
    expect(jsonText(() => 1)).toBe('undefined');
  });
});
