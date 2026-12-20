// Edits of the open entry: the plugin's exclusions through the shared rules, plus the boundary that no
// number pack.json cannot hold ever enters the entry. Examples, then properties.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../../src/rules/items/common';
import type { Transform } from '../../src/rules/items/constants';
import { editAxis, editComponent, editShift, editShiftAxis, editTurnText, hasOwn, initialValue, slotOf, toggleComponent } from './edits';

const ENTRY: JsonObject = { shift: [0, -4, 0], head: { translation: [0, -23, 0] }, gui: { front: true, fit: 20 }, source: 'blockbench' };
const FINAL: Transform = { rotation: [-7.000001, 0, 0], translation: [0, -23, 0], scale: [2, 2, 2] };

const ok = (r: ReturnType<typeof editComponent>): JsonObject => {
  if (!r.ok) throw new Error(r.error);
  return r.entry;
};
const err = (r: ReturnType<typeof editComponent>): string => {
  if (r.ok) throw new Error('accepted');
  return r.error;
};

describe('editComponent', () => {
  it('sets and removes a component, keeping the entry\'s other keys and their order', () => {
    const e = ok(editComponent(ENTRY, 'head', 'translation', [0, -20, 0]));
    expect(e).toEqual({ ...ENTRY, head: { translation: [0, -20, 0] } });
    expect(Object.keys(e)).toEqual(Object.keys(ENTRY));
    const removed = ok(editComponent(ENTRY, 'head', 'translation', null));
    expect(removed).toEqual({ shift: [0, -4, 0], gui: { front: true, fit: 20 }, source: 'blockbench' });
    expect(ENTRY.head).toEqual({ translation: [0, -23, 0] }); // never mutated
  });

  it('applies the plugin\'s exclusions in French', () => {
    expect(err(editComponent(ENTRY, 'gui', 'rotation', [0, 0, 0]))).toBe("gui : « rotation » refusée, « front » l'exclut (front impose -30 / 135 / 0)");
    expect(err(editComponent(ENTRY, 'gui', 'translation', [0, 0, 0]))).toBe('gui : « translation » refusée, « fit » la calcule déjà');
    expect(err(editComponent(ENTRY, 'head', 'fit', 12))).toBe("head : « fit » refusé, il calcule translation et scale : retirer celles-ci d'abord");
    expect(err(editComponent(ENTRY, 'head', 'scale', [1, 0, 1]))).toContain('échelle strictement positive');
    expect(err(editComponent(ENTRY, 'thirdperson', 'fit', 33))).toBe('thirdperson.fit : entre 0 (exclu) et 32 pixels');
  });

  it('refuses a number pack.json cannot hold before any rule, naming the place', () => {
    expect(err(editComponent(ENTRY, 'head', 'translation', [0, Infinity, 0]))).toBe(
      'display.head.translation[1] : Infinity refusé, un nombre de pack.json doit tenir dans un flottant (de -3,4 × 10³⁸ à 3,4 × 10³⁸).',
    );
    expect(err(editComponent(ENTRY, 'head', 'scale', [1e39, 1, 1]))).toContain('1e+39 refusé');
    expect(err(editComponent(ENTRY, 'thirdperson', 'fit', Number.NaN))).toContain('display.thirdperson.fit : NaN refusé');
  });

  it('property: an accepted edit never holds a non-finite number', async () => {
    await fc.assert(
      fc.property(fc.array(fc.double(), { minLength: 3, maxLength: 3 }), fc.constantFrom<'rotation' | 'translation' | 'scale'>('rotation', 'translation', 'scale'),(v, comp) => {
        const r = editComponent(ENTRY, 'thirdperson', comp, v);
        if (r.ok) {
          const set = slotOf(r.entry, 'thirdperson')[comp] as number[];
          expect(set.every((x) => Number.isFinite(x) && Math.abs(x) <= 3.4028234663852886e38)).toBe(true);
        } else expect(r.error.length).toBeGreaterThan(0);
      }),
    );
  });
});

describe('toggleComponent and initialValue', () => {
  it('ticking starts from the final value drawn now, rounded to 4 decimals', () => {
    expect(initialValue('rotation', FINAL)).toEqual([-7, 0, 0]);
    expect(initialValue('front', FINAL)).toBe(true);
    expect(initialValue('fit', FINAL)).toBe(16);
    expect(initialValue('turn', FINAL)).toEqual([0, 0, 0]);
    expect(ok(toggleComponent(ENTRY, 'head', 'scale', true, FINAL)).head).toEqual({ translation: [0, -23, 0], scale: [2, 2, 2] });
  });

  it('unticking front gives rotation back; unticking the last component removes the context', () => {
    const noFront = ok(toggleComponent(ENTRY, 'gui', 'front', false, FINAL));
    expect(noFront.gui).toEqual({ fit: 20 });
    expect(ok(toggleComponent(noFront, 'gui', 'rotation', true, FINAL)).gui).toEqual({ fit: 20, rotation: [-7, 0, 0] });
    expect(hasOwn(ok(toggleComponent(ENTRY, 'head', 'translation', false, FINAL)), 'head')).toBe(false);
  });
});

describe('editAxis, editShift, editShiftAxis, editTurnText', () => {
  it('one axis, or all three for a uniform scale', () => {
    const scaled = ok(editComponent(ENTRY, 'head', 'scale', [1.25, 1.25, 1.25]));
    expect(slotOf(ok(editAxis(scaled, 'head', 'scale', 2, 0.5, false)), 'head').scale).toEqual([1.25, 1.25, 0.5]);
    expect(slotOf(ok(editAxis(scaled, 'head', 'scale', 2, 0.5, true)), 'head').scale).toEqual([0.5, 0.5, 0.5]);
    expect(slotOf(ok(editAxis(ENTRY, 'head', 'translation', 1, -20.5, false)), 'head').translation).toEqual([0, -20.5, 0]);
  });

  it('an axis of a component not set asks to tick the box first', () => {
    expect(err(editAxis(ENTRY, 'head', 'rotation', 0, 5, false))).toBe('rotation n’est pas réglé dans ce contexte : cocher la case d’abord.');
  });

  it('shift: set, one axis from nothing, removed, refused when unwritable', () => {
    expect(ok(editShift(ENTRY, [0, -6, 0])).shift).toEqual([0, -6, 0]);
    const noShift = ok(editShift(ENTRY, null));
    expect(hasOwn(noShift, 'shift')).toBe(false);
    expect(ok(editShiftAxis(noShift, 1, -6.5)).shift).toEqual([0, -6.5, 0]);
    expect(err(editShift(ENTRY, [0, -Infinity, 0]))).toContain('shift[1] : -Infinity refusé');
    expect(err(editShift(ENTRY, [0, 1]))).toBe('shift : trois nombres attendus');
  });

  it('turn text: one triple or a list, French refusal otherwise', () => {
    expect(slotOf(ok(editTurnText(ENTRY, 'thirdperson', '0, 0, -45')), 'thirdperson').turn).toEqual([0, 0, -45]);
    expect(slotOf(ok(editTurnText(ENTRY, 'thirdperson', '0, 90, 0 ; 0, 0, -45')), 'thirdperson').turn).toEqual([[0, 90, 0], [0, 0, -45]]);
    expect(err(editTurnText(ENTRY, 'thirdperson', 'abc'))).toContain('turn');
  });

  it('property: editShiftAxis changes only its axis', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 }), fc.double({ min: -64, max: 64, noNaN: true }), (axis, v) => {
        const r = editShiftAxis(ENTRY, axis, v);
        if (!r.ok) throw new Error(r.error);
        const s = r.entry.shift as number[];
        [0, -4, 0].forEach((was, i) => { expect(s[i]).toBe(i === axis ? v : was); });
      }),
    );
  });
});
