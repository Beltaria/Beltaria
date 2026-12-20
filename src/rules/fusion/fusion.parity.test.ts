// Parity of the ported fusion engine with the current page's own functions, run on the same inputs.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { legacyFusion, type LegacyPaletteColor } from '../testing/legacy-fusion';
import { hslToRgb, oklabToRgb, rgbToHex, rgbToHsl, rgbToOklab } from './color';
import { activeColors, extractPalette, type PaletteColor, type Pixels } from './palette';
import { transferPalette, TRANSFER_MODES } from './transfer';
import { applyAdjustments } from './adjust';

const legacy = legacyFusion();
const byte = fc.integer({ min: 0, max: 255 });
const pixel = fc.tuple(byte, byte, byte, fc.oneof(fc.constant(0), fc.constant(255), byte));
const toImage = (list: readonly (readonly number[])[]): Pixels => ({ width: list.length, height: 1, data: new Uint8ClampedArray(list.flat()) });
const strip = (c: LegacyPaletteColor): PaletteColor => ({ r: c.r, g: c.g, b: c.b, L: c.L, a: c.a, b_: c.b_, hex: c.hex, count: c.count });
const copy = (img: Pixels): Pixels => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });

describe('fusion parity with the current page', () => {
  it('colour conversions agree on random colours', async () => {
    await fc.assert(fc.property(byte, byte, byte, (r, g, b) => {
      expect(rgbToOklab(r, g, b)).toEqual(legacy.fns.rgbToOklab(r, g, b));
      const [L, a, bb] = rgbToOklab(r, g, b);
      expect(oklabToRgb(L, a, bb)).toEqual(legacy.fns.oklabToRgb(L, a, bb));
      expect(rgbToHsl(r, g, b)).toEqual(legacy.fns.rgbToHsl(r, g, b));
      const [h, s, l] = rgbToHsl(r, g, b);
      expect(hslToRgb(h, s, l)).toEqual(legacy.fns.hslToRgb(h, s, l));
      expect(rgbToHex(r, g, b)).toBe(legacy.fns.rgbToHex(r, g, b));
    }));
  });

  it('extracts the same palette, clustering included', async () => {
    const grays = Array.from({ length: 30 }, (_, i) => [i * 8, i * 8, i * 8, 255]);
    expect(extractPalette(toImage(grays))).toEqual(legacy.extract(toImage(grays)).map(strip));
    await fc.assert(fc.property(fc.array(pixel, { minLength: 1, maxLength: 120 }), (list) => {
      const img = toImage(list);
      expect(extractPalette(img)).toEqual(legacy.extract(copy(img)).map(strip));
    }));
  });

  it('transfers the same pixels in every mode, with any colours excluded', async () => {
    await fc.assert(fc.property(
      fc.array(pixel, { minLength: 1, maxLength: 40 }), fc.array(pixel, { minLength: 1, maxLength: 40 }),
      fc.constantFrom(...TRANSFER_MODES), fc.boolean(), fc.boolean(), fc.array(fc.boolean(), { maxLength: 30 }),
      (armor, ingot, mode, normalize, invert, mask) => {
        const old = legacy.extract(toImage(ingot));
        fc.pre(old.length > 0);
        const enabled = old.map((_, i) => mask[i] ?? true);
        fc.pre(enabled.some(Boolean));
        old.forEach((c, i) => { c.enabled = enabled[i] ?? true; });
        const source = toImage(armor);
        const expected = legacy.process(copy(source), old, mode, normalize, invert);
        const active = activeColors(extractPalette(toImage(ingot)), enabled);
        expect(transferPalette(source, active, { mode, normalize, invert }).data).toEqual(expected?.data);
      },
    ));
  });

  it('applies the same adjustments', async () => {
    await fc.assert(fc.property(
      fc.array(pixel, { minLength: 1, maxLength: 40 }),
      fc.integer({ min: -180, max: 180 }), fc.integer({ min: -100, max: 100 }), fc.integer({ min: -100, max: 100 }), fc.integer({ min: -100, max: 100 }),
      (list, hue, sat, bri, con) => {
        const base = toImage(list);
        const expected = legacy.filters(copy(base), hue, sat, bri, con);
        expect(applyAdjustments(base, { hue, sat, bri, con }).data).toEqual(expected.data);
      },
    ));
  });
});
