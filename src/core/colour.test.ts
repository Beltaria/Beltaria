import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  classifyColorFamilyForAnimation,
  classifyColorFamilyForPalette,
  clamp,
  deltaE,
  hexToRgb,
  hslToRgb,
  hslUnitToRgb,
  labToRgb,
  oklabToRgb,
  rgbToHex,
  rgbToHexUnchecked,
  rgbToHsl,
  rgbToHslUnit,
  rgbToLab,
  rgbToOklab,
} from './colour';
import {
  FAMILY_VECTORS,
  HSL_TO_RGB_VECTORS,
  HSL_UNIT_TO_RGB_VECTORS,
  HSL_UNIT_VECTORS,
  HSL_VECTORS,
  LAB_VECTORS,
  OKLAB_VECTORS,
} from './colour.vectors';

const channel = fc.integer({ min: 0, max: 255 });
const PRECISION = 9;

function expectTupleClose(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((e, i) => {
    expect(actual[i] ?? Number.NaN).toBeCloseTo(e, PRECISION);
  });
}

describe('clamp', () => {
  it('bounds a value', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(2, 0, 3)).toBe(2);
  });
});

describe('hex conversion', () => {
  it('round-trips every 8-bit colour (property)', async () => {
    await fc.assert(
      fc.property(channel, channel, channel, (r, g, b) => {
        expect(hexToRgb(rgbToHex(r, g, b))).toEqual({ r, g, b });
      }),
      { numRuns: 2000 },
    );
  });

  it('round-trips a stride sample of the 24-bit space (every 4099th value)', () => {
    for (let n = 0; n < 0x1000000; n += 4099) {
      const c = { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
      expect(hexToRgb(rgbToHex(c.r, c.g, c.b))).toEqual(c);
    }
  });

  it('rounds then clamps channels, upper case', () => {
    expect(rgbToHex(255.4, 0.5, -3)).toBe('#FF0100');
    expect(rgbToHex(300, 12, 7)).toBe('#FF0C07');
  });

  it('pins the page quirks of hexToRgb', () => {
    expect(hexToRgb('#FFF')).toEqual({ r: 0, g: 15, b: 255 }); // no 3-digit expansion
    expect(hexToRgb('zzz')).toEqual({ r: 0, g: 0, b: 0 });
    expect(hexToRgb('')).toEqual({ r: 0, g: 0, b: 0 });
    expect(hexToRgb(' #ff8000 ')).toEqual({ r: 255, g: 128, b: 0 });
    expect(hexToRgb('#12zz34')).toEqual({ r: 0, g: 0, b: 18 }); // parseInt stops at the first bad digit
    expect(hexToRgb('#1FF0000AA')).toEqual({ r: 0, g: 0, b: 170 }); // bits above 24 dropped
  });

  it('keeps the fusion variant that neither rounds nor clamps', () => {
    expect(rgbToHexUnchecked(255, 0, 16)).toBe('#FF0010');
    expect(rgbToHexUnchecked(-1, 0, 0)).toBe('#-10000');
  });
});

describe('HSL', () => {
  it('matches the page outputs', () => {
    for (const [rgb, hsl] of HSL_VECTORS) {
      const out = rgbToHsl(...rgb);
      expectTupleClose([out.h, out.s, out.l], hsl);
    }
  });

  it('matches the fusion variant (components in 0..1)', () => {
    for (const [rgb, hsl] of HSL_UNIT_VECTORS) expectTupleClose(rgbToHslUnit(...rgb), hsl);
  });

  it('hslToRgb matches the page, including wrapped and out-of-range inputs', () => {
    for (const [hsl, rgb] of HSL_TO_RGB_VECTORS) {
      const out = hslToRgb(...hsl);
      expect([out.r, out.g, out.b]).toEqual([...rgb]);
    }
  });

  it('hslUnitToRgb matches the fusion page', () => {
    for (const [hsl, rgb] of HSL_UNIT_TO_RGB_VECTORS) expect([...hslUnitToRgb(...hsl)]).toEqual([...rgb]);
  });

  it('rgb to hsl to rgb is within 1 unit (property)', async () => {
    await fc.assert(
      fc.property(channel, channel, channel, (r, g, b) => {
        const { h, s, l } = rgbToHsl(r, g, b);
        const back = hslToRgb(h, s, l);
        expect(Math.abs(back.r - r)).toBeLessThanOrEqual(1);
        expect(Math.abs(back.g - g)).toBeLessThanOrEqual(1);
        expect(Math.abs(back.b - b)).toBeLessThanOrEqual(1);
      }),
      { numRuns: 3000 },
    );
  });

  it('unit variant round-trips within 1 unit (property)', async () => {
    await fc.assert(
      fc.property(channel, channel, channel, (r, g, b) => {
        const [h, s, l] = rgbToHslUnit(r, g, b);
        const back = hslUnitToRgb(h, s, l);
        expect(Math.abs(back[0] - r)).toBeLessThanOrEqual(1);
        expect(Math.abs(back[1] - g)).toBeLessThanOrEqual(1);
        expect(Math.abs(back[2] - b)).toBeLessThanOrEqual(1);
      }),
      { numRuns: 3000 },
    );
  });
});

describe('Oklab', () => {
  it('matches the page outputs and maps back to the source colour', () => {
    for (const [rgb, lab] of OKLAB_VECTORS) {
      expectTupleClose(rgbToOklab(...rgb), lab);
      expect([...oklabToRgb(...lab)]).toEqual([...rgb]);
    }
  });

  it('round-trips every colour (property)', async () => {
    await fc.assert(
      fc.property(channel, channel, channel, (r, g, b) => {
        expect([...oklabToRgb(...rgbToOklab(r, g, b))]).toEqual([r, g, b]);
      }),
      { numRuns: 3000 },
    );
  });

  it('clamps out-of-gamut results into 0..255', () => {
    for (const v of oklabToRgb(0.5, 0.5, 0.5)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(255);
    }
  });
});

describe('CIELAB', () => {
  it('matches the page outputs and maps back to the source colour', () => {
    for (const [rgb, lab] of LAB_VECTORS) {
      const out = rgbToLab(...rgb);
      expectTupleClose([out.L, out.a, out.b], lab);
      const back = labToRgb(...lab);
      expect([back.r, back.g, back.b]).toEqual([...rgb]);
    }
  });

  it('round-trips every colour within 1 unit (property)', async () => {
    await fc.assert(
      fc.property(channel, channel, channel, (r, g, b) => {
        const lab = rgbToLab(r, g, b);
        const back = labToRgb(lab.L, lab.a, lab.b);
        expect(Math.abs(back.r - r)).toBeLessThanOrEqual(1);
        expect(Math.abs(back.g - g)).toBeLessThanOrEqual(1);
        expect(Math.abs(back.b - b)).toBeLessThanOrEqual(1);
      }),
      { numRuns: 3000 },
    );
  });

  it('deltaE is the Euclidean distance', () => {
    expect(deltaE({ L: 0, a: 0, b: 0 }, { L: 3, a: 4, b: 0 })).toBe(5);
    const red = rgbToLab(255, 0, 0);
    expect(deltaE(red, red)).toBe(0);
  });
});

describe('classifyColorFamily variants', () => {
  it('match the pages on a table of colours', () => {
    for (const [hex, anim, pal] of FAMILY_VECTORS) {
      const a = classifyColorFamilyForAnimation(hex);
      expect([hex, a.id, a.order]).toEqual([hex, anim[0], anim[1]]);
      const p = classifyColorFamilyForPalette(hex);
      expect([hex, p.id, p.order]).toEqual([hex, pal[0], pal[1]]);
    }
  });

  it('pins the diverging grey threshold: s in (14, 15] is grey on the animation page only', () => {
    expect(classifyColorFamilyForAnimation('#866464').id).toBe('metal');
    expect(classifyColorFamilyForPalette('#866464').id).toBe('red_sanguine');
  });

  it('keeps each page badge and name', () => {
    expect(classifyColorFamilyForAnimation('#0cc85a')).toEqual({
      id: 'green',
      name: 'Vert / Viridium',
      badge: '#22c55e',
      order: 4,
    });
    expect(classifyColorFamilyForPalette('#1e3cdc')).toEqual({
      id: 'blue_cryo',
      name: 'Bleu / Azur',
      badge: '#3b82f6',
      order: 4,
    });
    expect(classifyColorFamilyForAnimation('#1e3cdc').badge).toBe('#38bdf8');
  });
});
