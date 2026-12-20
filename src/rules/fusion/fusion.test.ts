import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { hslToRgb, linearToSrgb, oklabToRgb, rgbToHex, rgbToHsl, rgbToOklab, srgbToLinear } from './color';
import { activeColors, extractPalette, toggleSwatch, type Pixels } from './palette';
import { buildSmoothRamp, nearestByLightness, sampleSmoothRamp, transferPalette, TRANSFER_MODES, type TransferOptions } from './transfer';
import { applyAdjustments, contrastFactor, NO_ADJUSTMENTS } from './adjust';
import {
  bcNameOf, DEFAULT_RECOLOR_NAME, downloadHint, downloadName, isDownloadChoice, paletteCountText, recolorName, swatchLabel, swatchTitle,
  adjustmentText, imageSizeText,
} from './names';

type Px = readonly [number, number, number, number];
const g = (v: number, a = 255): Px => [v, v, v, a];
const DARK = g(32);
const MID = g(128);
const LIGHT = g(224);
const CLEAR: Px = [0, 0, 0, 0];
const image = (width: number, height: number, px: readonly Px[]): Pixels => ({ width, height, data: new Uint8ClampedArray(px.flat()) });
const pixels = (img: Pixels): number[][] => {
  const out: number[][] = [];
  for (let i = 0; i < img.data.length; i += 4) out.push(Array.from(img.data.slice(i, i + 4)));
  return out;
};
// The fixtures of the characterization spec (the transparent pixel as the canvas hands it out).
const INGOT = image(2, 2, [DARK, DARK, MID, LIGHT]);
const ARMOR = image(4, 2, [g(0), g(64), g(128), g(255), CLEAR, g(64), g(64), g(128)]);
const DEFAULTS: TransferOptions = { mode: 'palette', normalize: true, invert: false };
const run = (opts: Partial<TransferOptions>, palette = extractPalette(INGOT), armor = ARMOR): number[][] =>
  pixels(transferPalette(armor, palette, { ...DEFAULTS, ...opts }));

describe('colour conversions', () => {
  it('round-trips every gray through Oklab', () => {
    for (let v = 0; v < 256; v++) {
      const [L, a, b] = rgbToOklab(v, v, v);
      expect(oklabToRgb(L, a, b)).toEqual([v, v, v]);
    }
  });

  it('clamps out-of-range linear values', () => {
    expect(linearToSrgb(-1)).toBe(0);
    expect(linearToSrgb(2)).toBe(255);
    expect(srgbToLinear(255)).toBe(1);
  });

  it('writes upper-case hex', () => {
    expect(rgbToHex(199, 0, 10)).toBe('#C7000A');
  });

  it('round-trips any colour through HSL', async () => {
    await fc.assert(fc.property(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), (r, gg, b) => {
      const [h, s, l] = rgbToHsl(r, gg, b);
      expect(hslToRgb(h, s, l)).toEqual([r, gg, b]);
    }));
  });
});

describe('palette extraction', () => {
  it('sorts dark to light whatever the pixel order', () => {
    expect(extractPalette(image(2, 1, [LIGHT, DARK])).map((c) => c.hex)).toEqual(['#202020', '#E0E0E0']);
  });

  it('counts alpha 128 and ignores alpha 127 while an opaque colour exists', () => {
    const p = extractPalette(image(3, 1, [[199, 0, 0, 128], [0, 0, 200, 127], [0, 200, 0, 255]]));
    expect(p.map((c) => c.hex).sort()).toEqual(['#00C800', '#C70000']);
  });

  it('falls back to semi-transparent pixels, and gives nothing for a fully transparent image', () => {
    expect(extractPalette(image(2, 1, [[255, 255, 255, 127], [255, 255, 255, 127]]))).toHaveLength(1);
    expect(extractPalette(image(2, 1, [CLEAR, CLEAR]))).toEqual([]);
  });

  it('keeps 24 colours; merges 30 grays 8 apart into 17', () => {
    const grays = (n: number, step: number): Px[] => Array.from({ length: n }, (_, i) => g(i * step));
    expect(extractPalette(image(24, 1, grays(24, 10)))).toHaveLength(24);
    expect(extractPalette(image(30, 1, grays(30, 8)))).toHaveLength(17);
  });

  it('keeps the most frequent exact colour of a merged band', () => {
    const px: Px[] = [];
    for (let i = 0; i < 5; i++) px.push(g(128));
    px.push(g(129));
    for (let i = 0; i < 23; i++) px.push(g(i * 5 + (i * 5 >= 125 ? 20 : 0)));
    const hexes = extractPalette(image(px.length, 1, px)).map((c) => c.hex);
    expect(hexes).toContain('#808080');
    expect(hexes).not.toContain('#818181');
  });

  it('counts every kept pixel once and stays sorted dark to light', async () => {
    await fc.assert(fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })), { minLength: 1, maxLength: 80 }), (list) => {
      const p = extractPalette(image(list.length, 1, list));
      const opaque = list.filter((q) => q[3] >= 128).length;
      const visible = list.filter((q) => q[3] > 0).length;
      expect(p.reduce((s, c) => s + c.count, 0)).toBe(opaque > 0 ? opaque : visible);
      for (let i = 1; i < p.length; i++) expect((p[i]?.L ?? 0) >= (p[i - 1]?.L ?? 0)).toBe(true);
    }));
  });
});

describe('swatches', () => {
  it('flips a swatch but never the last active one', () => {
    expect(toggleSwatch([true, true, true], 1)).toEqual([true, false, true]);
    const last = [true, false, false];
    expect(toggleSwatch(last, 0)).toBe(last);
    expect(toggleSwatch([true, false], 1)).toEqual([true, true]);
    expect(toggleSwatch(last, 9)).toBe(last);
  });

  it('keeps at least one active colour over any click sequence', async () => {
    await fc.assert(fc.property(fc.integer({ min: 1, max: 6 }), fc.array(fc.nat(8)), (n, clicks) => {
      let enabled: readonly boolean[] = Array.from({ length: n }, () => true);
      for (const c of clicks) enabled = toggleSwatch(enabled, c);
      expect(enabled.filter(Boolean).length).toBeGreaterThan(0);
    }));
  });

  it('labels, titles and counts as the page writes them', () => {
    const p = extractPalette(INGOT);
    const total = p.reduce((s, c) => s + c.count, 0);
    const mid = p[1];
    if (!mid) throw new Error('no mid colour');
    expect(swatchTitle(mid, total, false)).toBe('#808080 (25.0%) — Cliquer pour activer');
    expect(swatchTitle(mid, total, true)).toBe('#808080 (25.0%) — Cliquer pour exclure');
    expect(swatchLabel(mid, total)).toBe('Couleur #808080 (25.0%)');
    expect(paletteCountText(0, 0)).toBe('--');
    expect(paletteCountText(1, 1)).toBe('1 couleur');
    expect(paletteCountText(3, 3)).toBe('3 couleurs');
    expect(paletteCountText(3, 2)).toBe('2 / 3 actives');
  });
});

describe('palette transfer (values pinned by the characterization spec)', () => {
  it('Palette exacte, range adapted', () => {
    expect(run({})).toEqual([DARK, MID, MID, LIGHT, CLEAR, MID, MID, MID]);
  });

  it('Palette exacte with the mid colour excluded, and with only dark left', () => {
    const p = extractPalette(INGOT);
    expect(run({}, activeColors(p, [true, false, true]))).toEqual([DARK, DARK, LIGHT, LIGHT, CLEAR, DARK, DARK, LIGHT]);
    expect(run({}, activeColors(p, [true, false, false]))).toEqual([DARK, DARK, DARK, DARK, CLEAR, DARK, DARK, DARK]);
  });

  it('Proportions, and Proportions inverted', () => {
    expect(run({ mode: 'quantile' })).toEqual([DARK, DARK, MID, LIGHT, CLEAR, DARK, DARK, MID]);
    expect(run({ mode: 'quantile', invert: true })).toEqual([LIGHT, MID, DARK, DARK, CLEAR, MID, MID, DARK]);
  });

  it('Palette exacte without range adaptation, and inverted with and without', () => {
    expect(run({ normalize: false })).toEqual([DARK, DARK, MID, LIGHT, CLEAR, DARK, DARK, MID]);
    expect(run({ invert: true })).toEqual([LIGHT, MID, MID, DARK, CLEAR, MID, MID, MID]);
    expect(run({ invert: true, normalize: false })).toEqual([LIGHT, LIGHT, MID, DARK, CLEAR, LIGHT, LIGHT, MID]);
  });

  it('Dégradé fluide: exact ends, blended grays in between', () => {
    const px = run({ mode: 'smooth' });
    expect(px[0]).toEqual(DARK);
    expect(px[3]).toEqual(LIGHT);
    expect(px[4]).toEqual(CLEAR);
    const [r, gg, b] = px[1] ?? [];
    expect(r).toBe(gg);
    expect(gg).toBe(b);
    expect(r).toBeGreaterThan(32);
    expect(r).toBeLessThan(128);
    expect(px[2]?.[0]).toBeGreaterThan(128);
    expect(px[2]?.[0]).toBeLessThan(224);
  });

  it('a flat armour with range adaptation takes the middle of the palette', () => {
    expect(run({}, extractPalette(INGOT), image(2, 1, [g(100), g(100)]))).toEqual([MID, MID]);
  });

  it('one-colour ramp paints that colour; empty inputs are refused', () => {
    const one = extractPalette(image(1, 1, [[200, 40, 40, 255]]));
    const px = run({ mode: 'smooth' }, one);
    expect(px[0]).toEqual([200, 40, 40, 255]);
    expect(() => transferPalette(ARMOR, [], DEFAULTS)).toThrow();
    expect(() => sampleSmoothRamp([], 0.5)).toThrow();
    expect(() => nearestByLightness([], 0.5)).toThrow();
  });

  it('merges ramp stops closer than 0.008 in lightness', () => {
    const ramp = buildSmoothRamp(extractPalette(image(3, 1, [g(128), g(129), g(224)])));
    expect(ramp).toHaveLength(2);
    expect(ramp[0]?.weight).toBe(2);
  });

  it('keeps alpha and only uses active colours in palette and quantile modes', async () => {
    const pixel = fc.tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }));
    await fc.assert(fc.property(
      fc.array(pixel, { minLength: 1, maxLength: 24 }), fc.array(pixel, { minLength: 1, maxLength: 12 }),
      fc.constantFrom(...TRANSFER_MODES), fc.boolean(), fc.boolean(),
      (armor, ingot, mode, normalize, invert) => {
        const palette = extractPalette(image(ingot.length, 1, ingot));
        fc.pre(palette.length > 0);
        const out = transferPalette(image(armor.length, 1, armor), palette, { mode, normalize, invert });
        const allowed = new Set(palette.map((c) => c.hex));
        armor.forEach((src, i) => {
          const o = out.data.slice(i * 4, i * 4 + 4);
          expect(o[3]).toBe(src[3]);
          if (src[3] === 0) expect(Array.from(o)).toEqual(src);
          else if (mode !== 'smooth') expect(allowed.has(rgbToHex(o[0] ?? 0, o[1] ?? 0, o[2] ?? 0))).toBe(true);
        });
      },
    ));
  });
});

describe('adjustments', () => {
  const base = transferPalette(ARMOR, extractPalette(INGOT), DEFAULTS);
  const adjust = (over: Partial<typeof NO_ADJUSTMENTS>): number[][] => pixels(applyAdjustments(base, { ...NO_ADJUSTMENTS, ...over }));

  it('all at zero returns the base itself', () => {
    expect(applyAdjustments(base, NO_ADJUSTMENTS)).toBe(base);
  });

  it('brightness +50: dark gray 32 becomes 160, mid clamps to white', () => {
    const px = adjust({ bri: 50 });
    expect(px[0]).toEqual([160, 160, 160, 255]);
    expect(px[1]).toEqual([255, 255, 255, 255]);
  });

  it('saturation +100 on #808080 gives [255, 1, 1]; -100 leaves grays', () => {
    expect(adjust({ sat: 100 })[1]).toEqual([255, 1, 1, 255]);
    expect(adjust({ sat: -100 })).toEqual(pixels(base));
  });

  it('contrast -100 gives 86 / 170, -50 gives 63 / 193, +100 clamps', () => {
    expect([adjust({ con: -100 })[0]?.[0], adjust({ con: -100 })[3]?.[0], adjust({ con: -100 })[1]?.[0]]).toEqual([86, 170, 128]);
    expect([adjust({ con: -50 })[0]?.[0], adjust({ con: -50 })[3]?.[0]]).toEqual([63, 193]);
    expect(adjust({ con: 100 })[0]?.slice(0, 3)).toEqual([0, 0, 0]);
    expect(adjust({ con: 100 })[3]?.slice(0, 3)).toEqual([255, 255, 255]);
    expect(contrastFactor(0)).toBeCloseTo(1, 12);
  });

  it('hue rotates red to green (+120) and cyan (+/-180)', () => {
    const red = image(1, 1, [[255, 0, 0, 255]]);
    expect(pixels(applyAdjustments(red, { ...NO_ADJUSTMENTS, hue: 120 }))).toEqual([[0, 255, 0, 255]]);
    expect(pixels(applyAdjustments(red, { ...NO_ADJUSTMENTS, hue: -180 }))).toEqual([[0, 255, 255, 255]]);
    expect(pixels(applyAdjustments(red, { ...NO_ADJUSTMENTS, hue: 180 }))).toEqual([[0, 255, 255, 255]]);
  });

  it('never touches transparent pixels', () => {
    expect(adjust({ bri: 60, sat: 60, hue: 60 })[4]).toEqual(CLEAR);
  });

  it('value labels', () => {
    expect(adjustmentText('hue', 45)).toBe('45°');
    expect(adjustmentText('hue', -180)).toBe('-180°');
    expect(adjustmentText('sat', 10)).toBe('+10%');
    expect(adjustmentText('bri', -20)).toBe('-20%');
    expect(adjustmentText('con', 0)).toBe('0%');
  });
});

describe('download names', () => {
  it('builds the recolor name from the last extension only', () => {
    expect(recolorName('Diamond Chest.v2.png')).toBe('Diamond Chest.v2_recolor.png');
    expect(recolorName('noext')).toBe('noext_recolor.png');
    expect(DEFAULT_RECOLOR_NAME).toBe('armure_coloree.png');
  });

  it('recognises BeltariaContent names case-insensitively', () => {
    expect(bcNameOf('Layer_2.PNG')).toBe('layer_2.png');
    expect(bcNameOf('layer_3.png')).toBeNull();
    expect(isDownloadChoice('boots.png')).toBe(true);
    expect(isDownloadChoice('../x.png')).toBe(false);
  });

  it('hints where the file goes', () => {
    expect(downloadHint(downloadName('layer_1.png', 'x_recolor.png'))).toBe('Dossier BC : pack-src/armor/<set>/layer_1.png');
    expect(downloadHint(downloadName('recolor', 'x_recolor.png')))
      .toBe('x_recolor.png — renommez-le layer_1.png, layer_2.png, layer.png ou <pièce>.png pour BeltariaContent.');
    expect(imageSizeText(4, 2)).toBe('4 x 2 px');
  });
});
