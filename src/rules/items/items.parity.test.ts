// Differential tests: the port against the legacy 3D item editor's own code, evaluated from its page.
// (a) the inputs of the legacy page's browser tests, case for case; (b) generated inputs.
// Legacy messages may name private source files; the port describes the rule instead. `scrub` removes
// those fragments from the legacy text, and every other character must match.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  copy, ORE_BUILT, ORE_SETTINGS, PACK, PARITY_CASES, PARITY_FOLDERS, parityModel, parsePack, WING_MODEL,
} from '../testing/item-fixtures';
import { legacyItems } from '../testing/legacy-items';
import { buildEntry, retextureProblems, textureFiles } from './build-entry';
import { jsonClone } from './common';
import * as C from './constants';
import { parseTurnText, setShift, setSlotComponent, SLOT_KEYS } from './edit';
import { applySlot, boundsOf, mergeEntry, overridesOf, Rot, turnedBounds } from './fit';
import { entryPath, firstFrame } from './folder';
import { bakeQuads, bbox, quadPoints } from './geometry';
import { axisAngle3, eulerExact, gizmoFrame, gizmoInverse, inv3, lin3 } from './gizmo';
import { compact, entrySnippet, javaFloat, replaceEntry, scanJson } from './json-text';
import { ARMOR_PIECES, BIPED_PARTS, mannequinBoxes, mannequinBoxMatrix, modelBoxQuads, poseAngles, POSES, SKIN_PARTS } from './mannequin';
import { readModel } from './model-reader';
import { buildOreEntry, ORE_HOSTS, ORE_THIRD_PERSON, oreHost, oreItemModel, orePackProblems, readOreFits } from './ores';
import { readEntry, readFits, readSlotFit } from './pack-entry';
import * as R from './render-chain';
import { identityT, VANILLA, vanillaDisplay, vanillaKind } from './vanilla';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-non-null-assertion --
   the oracle is untyped legacy JavaScript; every value it returns is compared, never trusted. Non-null
   assertions only read fixed keys of the synthetic fixtures. */

const L = legacyItems();
const RUNS = { numRuns: 200 };

/** A private source name, with what the legacy text adds after it (`= value`, `, `). */
const SOURCE_NAME = /\b[A-Z][a-z]+[A-Z][A-Za-z]*\.[A-Z][A-Z_/]*(?: = [^,)]*)?(?:, )?/.source;

/**
 * Legacy text minus the private source names the port leaves out. A name alone in its parentheses goes
 * with them, in the same match: a bare " ()" elsewhere is user data (an id) and must stay.
 */
function scrub(text: string): string {
  return text
    .replace(new RegExp(` \\(${SOURCE_NAME}\\)`, 'g'), '')
    .replace(new RegExp(SOURCE_NAME, 'g'), '')
    .replace(/ par [A-Z]\w+\.\w+/g, '');
}

/** A legacy value as the port returns it: `ref` dropped, every `text` scrubbed, JSON-cloned. */
function legacyView(v: any): any {
  if (Array.isArray(v)) return v.map(legacyView);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    // Only a problem ({ text, ref }) loses its ref: user data may hold a "ref" key of its own.
    const problem = typeof v.text === 'string';
    for (const k of Object.keys(v)) {
      if (k === 'ref' && problem) continue;
      // defineProperty: an own "__proto__" key must stay a key, as JSON.parse makes it.
      Object.defineProperty(out, k, { value: k === 'text' && typeof v[k] === 'string' ? scrub(v[k]) : legacyView(v[k]), enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  return v;
}

type Outcome = { ok: unknown } | { error: string };

function outcome(fn: () => unknown): Outcome {
  try {
    return { ok: jsonClone(fn()) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

function legacyOutcome(fn: () => unknown): Outcome {
  try {
    return { ok: legacyView(jsonClone(fn())) };
  } catch (e) {
    return { error: scrub(e instanceof Error ? e.message : String(e)) };
  }
}

function same(port: () => unknown, legacy: () => unknown): void {
  expect(outcome(port)).toEqual(legacyOutcome(legacy));
}

const sameAs = (name: string, ...args: unknown[]) => (port: (...a: any[]) => unknown) => {
  same(() => port(...args), () => L[name](...args));
};

const num = fc.double({ min: -64, max: 64, noNaN: true, noDefaultInfinity: true });
const v3 = fc.tuple(num, num, num);
const pos3 = fc.tuple(fc.double({ min: 0.05, max: 4, noNaN: true }), fc.double({ min: 0.05, max: 4, noNaN: true }), fc.double({ min: 0.05, max: 4, noNaN: true }));
const transform = fc.record({ rotation: v3, translation: fc.tuple(fc.double({ min: -24, max: 24, noNaN: true }), fc.double({ min: -24, max: 24, noNaN: true }), fc.double({ min: -24, max: 24, noNaN: true })), scale: pos3 });
const ctxArb = fc.constantFrom(...C.CONTEXTS);
const optsArb = fc.oneof(
  fc.constant({}),
  fc.record({ support: fc.constantFrom('rider', 'player', 'block', 'stand') }),
  fc.record({ gui3d: fc.boolean() }),
  fc.record({ age: fc.double({ min: 0, max: 200, noNaN: true }), gui3d: fc.boolean() }),
);
const corner = fc.tuple(fc.integer({ min: -16, max: 32 }), fc.integer({ min: -16, max: 32 }), fc.integer({ min: -16, max: 32 }));
const elementArb = fc.record({
  from: corner,
  to: corner,
  rotation: fc.option(fc.record({ origin: corner, axis: fc.constantFrom('x', 'y', 'z'), angle: fc.constantFrom(-45, -22.5, 0, 22.5, 45), rescale: fc.boolean() }), { nil: undefined }),
  faces: fc.dictionary(fc.constantFrom(...C.FACE_DIRECTIONS), fc.record({ uv: fc.tuple(num, num, num, num), texture: fc.constant('#0'), rotation: fc.constantFrom(0, 90, 180, 270) }), { minKeys: 1 }),
}, { requiredKeys: ['from', 'to', 'faces'] });
const anyJson = fc.jsonValue({ maxDepth: 3 });
const slotValue = fc.oneof(v3, fc.constant(null), fc.boolean(), fc.integer({ min: -2, max: 40 }), anyJson);

describe('constants match the legacy ones', () => {
  it('contexts, categories, components, slot keys, ore hosts', () => {
    expect([...C.CONTEXTS]).toEqual(L.CONTEXTS);
    expect([...C.CATEGORIES]).toEqual(L.CATEGORIES);
    expect([...C.COMPONENTS]).toEqual(L.COMPONENTS);
    expect([...SLOT_KEYS]).toEqual(L.SLOT_KEYS);
    expect([...ORE_HOSTS]).toEqual(L.ORE_HOSTS);
    expect(jsonClone(ORE_THIRD_PERSON)).toEqual(L.ORE_THIRD_PERSON);
  });

  it('the numeric limits equal the legacy BC limits', () => {
    for (const k of Object.keys(C.LIMITS) as (keyof typeof C.LIMITS)[]) {
      expect(jsonClone(C.LIMITS[k]), k).toEqual(L.BC[k]);
    }
  });

  it('vanilla presets, model parts, rider offset, mannequin tables', () => {
    expect(jsonClone(VANILLA)).toEqual(jsonClone(L.VANILLA));
    expect(jsonClone(R.PLAYER_PARTS)).toEqual(jsonClone(L.PLAYER_PARTS));
    expect(jsonClone(R.STAND_PARTS)).toEqual(jsonClone(L.STAND_PARTS));
    expect(R.RIDER_OFFSET).toBe(L.RIDER_OFFSET);
    expect(jsonClone(BIPED_PARTS)).toEqual(jsonClone(L.BIPED_PARTS));
    expect(jsonClone(SKIN_PARTS)).toEqual(jsonClone(L.SKIN_PARTS));
    expect(jsonClone(ARMOR_PIECES)).toEqual(jsonClone(L.ARMOR_PIECES));
    expect(jsonClone(POSES)).toEqual(jsonClone(L.POSES));
  });
});

describe('model.json reading (browser-test inputs)', () => {
  const mutations: Record<string, (m: any) => void> = {
    ok: () => undefined,
    parent: (m) => { m.parent = 'item/generated'; },
    ctx: (m) => { m.display.thirdperson_righthand = { rotation: [0, 0, 0] }; },
    bounds: (m) => { m.elements[1].to = [33, 16, 8]; },
    angle: (m) => { m.elements[0].rotation.angle = 30; },
    faceRot: (m) => { m.elements[0].faces.north.rotation = 45; },
    ref: (m) => { m.elements[0].faces.north.texture = '#peau'; },
    empty: (m) => { m.elements = []; },
    scale0: (m) => { m.display.gui.scale = [0.5, 0, 0.5]; },
    axis: (m) => { m.elements[0].rotation.axis = 'w'; },
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    it(name, () => {
      const m = copy(WING_MODEL);
      mutate(m);
      sameAs('readModel', JSON.stringify(m))(readModel);
    });
  }
  it('syntax error', () => { sameAs('readModel', '{ "elements": [ }')(readModel); });
});

describe('pack.json entry reading (browser-test inputs)', () => {
  const entries: [unknown, string?][] = [
    [{ gui: { front: true, rotation: [0, 0, 0] } }], [{ gui: { front: false, rotation: [1, 2, 3] } }],
    [{ gui: { fit: 16, translation: [0, 0, 0] } }], [{ gui: { fit: 16, scale: [1, 1, 1] } }], [{ gui: { fit: 0 } }],
    [{ gui: { fit: 33 } }], [{ gui: { fit: 32 } }], [{ gui: { fit: 10, rotation: [0, 45, 0] } }],
    [{ thirdperson: { turn: [0, 0, -45] } }], [{ thirdperson: { turn: [[0, 90, 0], [0, 0, -45]] } }],
    [{ thirdperson: { turn: [] } }], [{ thirdperson: { turn: [[0, 90]] } }], [{ gui: { front: 'yes' } }],
    [{ head: [0, 0, 0] }], [{ shift: [0, 1] }], [{}, 'items'], [{ folder: 'beltaria/../x' }], [{ marker: 'non' }],
    [{ tuned: true, source: 'x', gui: { fit: 12, note: 'y' } }],
  ];
  entries.forEach(([e, cat], i) => {
    it(`case ${String(i)}`, () => { sameAs('readEntry', cat ?? 'wings', 'w', e, 'beltaria/c')(readEntry); });
  });
  it('bad id', () => { sameAs('readEntry', 'wings', 'Fairy Wings', {}, 'x')(readEntry); });
});

describe('edits (browser-test inputs)', () => {
  const entry = parsePack().wings!.test_wings!;
  const pick = (r: any) => ({ ok: r.ok, entry: r.entry, error: r.error === undefined ? undefined : scrub(r.error) });
  const portPick = (r: any) => ({ ok: r.ok, entry: r.entry, error: r.error });
  const step = (e: unknown, ctx: string, comp: string, v: unknown) => {
    expect(jsonClone(portPick(setSlotComponent(e, ctx, comp, v)))).toEqual(jsonClone(pick(L.setSlotComponent(e, ctx, comp, v))));
    return setSlotComponent(e, ctx, comp, v).entry;
  };
  it('the sequence of the browser test', () => {
    step(entry, 'gui', 'rotation', [0, 0, 0]);
    step(entry, 'gui', 'translation', [0, 0, 0]);
    const c = step(entry, 'gui', 'front', null);
    step(c, 'gui', 'rotation', [10, 20, 30]);
    const e = step(entry, 'gui', 'fit', null);
    const f = step(e, 'gui', 'scale', [2, 2, 2]);
    step(f, 'gui', 'fit', 12);
    step(entry, 'head', 'scale', [1, 0, 1]);
    step(entry, 'thirdperson_righthand', 'scale', [1, 1, 1]);
    step(entry, 'head', 'translation', null);
  });
  it('generated: setSlotComponent and setShift on any entry', async () => {
    await fc.assert(fc.property(fc.oneof(anyJson, fc.constant(entry)), fc.constantFrom(...C.CONTEXTS, 'bad'), fc.constantFrom(...SLOT_KEYS, 'bad'), slotValue, (e, ctx, comp, v) => {
      same(() => portPick(setSlotComponent(e, ctx, comp, v)), () => pick(L.setSlotComponent(e, ctx, comp, v)));
      same(() => portPick(setShift(e, v)), () => pick(L.setShift(e, v)));
    }), RUNS);
  });
  it('generated: parseTurnText', async () => {
    const turnText = fc.oneof(fc.string(), fc.array(fc.array(fc.integer({ min: -180, max: 180 }), { maxLength: 4 }).map((a) => a.join(', ')), { maxLength: 3 }).map((a) => a.join(' ; ')));
    await fc.assert(fc.property(fc.oneof(turnText, anyJson), (t) => { sameAs('parseTurnText', t)(parseTurnText); }), RUNS);
  });
});

describe('merge and build (browser-test inputs)', () => {
  const pack = parsePack();
  const run = (o: any) => { same(() => buildEntry(o), () => L.buildEntry(o)); };

  it('parity cases: same result, and the values the assembler wrote', () => {
    for (const c of PARITY_CASES) {
      const o = { category: c.category, id: c.id, entry: c.entry, folders: PARITY_FOLDERS, modelText: parityModel(c), files: ['model.json', 'texture.png'] };
      run(o);
      const r = buildEntry(o);
      expect(r.errors, c.id).toEqual([]);
      expect(r.written).toEqual(Object.keys(c.built));
      for (const ctx of Object.keys(c.built)) {
        for (const k of C.COMPONENTS) {
          for (let i = 0; i < 3; i++) {
            const got = (r.merged!.display as any)[ctx][k][i] as number;
            expect(Math.abs(got - (c.built[ctx] as any)[k][i]), `${c.id} ${ctx}.${k}[${String(i)}]`).toBeLessThanOrEqual(1e-4);
          }
        }
      }
    }
  });

  it('component replacement, front, turns', () => {
    run({ category: 'wings', id: 'test_wings', entry: pack.wings!.test_wings, folders: { wings: 'x' }, modelText: JSON.stringify(WING_MODEL), files: ['model.json', 'texture.png', 'texture.png.mcmeta'] });
    const s1 = { rotation: [0, 90, -35], translation: null, scale: null, fit: 0, front: false, turns: [[0, 0, -45]] };
    same(() => applySlot(s1 as any, null, null), () => L.applySlot(s1, null, null));
    const s2 = { rotation: null, translation: null, scale: null, fit: 0, front: false, turns: [[0, 90, 0], [0, 0, -45]] };
    const base = { rotation: [0, 0, 0], translation: [1, 2, 3], scale: [1, 1, 1] };
    same(() => applySlot(s2 as any, base as any, null), () => L.applySlot(s2, base, null));
  });

  it('validation after merging', () => {
    const entry = pack.wings!.test_wings;
    const b = (e: unknown, m: unknown = WING_MODEL) => { run({ category: 'wings', id: 'test_wings', entry: e, folders: { wings: 'x' }, modelText: JSON.stringify(m), files: ['model.json', 'texture.png'] }); };
    const m24 = copy(WING_MODEL); m24.display.head.translation = [0, -24, 24];
    const mScale = copy(WING_MODEL); mScale.display.gui.scale = [4, 4, 4]; mScale.display.head.translation = [0, -20, 0];
    b(entry); b({}); b({}, m24); b({ gui: {} }, mScale); b({ head: { scale: [4.5, 4.5, 4.5] } });
    b({ head: { scale: [1, -1, 1] } }); b({ shift: [0, 0, 25] }); b({ shift: [1, -2, 3] });
  });

  it('textures', () => {
    const t = (m: unknown, files: string[]) => { run({ category: 'wings', id: 'w', entry: { head: { translation: [0, -23, 0] } }, folders: { wings: 'x' }, modelText: JSON.stringify(m), files }); };
    const bad = copy(WING_MODEL) as any; bad.textures['0'] = 'beltaria/wing';
    const second = copy(WING_MODEL) as any; second.textures['1'] = './texture_2';
    t(bad, ['model.json', 'texture.png']);
    t(second, ['model.json', 'texture.png']);
    t(second, ['model.json', 'texture.png', 'texture_2.png', 'texture_2.png.mcmeta']);
    t(WING_MODEL, ['model.json', 'texture.png', 'texture_old.png']);
    run({ category: 'wings', id: 'w', entry: {}, folders: { wings: 'x' }, modelText: null, files: ['notes.txt'] });
    same(() => textureFiles(['texture.png', 'texture_2.png.mcmeta', 'x.png'], 'w'), () => L.textureFiles(['texture.png', 'texture_2.png.mcmeta', 'x.png'], 'w'));
  });

  it('flat items and vanilla kinds', () => {
    run({ category: 'items', id: 'flat_sword', entry: { material: 'diamond_sword' }, folders: { items: 'beltaria/gear' }, modelText: null, files: ['texture.png'] });
    run({ category: 'items', id: 'flat_sword', entry: { material: 'diamond_sword', gui: { fit: 12 } }, folders: { items: 'beltaria/gear' }, modelText: null, files: ['texture.png'] });
    run({ category: 'items', id: 'arc', entry: { material: 'bow' }, folders: { items: 'g' }, modelText: null, files: ['bow_standby.png', 'bow_pulling_0.png'] });
    for (const m of ['diamond_sword', 'bow', 'apple', 'fishing_rod', 'stick', 'gold_hoe']) {
      expect(vanillaKind(m)).toBe(L.vanillaKind(m));
      same(() => vanillaDisplay(m), () => L.vanillaDisplay(m));
    }
    same(identityT, L.identityT);
  });

  it('inventory front + fit model', () => {
    const f = { uv: [0, 0, 16, 16], texture: '#0' };
    const model = { textures: { 0: './texture' }, elements: [{ from: [0, 0, 6], to: [16, 8, 10], faces: { south: f, north: f } }, { from: [4, 8, 6], to: [12, 16, 10], faces: { south: f } }] };
    run({ category: 'blocks', id: 'b', entry: { gui: { front: true, fit: 16 } }, folders: { blocks: 'x' }, modelText: JSON.stringify(model), files: ['texture.png'] });
  });

  it('generated: buildEntry on generated models and entries', async () => {
    const entryArb = fc.record({
      shift: fc.option(fc.tuple(fc.integer({ min: -8, max: 8 }), fc.integer({ min: -8, max: 8 }), fc.integer({ min: -8, max: 8 })), { nil: undefined }),
      head: fc.option(fc.record({ translation: v3, scale: pos3 }, { requiredKeys: [] }), { nil: undefined }),
      gui: fc.option(fc.oneof(fc.record({ front: fc.boolean(), fit: fc.integer({ min: 0, max: 33 }) }), fc.record({ rotation: v3, turn: v3 })), { nil: undefined }),
      thirdperson: fc.option(fc.record({ rotation: v3, turn: fc.oneof(v3, fc.array(v3, { maxLength: 2 })) }, { requiredKeys: [] }), { nil: undefined }),
      material: fc.option(fc.constantFrom('stone', 'bow', 'diamond_sword', ''), { nil: undefined }),
    }, { requiredKeys: [] });
    const modelArb = fc.record({ elements: fc.array(elementArb, { minLength: 1, maxLength: 3 }), display: fc.dictionary(ctxArb, transform, { maxKeys: 3 }) });
    await fc.assert(fc.property(fc.constantFrom(...C.CATEGORIES), entryArb, modelArb, fc.boolean(), (category, entry, m, withModel) => {
      const model = { textures: { 0: './texture' }, ...m };
      run({ category, id: 'gen', entry: jsonClone(entry), folders: { [category]: 'beltaria/x' }, modelText: withModel ? JSON.stringify(model) : null, files: ['model.json', 'texture.png'] });
    }), { numRuns: 150 });
  });

  it('generated: readEntry, readFits and readSlotFit on any JSON', async () => {
    await fc.assert(fc.property(fc.constantFrom(...C.CATEGORIES, 'nope'), anyJson, (cat, raw) => {
      sameAs('readEntry', cat, 'gen_id', raw, 'beltaria/x')(readEntry);
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        sameAs('readFits', raw, 'pack.json : x')(readFits);
        sameAs('readSlotFit', raw, 'gui')(readSlotFit);
      }
    }), RUNS);
  });

  it('generated: readModel on generated models', async () => {
    await fc.assert(fc.property(fc.array(elementArb, { maxLength: 3 }), fc.dictionary(fc.oneof(ctxArb, fc.constant('fixed_bad')), transform, { maxKeys: 3 }), (elements, display) => {
      sameAs('readModel', JSON.stringify({ textures: { 0: './texture' }, elements, display }))(readModel);
    }), RUNS);
  });

  it('generated: bounds, turned bounds, rotations, overrides, merge', async () => {
    await fc.assert(fc.property(fc.array(elementArb, { minLength: 1, maxLength: 3 }), v3, (elements, rot) => {
      same(() => boundsOf(elements as any), () => L.boundsOf(elements));
      const m = Rot.matrix(rot);
      expect(jsonClone(m)).toEqual(jsonClone(L.Rot.matrix(rot)));
      expect(jsonClone(Rot.euler(m))).toEqual(jsonClone(L.Rot.euler(L.Rot.matrix(rot))));
      same(() => turnedBounds(boundsOf(elements as any), m), () => L.turnedBounds(L.boundsOf(elements), L.Rot.matrix(rot)));
      const model = readModel(JSON.stringify({ textures: { 0: './texture' }, elements }));
      const lm = L.readModel(JSON.stringify({ textures: { 0: './texture' }, elements }));
      const fits = readFits({ shift: [0, 1, 0], gui: { front: true, fit: 16 } }, 'x');
      const lfits = L.readFits({ shift: [0, 1, 0], gui: { front: true, fit: 16 } }, 'x');
      expect(overridesOf(fits)).toEqual(L.overridesOf(lfits));
      same(() => mergeEntry(model, fits, 'x'), () => L.mergeEntry(lm, lfits, 'x'));
      same(() => retextureProblems(model, new Set(['']), 'x'), () => L.retextureProblems(lm, new Set(['']), 'x'));
    }), { numRuns: 100 });
  });
});

describe('pack.json text (browser-test inputs and generated)', () => {
  const pack = parsePack();
  const edited = setSlotComponent(pack.wings!.test_wings, 'head', 'translation', [0, -20, 0]).entry;
  const crlf = PACK.replace(/\n/g, '\r\n');
  const cases: [string, string, string, unknown][] = [
    [PACK, 'wings', 'test_wings', pack.wings!.test_wings], [PACK, 'wings', 'test_wings', edited], [crlf, 'wings', 'test_wings', edited],
    [PACK, 'wings', 'new_wings', { shift: [0, 1, 0], gui: { front: true, fit: 20 } }], [PACK, 'auras', 'halo', { head: { scale: [1, 1, 1] } }],
    [crlf, 'auras', 'halo', { head: { scale: [1, 1, 1] } }], [PACK, 'items', 'temoin', {}],
  ];
  cases.forEach(([text, cat, id, e], i) => {
    it(`replaceEntry case ${String(i)} is byte-identical`, () => { sameAs('replaceEntry', text, cat, id, e)(replaceEntry); });
  });
  it('entrySnippet and scanJson', () => {
    sameAs('entrySnippet', 'test_wings', edited)(entrySnippet);
    sameAs('entrySnippet', 'test_wings', edited, '\r\n')(entrySnippet);
    sameAs('scanJson', PACK)(scanJson);
    sameAs('scanJson', '{ "a": [1, 2', )(scanJson);
  });
  it('generated: javaFloat', async () => {
    await fc.assert(fc.property(fc.oneof(fc.double(), fc.float().map(Number), fc.integer()), (v) => { expect(javaFloat(v)).toBe(L.javaFloat(v)); }), { numRuns: 2000 });
  });
  it('generated: compact', async () => {
    await fc.assert(fc.property(anyJson, (v) => { expect(compact(v)).toBe(L.compact(v)); }), RUNS);
  });
  it('generated: replaceEntry and entrySnippet with generated entries', async () => {
    const entryArb = fc.dictionary(fc.constantFrom('shift', 'head', 'gui', 'source', 'zz', 'material'), anyJson, { maxKeys: 4 });
    await fc.assert(fc.property(fc.constantFrom(PACK, crlf, '{}', '{\n}\n', '{ "wings": {} }'), fc.constantFrom('wings', 'items', 'auras'), fc.constantFrom('test_wings', 'temoin', 'new_one'), entryArb, (text, cat, id, e) => {
      sameAs('replaceEntry', text, cat, id, e)(replaceEntry);
      sameAs('entrySnippet', id, e)(entrySnippet);
    }), RUNS);
  });
  it('generated: scanJson on any JSON text', async () => {
    await fc.assert(fc.property(anyJson, fc.integer({ min: 0, max: 4 }), (v, indent) => { sameAs('scanJson', JSON.stringify(v, null, indent))(scanJson); }), RUNS);
  });
});

describe('render chain (browser-test inputs and generated)', () => {
  it('third person sword, head supports, inventory', () => {
    const t = VANILLA.outil.display.thirdperson!;
    same(() => R.contextMatrix('thirdperson', t, { gui3d: false }), () => L.contextMatrix('thirdperson', t, { gui3d: false }));
    same(() => R.partBoxMatrix(R.playerMatrix(), R.PLAYER_PARTS[2]!), () => L.partBoxMatrix(L.playerMatrix(), L.PLAYER_PARTS[2]));
    const th = { rotation: [0, 0, 0], translation: [0, -23, 0], scale: [2, 2, 2] } as any;
    for (const support of ['rider', 'block', 'player', 'stand']) same(() => R.contextMatrix('head', th, { support } as any), () => L.contextMatrix('head', th, { support }));
    for (const c of ['wings', 'auras', 'blocks', 'items', 'x']) expect(R.headSupport(c)).toBe(L.headSupport(c));
    same(() => R.contextPrefix('nope', th), () => L.contextPrefix('nope', th));
  });
  it('generated: every context matrix, scene matrix and helper', async () => {
    await fc.assert(fc.property(ctxArb, transform, optsArb, v3, (ctx, t, opts, p) => {
      same(() => R.contextMatrix(ctx, t, opts), () => L.contextMatrix(ctx, t, opts));
      same(() => R.sceneMatrix(ctx, t, opts), () => L.sceneMatrix(ctx, t, opts));
      same(() => R.scenePrefix(ctx, t, opts), () => L.scenePrefix(ctx, t, opts));
      same(() => R.displayMatrix(t), () => L.displayMatrix(t));
      same(() => R.apply(R.displayMatrix(t), p), () => L.apply(L.displayMatrix(t), p));
      same(() => R.m4R(p[0], 0.3, -0.8, 0.5), () => L.m4R(p[0], 0.3, -0.8, 0.5));
    }), RUNS);
    same(R.renderItemMatrix, L.renderItemMatrix);
    same(R.headItemMatrix, L.headItemMatrix);
    same(() => R.standMatrix(1.35), () => L.standMatrix(1.35));
    for (const part of R.STAND_PARTS) same(() => R.partMatrix(part), () => L.partMatrix(part));
  });
});

describe('3D handle inverse (browser-test inputs and generated)', () => {
  const t0 = { rotation: [12.5, -33, 71], translation: [1.5, -6.25, 3], scale: [0.8, 1.3, 0.6] } as any;
  const cases: [string, any][] = [['thirdperson', {}], ['head', { support: 'rider' }], ['head', { support: 'player' }], ['head', { support: 'block' }],
    ['head', { support: 'stand' }], ['gui', {}], ['ground', {}], ['fixed', {}], ['firstperson', {}]];
  it('every mode in every context of the browser test', () => {
    for (const [ctx, opts] of cases) {
      const dw = [0.137, -0.071, 0.052].map((v) => v * (ctx === 'gui' ? 16 : 1));
      same(() => gizmoFrame(ctx, t0, opts), () => L.gizmoFrame(ctx, t0, opts));
      for (const op of [{ mode: 'translate', world: dw }, { mode: 'rotate', axis: [0.3, -0.8, 0.5], angle: 37 }, { mode: 'scale', factor: [1.5, 0.75, 2] }, { mode: 'shift', world: dw }, { mode: 'nope' }]) {
        same(() => gizmoInverse(ctx, t0, opts, op as any), () => L.gizmoInverse(ctx, t0, opts, op));
      }
    }
    const turns: [number, number, number][] = [[0, 0, -45]];
    const base = applySlot({ rotation: [0, 90, -35], translation: [0, 1.25, -3.5], scale: [0.85, 0.85, 0.85], fit: 0, front: false, turns } as any, null, null);
    const tt = { rotation: base.rotation, translation: base.translation, scale: base.scale };
    same(() => gizmoInverse('thirdperson', tt, {}, { mode: 'rotate', axis: [0, 1, 0], angle: 30 }, turns), () => L.gizmoInverse('thirdperson', tt, {}, { mode: 'rotate', axis: [0, 1, 0], angle: 30 }, turns));
    same(() => gizmoInverse('gui', t0, {}, null), () => L.gizmoInverse('gui', t0, {}, null));
  });
  it('generated: inverse, frames and 3x3 helpers', async () => {
    const op = fc.oneof(
      fc.record({ mode: fc.constant('translate'), world: v3 }),
      fc.record({ mode: fc.constant('rotate'), axis: v3, angle: num }),
      fc.record({ mode: fc.constant('scale'), factor: pos3 }),
      fc.record({ mode: fc.constant('shift'), world: v3 }),
    );
    await fc.assert(fc.property(ctxArb, transform, optsArb, op, fc.option(fc.array(v3, { maxLength: 2 }), { nil: undefined }), (ctx, t, opts, o, turns) => {
      same(() => gizmoInverse(ctx, t, opts, o, turns), () => L.gizmoInverse(ctx, t, opts, o, turns));
      const m = lin3(R.displayMatrix(t));
      same(() => inv3(m), () => L.inv3(L.lin3(L.displayMatrix(t))));
      same(() => eulerExact(Rot.matrix(t.rotation)), () => L.eulerExact(L.Rot.matrix(t.rotation)));
      same(() => axisAngle3(o.mode === 'rotate' ? o.axis : [0, 1, 0], t.rotation[0]), () => L.axisAngle3(o.mode === 'rotate' ? o.axis : [0, 1, 0], t.rotation[0]));
    }), RUNS);
  });
});

describe('mannequin (browser-test inputs and generated)', () => {
  it('model boxes, armor pieces, poses', () => {
    sameAs('modelBoxQuads', [-4, 0, -2, 8, 12, 4], 1, false, [16, 16, 64, 32])(modelBoxQuads);
    sameAs('modelBoxQuads', [-1, -2, -2, 4, 12, 4], 1, true, [40, 16, 64, 32])(modelBoxQuads);
    for (const pose of [...Object.keys(POSES), 'nope']) {
      for (const holding of [false, true]) {
        sameAs('poseAngles', pose, holding)(poseAngles);
        for (const armor of [false, true]) sameAs('mannequinBoxes', pose, holding, armor)(mannequinBoxes);
      }
    }
    for (const b of mannequinBoxes('bras', true, true)) same(() => mannequinBoxMatrix(b), () => L.mannequinBoxMatrix(b));
  });
  it('generated: modelBoxQuads', async () => {
    const i = fc.integer({ min: -8, max: 16 });
    await fc.assert(fc.property(fc.tuple(i, i, i, fc.integer({ min: 0, max: 8 }), fc.integer({ min: 0, max: 12 }), fc.integer({ min: 0, max: 8 })), fc.constantFrom(0, 0.25, 0.5, 1), fc.boolean(), (box, inflate, mirror) => {
      sameAs('modelBoxQuads', box, inflate, mirror, [16, 16, 64, 64])(modelBoxQuads);
    }), RUNS);
  });
});

describe('geometry (generated)', () => {
  it('bakeQuads, quadPoints and bbox', async () => {
    await fc.assert(fc.property(fc.array(elementArb, { maxLength: 3 }), transform, (elements, t) => {
      same(() => bakeQuads(elements as any), () => L.bakeQuads(elements));
      const m = R.displayMatrix(t);
      same(() => bbox(m, quadPoints(bakeQuads(elements as any))), () => L.bbox(L.displayMatrix(t), L.quadPoints(L.bakeQuads(elements))));
    }), RUNS);
  });
});

describe('folder paths and animation frames (generated)', () => {
  it('entryPath', async () => {
    const seg = fc.constantFrom('wings', 'items', 'ores', 'blocks', 'x', 'test_wings', 'model.json', 'texture.png', '', '..', 'A B');
    await fc.assert(fc.property(fc.oneof(fc.array(seg, { maxLength: 5 }).map((a) => a.join('/')), fc.string(), anyJson), (p) => { sameAs('entryPath', p)(entryPath); }), { numRuns: 500 });
    for (const p of ['wings/test_wings/model.json', 'src/items/x/texture.png', 'ores/oak_wood/texture.png', 'a\\b\\c']) sameAs('entryPath', p)(entryPath);
  });
  it('firstFrame', async () => {
    const mcmeta = fc.oneof(fc.constant(null), fc.constant('{"animation":{}}'), fc.constant('{"animation":{"frames":[2,1]}}'), fc.constant('not json'), anyJson.map((v) => JSON.stringify({ animation: v })));
    await fc.assert(fc.property(fc.integer({ min: 0, max: 64 }), fc.integer({ min: 0, max: 512 }), mcmeta, (w, h, m) => { sameAs('firstFrame', w, h, m)(firstFrame); }), RUNS);
  });
});

describe('ores (browser-test inputs and generated)', () => {
  it('parity: same result as legacy, and the values the assembler wrote', () => {
    for (const id of Object.keys(ORE_SETTINGS)) {
      const o = { id, entry: ORE_SETTINGS[id], declared: true, folders: { ores: 'beltaria/minerais' }, files: ['texture.png'] };
      same(() => buildOreEntry(o), () => L.buildOreEntry(o));
      const r = buildOreEntry(o);
      const built = ORE_BUILT[id]!;
      expect(r.errors, id).toEqual([]);
      expect(r.written).toEqual(Object.keys(built));
      for (const ctx of Object.keys(built)) {
        for (const k of C.COMPONENTS) {
          for (let i = 0; i < 3; i++) {
            const got = (r.merged!.display as any)[ctx][k][i] as number;
            expect(Math.abs(got - (built[ctx] as any)[k][i]), `${id} ${ctx}.${k}[${String(i)}]`).toBeLessThanOrEqual(1e-4);
          }
        }
      }
    }
  });
  it('rules of the browser test', () => {
    const b = (id: string, entry: unknown, extra: object = {}) => {
      const o = { id, entry, declared: true, folders: {}, files: ['texture.png'], ...extra };
      same(() => buildOreEntry(o), () => L.buildOreEntry(o));
    };
    b('mithril_ore', {}); b('smooth_stone', 5); b('Smooth_Stone', { thirdperson: { scale: [0.2, 0.2, 0.2] } });
    b('jungle_wood', {}, { files: ['notes.txt'] }); b('mithril', {}, { declared: false });
    b('smooth_stone', { head: { translation: [0, 30, 0] } }); b('oak_wood', {}, { folders: { ores: '' } });
    b('oak_wood', {}, { folders: null, files: null });
    const whole = { ores: { smooth_stone: {}, mithril_ore: {}, oak_wood: [] } };
    same(() => orePackProblems(whole, null), () => L.orePackProblems(whole, null));
    same(() => orePackProblems(whole, 'mithril_ore'), () => L.orePackProblems(whole, 'mithril_ore'));
    // An id holding " ()" is user data: the comparison must keep it on both sides (fast-check found " ()").
    const parens = { ores: { ' ()': {} } };
    same(() => orePackProblems(parens, null), () => L.orePackProblems(parens, null));
    for (const h of ORE_HOSTS) same(() => oreItemModel(h), () => L.oreItemModel(h));
  });
  it('generated: oreHost, readOreFits, orePackProblems, buildOreEntry', async () => {
    const idArb = fc.oneof(fc.constantFrom(...ORE_HOSTS), fc.constantFrom('Oak_Wood', 'oak_wood_ore', 'stone_ore', ''), fc.string());
    await fc.assert(fc.property(idArb, anyJson, fc.boolean(), (id, raw, declared) => {
      expect(oreHost(id)).toBe(L.oreHost(id));
      // { error } carries an Error object on both sides: compared by message.
      const fitsView = (r: any) => (r.error ? { error: r.error.message as string } : r);
      same(() => fitsView(readOreFits(id, raw)), () => fitsView(L.readOreFits(id, raw)));
      same(() => orePackProblems({ ores: { [id]: raw } }, null), () => L.orePackProblems({ ores: { [id]: raw } }, null));
      const o = { id, entry: raw, declared, folders: { ores: 'beltaria/minerais' }, files: ['texture.png'] };
      same(() => buildOreEntry(o), () => L.buildOreEntry(o));
    }), RUNS);
    await fc.assert(fc.property(anyJson, (pack) => { same(() => orePackProblems(pack, null), () => L.orePackProblems(pack, null)); }), RUNS);
  });
});
