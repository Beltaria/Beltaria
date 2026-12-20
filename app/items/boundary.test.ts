import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ID_PATTERN } from '../../src/rules/items/constants';
import { javaFloat } from '../../src/rules/items/json-text';
import { idProblem, numberProblem, unwritableNumber, writableNumber } from './boundary';

describe('idProblem', () => {
  it('refuses the dot-only ids the shared pattern still accepts', () => {
    for (const id of ['.', '..', '...']) {
      expect(ID_PATTERN.test(id)).toBe(true); // the legacy rule, kept as is
      expect(idProblem(id)).toContain('refusé');
    }
  });

  it('refuses empty, upper-case and path-like ids, accepts ordinary ones', () => {
    expect(idProblem('')).toContain('vide');
    expect(idProblem('Wings')).toContain('minuscules');
    expect(idProblem('a/b')).toContain('refusé');
    expect(idProblem('test_wings')).toBeNull();
    expect(idProblem('a..b')).toBeNull();
    expect(idProblem('v1.2-x')).toBeNull();
  });

  it('accepts exactly the ids that match the pattern and are not made only of dots', async () => {
    await fc.assert(fc.property(fc.string({ unit: fc.constantFrom('a', 'Z', '0', '_', '.', '-', '/', ' ') }), (id) => {
      const expected = id !== '' && ID_PATTERN.test(id) && !/^\.+$/.test(id);
      expect(idProblem(id) === null).toBe(expected);
    }));
  });
});

describe('numbers written into pack.json', () => {
  it('the shared float writer prints non-JSON text for these values, the boundary refuses them', () => {
    for (const v of [Infinity, -Infinity, NaN, 1e39, -1e39]) {
      expect(() => { JSON.parse(javaFloat(v)); }).toThrow();
      expect(writableNumber(v)).toBe(false);
    }
  });

  it('finds the first unwritable number with its path', () => {
    expect(unwritableNumber({ head: { translation: [0, Infinity, 0] } })).toEqual({ path: 'head.translation[1]', value: Infinity });
    expect(unwritableNumber([1, 2, 3])).toBeNull();
    expect(numberProblem([0, 1e39, 0], 'display.head.translation')).toContain('display.head.translation[1] : 1e+39 refusé');
    expect(numberProblem(5, 'shift')).toBeNull();
  });

  it('every writable number round-trips through the shared float writer as JSON', async () => {
    await fc.assert(fc.property(fc.double(), (v) => {
      if (writableNumber(v)) expect(typeof JSON.parse(javaFloat(v))).toBe('number');
      else expect(numberProblem(v, 'x')).not.toBeNull();
    }));
  });
});
