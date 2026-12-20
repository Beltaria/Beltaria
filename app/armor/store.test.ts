import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createMemorySource } from '../../src/pack/memory-source';
import type { PackSource } from '../../src/pack/source';
import type { Pixels } from '../../src/rules/fusion/palette';
import type { OfferedFile } from '../glyphs/loader';
import { ArmorStore, type ArmorState } from './store';

const enc = new TextEncoder();
const dec = new TextDecoder();

function solid(w: number, h: number, rgba: readonly number[]): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width: w, height: h, data };
}

/** Decodes by content: "bad*" throws, "odd*" is 30x30, "clear*" transparent, "ingot*" 2x1, else a 64x32 layer. */
function imageOf(text: string): Pixels {
  if (text.startsWith('bad')) throw new Error('not an image');
  if (text.startsWith('odd')) return solid(30, 30, [255, 0, 0, 255]);
  if (text.startsWith('clear')) return solid(2, 2, [0, 0, 0, 0]);
  if (text.startsWith('ingot')) return { width: 2, height: 1, data: new Uint8ClampedArray([10, 20, 200, 255, 200, 220, 255, 255]) };
  return solid(64, 32, [128, 128, 128, 255]);
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

/** A decoder whose decodes of the named contents wait for their gate. */
function decoder(gates = new Map<string, Promise<void>>()) {
  return async (bytes: Uint8Array): Promise<Pixels> => {
    const text = dec.decode(bytes);
    await gates.get(text);
    return imageOf(text);
  };
}

const file = (name: string, content: string, path = name): OfferedFile => ({ name, path, read: () => Promise.resolve(enc.encode(content)) });

function pack(name: string, sets: Record<string, readonly string[]>): PackSource {
  const files = [{ path: 'pack-src/pack.json', read: () => Promise.resolve(enc.encode('{}')) }];
  for (const [id, names] of Object.entries(sets)) {
    for (const n of names) files.push({ path: `pack-src/armor/${id}/${n}`, read: () => Promise.resolve(enc.encode(`${name}-${id}-${n}`)) });
  }
  return createMemorySource(name, files);
}

const settle = async (): Promise<void> => { for (let i = 0; i < 200; i++) await Promise.resolve(); };
const names = (s: ArmorState): string[] => [...s.set.files.keys()].sort();

describe('ArmorStore: set loads', () => {
  it('reads the first set of the opened pack, lists every set, and reads a source only once on its own', async () => {
    const store = new ArmorStore({ decode: decoder() });
    const source = pack('Mon pack', { beta: ['layer.png'], alpha: ['layer_1.png', 'layer_2.png', 'helmet.png'] });
    expect(await store.loadPack(source)).toBe('done');
    const s = store.getState();
    expect(s.packSets).toEqual(['alpha', 'beta']);
    expect(s.packRead).toEqual({ name: 'Mon pack', status: 'done' });
    expect(s.set.typedId).toBe('alpha');
    expect(s.set.fromPack).toBe(true);
    expect(names(s)).toEqual(['helmet.png', 'layer_1.png', 'layer_2.png']);
    expect(s.set.files.get('layer_1.png')?.label).toBe('armor/alpha/layer_1.png');
    store.setTypedId('edited');
    const before = store.getState();
    expect(await store.loadPack(source)).toBe('done');
    expect(store.getState()).toBe(before);
    expect(await store.loadPack(source, true)).toBe('done');
    expect(store.getState().set.typedId).toBe('alpha');
  });

  it('reads the items/<set>_<piece>/texture.png icons of a pack set', async () => {
    const source = createMemorySource('P', [
      { path: 'pack-src/armor/onyx/layer.png', read: () => Promise.resolve(enc.encode('layer')) },
      { path: 'pack-src/items/onyx_boots/texture.png', read: () => Promise.resolve(enc.encode('boots')) },
    ]);
    const store = new ArmorStore({ decode: decoder() });
    await store.loadPack(source);
    expect([...store.getState().set.itemIcons.keys()]).toEqual(['boots']);
    expect(dec.decode(store.getState().set.itemIcons.get('boots'))).toBe('boots');
  });

  it('a set picked in the list loads from the pack; a set not in the list is refused', async () => {
    const store = new ArmorStore({ decode: decoder() });
    await store.loadPack(pack('P', { alpha: ['layer.png'], beta: ['layer_1.png', 'layer_2.png'] }));
    expect(await store.loadPackSet('beta')).toBe('done');
    expect(store.getState().set.typedId).toBe('beta');
    expect(await store.loadPackSet('../alpha')).toBe('failed');
    expect(store.getState().set.typedId).toBe('beta');
  });

  it('a newer set load cancels the older one, whatever order their decodes finish in', async () => {
    const slow = deferred();
    const store = new ArmorStore({ decode: decoder(new Map([['first', slow.promise]])) });
    const a = store.loadSetFiles([file('layer.png', 'first', 'a/layer.png')]);
    const b = store.loadSetFiles([file('layer.png', 'second', 'b/layer.png')]);
    expect(await b).toBe('done');
    slow.resolve();
    expect(await a).toBe('superseded');
    expect(store.getState().set.typedId).toBe('b');
  });

  it('a drop during the pack read cancels the read at once, and the read never lands', async () => {
    const slow = deferred();
    const store = new ArmorStore({ decode: decoder(new Map([['P-alpha-layer.png', slow.promise]])) });
    const read = store.loadPack(pack('P', { alpha: ['layer.png'] }));
    await settle();
    expect(store.getState().packRead?.status).toBe('reading');
    const drop = store.loadSetFiles([file('layer.png', 'mine', 'mine/layer.png')]);
    expect(store.getState().packRead?.status).toBe('cancelled');
    await drop;
    slow.resolve();
    expect(await read).toBe('superseded');
    expect(store.getState().set.typedId).toBe('mine');
    expect(store.getState().set.fromPack).toBe(false);
  });

  it('closing the folder removes the set read from it, keeps a dropped set, and aborts a running read', async () => {
    const store = new ArmorStore({ decode: decoder() });
    const source = pack('P', { alpha: ['layer.png'] });
    await store.loadPack(source);
    store.closePack();
    expect(store.getState().set.files.size).toBe(0);
    expect(store.getState().packSets).toEqual([]);
    expect(store.getState().packRead).toBeNull();
    await store.loadSetFiles([file('layer.png', 'mine', 'mine/layer.png')]);
    const slow = deferred();
    const gated = new ArmorStore({ decode: decoder(new Map([['P-alpha-layer.png', slow.promise]])) });
    await gated.loadSetFiles([file('layer.png', 'mine', 'mine/layer.png')]);
    const read = gated.loadPack(source);
    await settle();
    gated.closePack();
    slow.resolve();
    expect(await read).toBe('superseded');
    expect(gated.getState().set.typedId).toBe('mine');
    expect(gated.getState().loading).toEqual({});
  });

  it('followPack closes when the open folder changes, and a folder opened again is read again', async () => {
    const store = new ArmorStore({ decode: decoder() });
    const a = pack('A', { alpha: ['layer.png'] });
    await store.loadPack(a);
    store.followPack(a);
    expect(store.getState().set.fromPack).toBe(true);
    store.followPack(null);
    expect(store.getState().set.files.size).toBe(0);
    expect(await store.loadPack(a)).toBe('done');
    expect(store.getState().set.typedId).toBe('alpha');
  });

  it('a pack read that throws says so and leaves no pack data', async () => {
    const broken: PackSource = { ...pack('X', {}), list: () => Promise.reject(new Error('disque débranché')) };
    const store = new ArmorStore({ decode: decoder() });
    expect(await store.loadPack(broken)).toBe('failed');
    expect(store.getState().packRead).toEqual({ name: 'X', status: 'failed', error: '❌ Dossier « X » : disque débranché' });
    expect(store.getState().packSets).toEqual([]);
  });

  it('a zip that cannot be read shows its error and keeps the set', async () => {
    const store = new ArmorStore({ decode: decoder() });
    await store.loadSetFiles([file('layer.png', 'mine', 'mine/layer.png')]);
    expect(await store.loadSetFiles([file('broken.zip', 'not a zip')])).toBe('failed');
    expect(store.getState().set.typedId).toBe('mine');
    expect(store.getState().set.notice).toMatch(/^❌ /);
  });
});

describe('ArmorStore: set id and notice', () => {
  it('loose files with no set folder keep the typed id; typing clears the last notice', async () => {
    const store = new ArmorStore({ decode: decoder() });
    store.setTypedId('onyx');
    expect(await store.loadSetFiles([file('layer_1.png', 'layer')])).toBe('done');
    expect(store.getState().set.typedId).toBe('onyx');
    store.sayExportError('❌ refus');
    expect(store.getState().set.notice).toBe('❌ refus');
    store.setTypedId('onyx2');
    expect(store.getState().set.notice).toBeNull();
  });
});

describe('ArmorStore: layer slots', () => {
  it('a valid layer fills its slot; a bad size or an unreadable image is refused and the previous file stays', async () => {
    const store = new ArmorStore({ decode: decoder() });
    expect(await store.loadLayer('1', file('mine.png', 'layer'))).toBe('done');
    expect(store.getState().set.files.get('layer_1.png')?.label).toBe('mine.png');
    expect(await store.loadLayer('1', file('odd.png', 'odd'))).toBe('failed');
    expect(store.getState().set.slotErrors['1']).toBe('❌ odd.png : 30x30 (attendu 64x32 ou un multiple : 128x64, 256x128...)');
    expect(store.getState().set.files.get('layer_1.png')?.label).toBe('mine.png');
    expect(await store.loadLayer('1', file('bad.png', 'bad'))).toBe('failed');
    expect(store.getState().set.slotErrors['1']).toBe('❌ bad.png : image illisible');
    expect(await store.loadLayer('1', file('ok.png', 'layer'))).toBe('done');
    expect(store.getState().set.slotErrors['1']).toBeUndefined();
  });

  it('two slots loading at once both land', async () => {
    const gate = deferred();
    const store = new ArmorStore({ decode: decoder(new Map([['layer-a', gate.promise]])) });
    const a = store.loadLayer('1', file('a.png', 'layer-a'));
    const b = store.loadLayer('2', file('b.png', 'layer-b'));
    await b;
    gate.resolve();
    expect(await a).toBe('done');
    expect(names(store.getState())).toEqual(['layer_1.png', 'layer_2.png']);
  });
});

describe('ArmorStore: recolour', () => {
  it('a refused armour keeps the previous armour and name (the old page renamed the download first)', async () => {
    const store = new ArmorStore({ decode: decoder() });
    await store.loadFusionArmor(file('steel.png', 'layer'));
    expect(store.getState().fusion.recolorName).toBe('steel_recolor.png');
    expect(await store.loadFusionArmor(file('helmet.png', 'bad'))).toBe('failed');
    const f = store.getState().fusion;
    expect(f.recolorName).toBe('steel_recolor.png');
    expect(f.choice).toBe('recolor');
    expect(f.badge).toBe('invalid');
    expect(f.notice).toBe('❌ helmet.png : image illisible. Image précédente conservée.');
  });

  it('one image alone leaves the badge waiting, not stuck on "busy"', async () => {
    const store = new ArmorStore({ decode: decoder() });
    await store.loadFusionArmor(file('steel.png', 'layer'));
    expect(store.getState().fusion.badge).toBe('idle');
    const other = new ArmorStore({ decode: decoder() });
    await other.loadFusionIngot(file('gold.png', 'ingot'));
    expect(other.getState().fusion.badge).toBe('idle');
  });

  it('a set layer chosen while an armour decodes ends the "busy" badge that load started', async () => {
    const gate = deferred();
    const store = new ArmorStore({ decode: decoder(new Map([['layer-slow', gate.promise]])) });
    await store.loadPack(pack('P', { alpha: ['layer_1.png'] }));
    const running = store.loadFusionArmor(file('steel.png', 'layer-slow'));
    expect(store.getState().fusion.badge).toBe('busy');
    expect(store.useSetLayer('layer_1.png')).toBe(true);
    gate.resolve();
    expect(await running).toBe('superseded');
    // No ingot yet: waiting, never "Génération..." with nothing running.
    expect(store.getState().fusion.badge).toBe('idle');
    expect(store.getState().loading).not.toHaveProperty('armor');
  });

  it('a fully transparent ingot is refused with a message; the previous palette stays', async () => {
    const store = new ArmorStore({ decode: decoder() });
    await store.loadFusionArmor(file('steel.png', 'layer'));
    await store.loadFusionIngot(file('gold.png', 'ingot'));
    const palette = store.getState().fusion.palette;
    expect(palette).toHaveLength(2);
    expect(store.getState().fusion.badge).toBe('ready');
    await store.loadFusionIngot(file('vide.png', 'clear'));
    const f = store.getState().fusion;
    expect(f.palette).toBe(palette);
    expect(f.ingot?.name).toBe('gold.png');
    expect(f.notice).toBe('❌ vide.png : lingot entièrement transparent, aucune couleur à extraire. Lingot précédent conservé.');
  });

  it('a newer armour load wins over an older one', async () => {
    const slow = deferred();
    const store = new ArmorStore({ decode: decoder(new Map([['layer-old', slow.promise]])) });
    const a = store.loadFusionArmor(file('old.png', 'layer-old'));
    await store.loadFusionArmor(file('new.png', 'layer-new'));
    slow.resolve();
    expect(await a).toBe('superseded');
    expect(store.getState().fusion.armor?.name).toBe('new.png');
  });

  it('useSetLayer recolours a layer of the set; a pack layer goes when the folder closes', async () => {
    const store = new ArmorStore({ decode: decoder() });
    await store.loadPack(pack('P', { alpha: ['layer_1.png', 'layer_2.png'] }));
    expect(store.useSetLayer('layer_2.png')).toBe(true);
    expect(store.getState().fusion.choice).toBe('layer_2.png');
    expect(store.getState().fusion.armor?.fromPack).toBe(true);
    expect(store.useSetLayer('missing.png')).toBe(false);
    store.closePack();
    expect(store.getState().fusion.armor).toBeNull();
    expect(store.getState().fusion.recolorName).toBe('armure_coloree.png');
  });

  it('a forged slider value is ignored when not a number, else rounded into the slider range', () => {
    const store = new ArmorStore({ decode: decoder() });
    store.setAdjustment('hue', Number.NaN);
    store.setAdjustment('sat', Number.POSITIVE_INFINITY);
    expect(store.getState().fusion.adjust).toEqual({ hue: 0, sat: 0, bri: 0, con: 0 });
    store.setAdjustment('hue', 999);
    store.setAdjustment('sat', -1e9);
    store.setAdjustment('bri', 12.6);
    expect(store.getState().fusion.adjust).toEqual({ hue: 180, sat: -100, bri: 13, con: 0 });
  });

  it('a forged menu value is ignored', () => {
    const store = new ArmorStore({ decode: decoder() });
    store.setChoice('../../evil.png');
    expect(store.getState().fusion.choice).toBe('recolor');
    store.setChoice('boots.png');
    expect(store.getState().fusion.choice).toBe('boots.png');
  });
});

/** What came from a folder is on screen only with that folder's read finished. */
function checkInvariants(s: ArmorState, packSetIds: ReadonlyMap<string, readonly string[]>): void {
  const done = s.packRead?.status === 'done' ? s.packRead.name : null;
  if (s.set.fromPack) {
    expect(done).not.toBeNull();
    const ids = packSetIds.get(done ?? '') ?? [];
    for (const f of s.set.files.values()) {
      if (!f.label.startsWith('armor/')) continue; // a layer the user uploaded on top
      expect(ids.some((id) => f.label.startsWith(`armor/${id}/`))).toBe(true);
    }
  }
  if (s.packSets.length) {
    expect(done).not.toBeNull();
    expect(s.packSets).toEqual(packSetIds.get(done ?? ''));
  }
  if (s.fusion.armor?.fromPack) expect(done).not.toBeNull();
  // "Génération..." only while an armour or ingot read runs.
  if (s.fusion.badge === 'busy') expect(s.loading.armor !== undefined || s.loading.ingot !== undefined).toBe(true);
}

describe('ArmorStore: property', () => {
  it('property: over any order of folder opens, re-reads, set picks, drops, uploads, recolour loads, edits, closes and remounts, held and released, folder data shows only under its finished read, a remount changes nothing, and a close leaves none', async () => {
    type Op =
      | { readonly kind: 'pack'; readonly name: 'A' | 'B'; readonly again: boolean }
      | { readonly kind: 'pick'; readonly id: string }
      | { readonly kind: 'drop' }
      | { readonly kind: 'layer'; readonly slot: '1' | '2' | 'both' }
      | { readonly kind: 'armor' }
      | { readonly kind: 'ingot' }
      | { readonly kind: 'useLayer' }
      | { readonly kind: 'edit' }
      | { readonly kind: 'close' }
      | { readonly kind: 'remount' }
      | { readonly kind: 'release'; readonly at: number };
    const op: fc.Arbitrary<Op> = fc.oneof(
      fc.record({ kind: fc.constant('pack' as const), name: fc.constantFrom('A' as const, 'B' as const), again: fc.boolean() }),
      fc.record({ kind: fc.constant('pick' as const), id: fc.constantFrom('alpha', 'beta', 'gamma') }),
      fc.constant({ kind: 'drop' as const }),
      fc.record({ kind: fc.constant('layer' as const), slot: fc.constantFrom('1' as const, '2' as const, 'both' as const) }),
      fc.constant({ kind: 'armor' as const }),
      fc.constant({ kind: 'ingot' as const }),
      fc.constant({ kind: 'useLayer' as const }),
      fc.constant({ kind: 'edit' as const }),
      fc.constant({ kind: 'close' as const }),
      fc.constant({ kind: 'remount' as const }),
      fc.record({ kind: fc.constant('release' as const), at: fc.nat() }),
    );
    const packSetIds = new Map<string, readonly string[]>([['A', ['alpha', 'beta']], ['B', ['gamma']]]);
    await fc.assert(fc.property(fc.array(op, { minLength: 1, maxLength: 14 }), async (ops) => {
      const held: (() => void)[] = [];
      const decode = async (bytes: Uint8Array): Promise<Pixels> => {
        await new Promise<void>((r) => { held.push(r); });
        return imageOf(dec.decode(bytes));
      };
      const store = new ArmorStore({ decode });
      store.subscribe((s) => { checkInvariants(s, packSetIds); });
      const sources = { A: pack('A', { alpha: ['layer.png', 'helmet.png'], beta: ['layer_1.png', 'layer_2.png'] }), B: pack('B', { gamma: ['layer.png'] }) };
      let pending = 0;
      const track = (load: Promise<unknown>): void => {
        pending++;
        void load.finally(() => { pending--; });
      };
      let opened: 'A' | 'B' | null = null;
      let n = 0;
      for (const o of ops) {
        if (o.kind === 'pack') { opened = o.name; store.followPack(sources[o.name]); track(store.loadPack(sources[o.name], o.again)); }
        else if (o.kind === 'pick') track(store.loadPackSet(o.id));
        else if (o.kind === 'drop') track(store.loadSetFiles([file('layer.png', 'drop' + String(n), `d${String(n++)}/layer.png`)]));
        else if (o.kind === 'layer') track(store.loadLayer(o.slot, file(`l${String(n++)}.png`, 'layer')));
        else if (o.kind === 'armor') track(store.loadFusionArmor(file(`a${String(n++)}.png`, 'layer')));
        else if (o.kind === 'ingot') track(store.loadFusionIngot(file(`i${String(n++)}.png`, 'ingot')));
        else if (o.kind === 'useLayer') store.useSetLayer([...store.getState().set.files.keys()][0] ?? 'none');
        else if (o.kind === 'edit') { store.setTypedId('typed' + String(n++)); store.setAdjustment('hue', 30); }
        else if (o.kind === 'close') { opened = null; store.followPack(null); }
        else if (o.kind === 'remount') {
          if (opened !== null) {
            const before = store.getState();
            track(store.loadPack(sources[opened]));
            expect(store.getState()).toBe(before);
          }
        }
        else if (held.length) held.splice(o.at % held.length, 1)[0]?.();
        await settle();
        checkInvariants(store.getState(), packSetIds);
      }
      store.followPack(null);
      while (pending > 0) { held.shift()?.(); await settle(); }
      const s = store.getState();
      expect(s.set.fromPack).toBe(false);
      expect(s.packSets).toEqual([]);
      expect(s.packRead).toBeNull();
      expect(s.fusion.armor?.fromPack ?? false).toBe(false);
      expect(s.loading).toEqual({});
    }), { numRuns: 300 });
  });
});
