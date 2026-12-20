// The handle's gestures, through gestureStart / gestureEdit / keyStep on the real computed entry. The
// numbers are those of the legacy page's simulated-gesture test (tests/item-model.spec.js, "poignée
// (geste simulé)"): same pack, same moves, same expected values.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PACK, WING_MODEL } from '../../src/rules/testing/item-fixtures';
import type { OfferedFile } from './files';
import { axisOf, AXES, gestureEdit, gestureStart, keyStep, scaleFactor, snapAngle, axisOp, type ActiveMode, type Gesture } from './gesture';
import { ItemStore } from './store';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const decode = (): Promise<{ width: number; height: number; data: Uint8ClampedArray }> =>
  Promise.resolve({ width: 16, height: 32, data: new Uint8ClampedArray(16 * 32 * 4).fill(200) });

const files: OfferedFile[] = [
  { name: 'pack.json', path: 'pack-src/pack.json', read: () => Promise.resolve(enc(PACK)) },
  { name: 'model.json', path: 'pack-src/wings/test_wings/model.json', read: () => Promise.resolve(enc(JSON.stringify(WING_MODEL))) },
  { name: 'texture.png', path: 'pack-src/wings/test_wings/texture.png', read: () => Promise.resolve(enc('png')) },
];

async function wings(): Promise<ItemStore> {
  const store = new ItemStore({ decode });
  expect(await store.loadFiles(files)).toBe('done');
  expect(store.getState().selection?.key).toContain('test_wings');
  store.setCtx('head');
  return store;
}

function start(store: ItemStore, mode: ActiveMode): Gesture {
  const s = store.getState();
  if (!s.computed || !s.selection) throw new Error('no entry');
  return gestureStart(mode, s.ctx, s.computed, s.entry, s.selection.category);
}

/** Applies a gesture's values to the store as the screen does (one history step). */
function write(store: ItemStore, e: ReturnType<typeof gestureEdit>): void {
  const r = e.kind === 'shift' ? store.setShiftAxis(0, e.value[0] ?? 0) : store.setComponent('head', e.comp, e.value);
  expect(r.ok).toBe(true);
  if (e.kind === 'shift') {
    expect(store.setShiftAxis(1, e.value[1] ?? 0).ok).toBe(true);
    expect(store.setShiftAxis(2, e.value[2] ?? 0).ok).toBe(true);
  }
}

const head = (store: ItemStore): Record<string, unknown> => store.getState().entry.head as Record<string, unknown>;

describe('gestureEdit: the legacy simulated gestures (head of the armor stand)', () => {
  it('translation, magnet, rotation, scale and shift give the legacy numbers', async () => {
    const store = await wings();
    // armor stand: 1 unit = 1.25/16 block; 2 units up = 0.15625 block
    let g = start(store, 'translate');
    expect(g.frame.unit).toBeCloseTo(1.25 / 16, 12);
    let e = gestureEdit(g, { mode: 'translate', world: [0, 0.15625, 0] }, false);
    expect(e).toEqual({ kind: 'component', comp: 'translation', value: [0, -21, 0] });
    write(store, e);
    // magnet: 0.03 block = 0.384 unit, rounded to a multiple of 0.25
    g = start(store, 'translate');
    const anchor = g.frame.anchor;
    e = gestureEdit(g, { mode: 'translate', world: [0, 0.03, 0] }, true);
    expect(e.value).toEqual([0, -20.5, 0]);
    write(store, e);
    expect((start(store, 'translate').frame.anchor[1]) - anchor[1]).toBeCloseTo((0.5 * 1.25) / 16, 9);
    // no magnet: rounded to 4 decimals at most
    g = start(store, 'translate');
    e = gestureEdit(g, { mode: 'translate', world: [0.01, 0, 0] }, false);
    expect(e.value).toEqual([-0.128, -20.5, 0]);
    write(store, e);
    // rotation: 20° snapped to 15° around the handle's X axis (model.json -7, +15)
    g = start(store, 'rotate');
    e = gestureEdit(g, { mode: 'rotate', axis: axisOf(g, 'X'), angle: snapAngle(20, true) }, true);
    expect(e).toEqual({ kind: 'component', comp: 'rotation', value: [8, 0, 0] });
    write(store, e);
    // scale: factor 1.5 from model.json (2), uniform lock
    g = start(store, 'scale');
    const factor = scaleFactor([1.5, 1, 1], true);
    expect(factor).toEqual([1.5, 1.5, 1.5]);
    if (!factor) throw new Error('factor');
    e = gestureEdit(g, { mode: 'scale', factor }, false);
    expect(e).toEqual({ kind: 'component', comp: 'scale', value: [3, 3, 3] });
    write(store, e);
    // shift: the model turned 8° in X, scale 3, × 0.5 of renderItem
    g = start(store, 'shift');
    e = gestureEdit(g, { mode: 'shift', world: [0, -0.15625, 0] }, false);
    expect(e.kind).toBe('shift');
    expect(e.value[1]).toBeCloseTo(-4 - ((16 * 0.15625) / 1.25 / 1.5) * Math.cos((8 * Math.PI) / 180), 3);
    expect(head(store)).toEqual({ translation: [-0.128, -20.5, 0], rotation: [8, 0, 0], scale: [3, 3, 3] });
  });

  it('a gesture of zero amount writes the starting values back (nothing drifts)', async () => {
    const store = await wings();
    for (const mode of ['translate', 'rotate', 'scale', 'shift'] as const) {
      const g = start(store, mode);
      for (const axis of AXES) {
        const op = axisOp(g, axis, 0, false);
        if (!op) throw new Error(`${mode} ${axis}`);
        const e = gestureEdit(g, op, false);
        const expected = mode === 'shift' ? [0, -4, 0] : mode === 'translate' ? [0, -23, 0] : mode === 'rotate' ? [-7, 0, 0] : [2, 2, 2];
        e.value.forEach((v, i) => { expect(v).toBeCloseTo(expected[i] ?? NaN, 4); });
      }
    }
  });

  it('property: a translation along the handle Y moves translation Y alone, by the distance in units', async () => {
    const store = await wings();
    const g = start(store, 'translate');
    await fc.assert(
      fc.property(fc.integer({ min: -800, max: 800 }), (k) => {
        const units = k / 100;
        const op = axisOp(g, 'Y', units * g.frame.unit, false);
        if (!op) return false;
        const e = gestureEdit(g, op, false);
        expect(e.value[0]).toBeCloseTo(0, 4);
        expect(e.value[1]).toBeCloseTo(-23 + units, 3);
        expect(e.value[2]).toBeCloseTo(0, 4);
        return true;
      }),
    );
  });

  it('property: with the magnet, every axis that moved lands on a multiple of 0.25', async () => {
    const store = await wings();
    const g = start(store, 'translate');
    await fc.assert(
      fc.property(fc.double({ min: -0.5, max: 0.5, noNaN: true }), fc.double({ min: -0.5, max: 0.5, noNaN: true }), fc.double({ min: -0.5, max: 0.5, noNaN: true }), (x, y, z) => {
        const e = gestureEdit(g, { mode: 'translate', world: [x, y, z] }, true);
        e.value.forEach((v, i) => {
          const was = g.t.translation[i] ?? 0;
          if (v !== was) expect(Math.abs(v * 4 - Math.round(v * 4))).toBeLessThan(1e-9);
        });
      }),
    );
  });

  it('property: results never carry more than 4 decimals', async () => {
    const store = await wings();
    const g = start(store, 'translate');
    await fc.assert(
      fc.property(fc.double({ min: -1, max: 1, noNaN: true }), (x) => {
        const e = gestureEdit(g, { mode: 'translate', world: [x, 0, 0] }, false);
        for (const v of e.value) expect(Math.abs(v * 1e4 - Math.round(v * 1e4))).toBeLessThan(1e-6);
      }),
    );
  });
});

describe('keyStep: one magnet step per key press', () => {
  it('translate: +1 / -1 is a quarter unit along the axis', async () => {
    const store = await wings();
    const g = start(store, 'translate');
    const up = keyStep(g, 'Y', 1, true);
    const down = keyStep(g, 'Y', -1, true);
    if (!up || !down) throw new Error('step');
    expect(gestureEdit(g, up, false).value).toEqual([0, -22.75, 0]);
    expect(gestureEdit(g, down, false).value).toEqual([0, -23.25, 0]);
    // 8 presses = 2 units = the legacy 0.15625 block
    let at = g;
    for (let i = 0; i < 8; i++) {
      const op = keyStep(at, 'Y', 1, true);
      if (!op) throw new Error('step');
      write(store, gestureEdit(at, op, false));
      at = start(store, 'translate');
    }
    expect(head(store).translation).toEqual([0, -21, 0]);
  });

  it('rotate: 15° per press (model.json -7 → 8)', async () => {
    const store = await wings();
    const g = start(store, 'rotate');
    const op = keyStep(g, 'X', 1, true);
    if (!op) throw new Error('step');
    expect(gestureEdit(g, op, false).value).toEqual([8, 0, 0]);
  });

  it('scale: +0.05 of scale per press, uniform lock', async () => {
    const store = await wings();
    const g = start(store, 'scale');
    const op = keyStep(g, 'Y', 1, true);
    if (!op) throw new Error('step');
    expect(gestureEdit(g, op, false).value).toEqual([2.05, 2.05, 2.05]);
    const down = keyStep(g, 'X', -1, false);
    if (!down) throw new Error('step');
    expect(gestureEdit(g, down, false).value).toEqual([1.95, 2, 2]);
  });

  it('shift: a quarter pixel per press along the model axis', async () => {
    const store = await wings();
    const g = start(store, 'shift');
    const op = keyStep(g, 'X', 1, true);
    if (!op) throw new Error('step');
    const v = gestureEdit(g, op, false).value;
    expect(v[0]).toBeCloseTo(0.25, 4);
    expect(v[1]).toBeCloseTo(-4, 4);
    expect(v[2]).toBeCloseTo(0, 4);
  });

  it('scaleFactor refuses a flipped or null factor', () => {
    expect(scaleFactor([0, 1, 1], false)).toBeNull();
    expect(scaleFactor([-1, 1, 1], true)).toBeNull();
    expect(scaleFactor([1, 0.5, 1.2], true)).toEqual([0.5, 0.5, 0.5]);
    expect(scaleFactor([1, 0.5, 1.2], false)).toEqual([1, 0.5, 1.2]);
  });
});
