import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { indexZip } from '../../src/core/zip-read';
import { writeZip } from '../../src/core/zip-write';
import type { Pixels } from '../../src/rules/fusion/palette';
import { safeDownloadName, safeRecolorName, setIdOf } from './boundary';
import * as F from './fusion';
import { readOfferedSet } from './loader';
import { BACK_VIEW, FRONT_VIEW, LAYER1_BLITS, LAYER2_BLITS, mirrorLimb, nextWave, skinScale } from './skin';
import { leadText, packHeader } from './wording';

const enc = new TextEncoder();
const img = (w: number, h: number, px: readonly (readonly number[])[]): Pixels => ({ width: w, height: h, data: new Uint8ClampedArray(px.flat()) });
const g = (v: number): number[] => [v, v, v, 255];
const ARMOR = img(4, 2, [g(0), g(64), g(128), g(255), [0, 0, 0, 0], g(64), g(64), g(128)]);
const INGOT = img(3, 1, [[40, 10, 10, 255], [120, 60, 30, 255], [250, 200, 150, 255]]);

describe('boundary', () => {
  it('download names lose the characters systems refuse, and trailing dots and spaces', () => {
    expect(safeDownloadName('a:b_recolor.png')).toBe('a_b_recolor.png');
    expect(safeDownloadName('x<y>|"?*\\/z.png')).toBe('x_y_______z.png');
    expect(safeDownloadName('tab\there. ')).toBe('tab_here');
    expect(safeDownloadName('...')).toBe('_');
    expect(safeRecolorName('a:b.png')).toBe('a_b_recolor.png');
    expect(safeRecolorName('Diamond Chest.v2.PNG')).toBe('Diamond Chest.v2_recolor.png');
    expect(setIdOf('  onyx ')).toBe('onyx');
  });

  it('property: a safe name never holds a refused character nor ends with a dot or a space', async () => {
    await fc.assert(fc.property(fc.string(), (s) => {
      const out = safeDownloadName(s);
      // eslint-disable-next-line no-control-regex -- the property checks control characters are gone
      expect(out).not.toMatch(/[\u0000-\u001f<>:"/\\|?*]/);
      expect(out).not.toMatch(/[. ]$/);
      expect(out.length).toBeGreaterThan(0);
    }));
  });
});

describe('fusion state', () => {
  const ready = (): F.FusionState => F.withIngot(F.withArmor(F.EMPTY_FUSION, { name: 'steel.png', image: ARMOR, fromPack: false }), { name: 'i.png', image: INGOT, fromPack: false });

  it('needs both images before a result, then is ready', () => {
    const a = F.withArmor(F.EMPTY_FUSION, { name: 'steel.png', image: ARMOR, fromPack: false });
    expect(a.result).toBeNull();
    expect(a.badge).toBe('idle');
    const s = ready();
    expect(s.badge).toBe('ready');
    expect(s.result?.width).toBe(4);
    expect(F.currentDownloadName(s)).toBe('steel_recolor.png');
  });

  it('a BeltariaContent armour name selects itself; a later other name keeps it (old page QUIRK kept)', () => {
    const s = F.withArmor(F.EMPTY_FUSION, { name: 'Layer_2.PNG', image: ARMOR, fromPack: false });
    expect(s.choice).toBe('layer_2.png');
    expect(F.withArmor(s, { name: 'other.png', image: ARMOR, fromPack: false }).choice).toBe('layer_2.png');
  });

  it('reset puts back the options, the swatches and the name menu', () => {
    let s = F.withChoice(F.withAdjustment(F.withSwatchToggled(F.withMode(ready(), 'quantile'), 0), 'bri', 50), 'boots.png');
    s = F.withInvert(F.withNormalize(s, false), true);
    const r = F.reset(s);
    expect([r.mode, r.normalize, r.invert, r.choice]).toEqual(['palette', true, false, 'recolor']);
    expect(r.adjust).toEqual({ hue: 0, sat: 0, bri: 0, con: 0 });
    expect(r.enabled.every(Boolean)).toBe(true);
    expect(r.result).toEqual(ready().result);
  });

  it('sliders change the result, not the base; the last active swatch stays', () => {
    const s = ready();
    const b = F.withAdjustment(s, 'bri', 100);
    expect(b.base).toBe(s.base);
    expect([...(b.result?.data.subarray(0, 4) ?? [])]).toEqual([255, 255, 255, 255]);
    let t = s;
    for (let i = 0; i < 3; i++) t = F.withSwatchToggled(t, i);
    expect(t.enabled.filter(Boolean)).toHaveLength(1);
    expect(F.withAllEnabled(t).enabled.every(Boolean)).toBe(true);
  });

  it('withoutPack drops only what came from the folder', () => {
    const fromPack = F.withIngot(F.withArmor(F.EMPTY_FUSION, { name: 'layer_1.png', image: ARMOR, fromPack: true }), { name: 'i.png', image: INGOT, fromPack: false });
    const out = F.withoutPack(fromPack);
    expect(out.armor).toBeNull();
    expect(out.ingot?.name).toBe('i.png');
    expect(out.result).toBeNull();
    expect(out.recolorName).toBe('armure_coloree.png');
    const mine = ready();
    expect(F.withoutPack(mine)).toBe(mine);
  });
});

describe('skin tables', () => {
  it('layer 1 dresses head, body, arms and legs; layer 2 body and legs (old preview order)', () => {
    expect(LAYER1_BLITS).toHaveLength(16);
    expect(LAYER2_BLITS).toHaveLength(8);
    expect(LAYER1_BLITS[0]).toMatchObject({ sx: 0, sy: 0, sw: 32, sh: 16, dx: 32, dy: 0, flip: false });
    expect(mirrorLimb(40, 48, 48)[0]).toMatchObject({ sx: 40, sy: 20, sw: 4, sh: 12, dx: 56, dy: 52, flip: true });
    expect(mirrorLimb(0, 0, 48)[5]).toMatchObject({ sx: 8, sy: 16, dx: 8, dy: 48 });
  });

  it('property: every blit reads inside a 64x32 layer and writes inside a 64x64 skin; views read inside the skin', async () => {
    for (const b of [...LAYER1_BLITS, ...LAYER2_BLITS]) {
      expect(b.sx + b.sw).toBeLessThanOrEqual(64);
      expect(b.sy + b.sh).toBeLessThanOrEqual(32);
      expect(b.dx + b.dw).toBeLessThanOrEqual(64);
      expect(b.dy + b.dh).toBeLessThanOrEqual(64);
    }
    for (const p of [...FRONT_VIEW, ...BACK_VIEW]) {
      expect(p.sx + p.w).toBeLessThanOrEqual(64);
      expect(p.dx + p.w).toBeLessThanOrEqual(16);
      expect(p.dy + p.h).toBeLessThanOrEqual(32);
    }
    await fc.assert(fc.property(fc.array(fc.integer({ min: 1, max: 64 }).map((k) => k * 64), { maxLength: 3 }), (widths) => {
      expect(skinScale(widths)).toBe(Math.max(1, ...widths.map((w) => w / 64)));
    }));
  });

  it('the glow wave steps by 3 and wraps at 128', () => {
    expect(nextWave(0)).toBe(3);
    expect(nextWave(123)).toBe(126);
    expect(nextWave(126)).toBe(0);
  });
});

describe('loader', () => {
  const decode = (bytes: Uint8Array): Promise<Pixels> => (new TextDecoder().decode(bytes) === 'bad' ? Promise.reject(new Error('bad')) : Promise.resolve(img(64, 32, Array.from({ length: 2048 }, () => g(1)))));
  const offered = (name: string, data: Uint8Array) => ({ name, path: name, read: () => Promise.resolve(data) });

  it('expands a zip, names the set after the zip, keeps an unreadable image without pixels and item icons', async () => {
    const zip = writeZip([
      { name: 'layer.png', data: enc.encode('ok') },
      { name: 'helmet.png', data: enc.encode('bad') },
    ]);
    expect(indexZip(zip).size).toBe(2);
    const set = await readOfferedSet([offered('Sanguin.ZIP', zip)], 'typed', decode, new AbortController().signal);
    expect(set.setId).toBe('sanguin');
    expect(set.files.get('layer.png')?.image?.width).toBe(64);
    expect(set.files.get('helmet.png')?.image).toBeNull();
    expect(set.files.get('helmet.png')?.label).toBe('armor/sanguin/helmet.png');
  });

  it('loose files take the typed id; an aborted read stops', async () => {
    const set = await readOfferedSet([offered('layer.png', enc.encode('ok'))], 'onyx', decode, new AbortController().signal);
    expect(set.setId).toBe('onyx');
    const c = new AbortController();
    c.abort();
    await expect(readOfferedSet([offered('layer.png', enc.encode('ok'))], 'onyx', decode, c.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('wording', () => {
  it('header and lead', () => {
    expect(packHeader(null)).toBe('Aucun dossier ouvert');
    expect(packHeader('Mon pack')).toBe('Pack ouvert : Mon pack');
    expect(leadText(1)).toBe('1 set. Un set : deux couches portées, quatre pièces, leurs icônes.');
    expect(leadText(3)).toBe('3 sets. Un set : deux couches portées, quatre pièces, leurs icônes.');
  });
});
