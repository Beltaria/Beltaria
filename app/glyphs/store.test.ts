// The icon store: newest load wins, progress, edits kept across a running load, pack open/close.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createMemorySource } from '../../src/pack/memory-source';
import type { PackSource } from '../../src/pack/source';
import type { RgbaImage } from '../../src/rules/glyphs/atlas';
import type { OfferedFile } from './loader';
import { GlyphStore, type GlyphState } from './store';
import type { Decoded } from './workspace';

const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((res) => { resolve = res; });
  return { promise, resolve };
}

const enc = (s: string) => new TextEncoder().encode(s);

function solid(w: number, h: number): RgbaImage {
  return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
}

/** Decodes any bytes to a 16x16 square; `gates` hold the decode of the named bytes until released. */
function decoder(gates = new Map<string, Promise<void>>()) {
  return async (bytes: Uint8Array): Promise<Decoded> => {
    await gates.get(new TextDecoder().decode(bytes));
    return { image: solid(16, 16), unreadable: null };
  };
}

const file = (name: string, body = name): OfferedFile => ({ name, path: name, read: () => Promise.resolve(enc(body)) });

const ids = (s: GlyphState) => s.workspace.icons.map((e) => e.id);

/** A badge's three pieces as the Grades tab sends them: glyphs/<prefix>_<piece>/texture.png. */
const rankPieces = (prefix: string): OfferedFile[] => ['left', '0', 'right'].map((p) => {
  const path = `glyphs/${prefix}_${p}/texture.png`;
  return { name: 'texture.png', path, read: () => Promise.resolve(enc(path)) };
});

function pack(name: string, icons: readonly string[]): PackSource {
  return createMemorySource(name, [
    { path: 'pack-src/pack.json', read: () => Promise.resolve(enc('{ "description": "d" }')) },
    ...icons.map((id) => ({ path: `pack-src/glyphs/${id}/texture.png`, read: () => Promise.resolve(enc(id)) })),
  ]);
}

describe('GlyphStore: newest load wins', () => {
  it('an older drop that finishes after a newer one writes nothing', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['old', slow.promise]])), pause: () => Promise.resolve() });
    const first = store.loadFiles([file('old.png', 'old')]);
    const second = store.loadFiles([file('new.png', 'new')]);
    expect(await second).toBe('done');
    slow.resolve();
    expect(await first).toBe('superseded');
    expect(ids(store.getState())).toEqual(['new']);
    expect(store.getState().loading).toBeNull();
  });

  it('another pack replaces the previous one even when the previous read ends last', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['a1', slow.promise]])), pause: () => Promise.resolve() });
    const a = store.loadPack(pack('A', ['a1']));
    const b = store.loadPack(pack('B', ['b1', 'b2']));
    expect(await b).toBe('done');
    slow.resolve();
    expect(await a).toBe('superseded');
    expect(ids(store.getState())).toEqual(['b1', 'b2']);
    expect(store.getState().workspace.pack).toBe('B');
  });

  it('clearing cancels a running load', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['x', slow.promise]])), pause: () => Promise.resolve() });
    const load = store.loadFiles([file('x.png', 'x')]);
    store.clear();
    slow.resolve();
    expect(await load).toBe('superseded');
    expect(ids(store.getState())).toEqual([]);
  });

  it('a superseded pack read can be read again', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['p', slow.promise]])), pause: () => Promise.resolve() });
    const source = pack('P', ['p']);
    const first = store.loadPack(source);
    const drop = store.loadFiles([file('d.png', 'd')]);
    await drop;
    slow.resolve();
    expect(await first).toBe('superseded');
    // A plain call (the screen mounting again) keeps the drop; only "read again" restarts the read.
    await store.loadPack(source);
    expect(ids(store.getState())).toEqual(['d']);
    expect(store.getState().packRead).toEqual({ name: 'P', status: 'cancelled' });
    expect(await store.loadPack(source, true)).toBe('done');
    expect(ids(store.getState())).toEqual(['p']);
  });

  it('property: whatever order the loads finish in, the state is the last load started', async () => {
    await fc.assert(fc.property(fc.array(fc.nat(), { minLength: 1, maxLength: 5 }), async (order) => {
      const gates = order.map(() => deferred());
      const map = new Map(gates.map((g, i) => ['f' + String(i), g.promise]));
      const store = new GlyphStore({ decode: decoder(map), pause: () => Promise.resolve() });
      const loads = gates.map((_, i) => store.loadFiles([file(`f${String(i)}.png`, 'f' + String(i))]));
      const release = [...gates.keys()].sort((x, y) => (order[x] ?? 0) - (order[y] ?? 0) || x - y);
      for (const i of release) { gates[i]?.resolve(); await settle(); }
      await Promise.all(loads);
      expect(ids(store.getState())).toEqual(['f' + String(gates.length - 1)]);
    }));
  });
});

describe('GlyphStore: progress and edits', () => {
  it('reports progress per decoded image and yields between them', async () => {
    let pauses = 0;
    const store = new GlyphStore({ decode: decoder(), pause: () => { pauses++; return Promise.resolve(); } });
    const seen: string[] = [];
    store.subscribe((s) => { if (s.loading) seen.push(`${String(s.loading.done)}/${String(s.loading.total)}`); });
    await store.loadFiles([file('a.png'), file('b.png'), file('c.png')]);
    expect(seen).toContain('0/3');
    expect(seen).toContain('3/3');
    expect(pauses).toBe(3);
  });

  it('a rename made while a load runs is kept when the load lands', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['late', slow.promise]])), pause: () => Promise.resolve() });
    await store.loadFiles([file('vip.png')]);
    const key = store.getState().workspace.icons[0]?.key ?? 0;
    const load = store.loadFiles([file('late.png', 'late')]);
    expect(store.rename(key, 'elite')).toBeNull();
    slow.resolve();
    await load;
    expect(ids(store.getState())).toEqual(['elite', 'late']);
  });

  it('renames are refused (unchanged) for a dots-only or taken id', async () => {
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    await store.loadFiles([file('a.png'), file('b.png')]);
    const key = store.getState().workspace.icons[0]?.key ?? 0;
    expect(store.rename(key, '..')).toContain('seulement de points');
    expect(store.rename(key, 'b')).toContain('existe déjà');
    expect(ids(store.getState())).toEqual(['a', 'b']);
  });

  it('a refused duplicate can replace the icon or be renamed back in', async () => {
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    await store.loadFiles([file('vip.png', 'one')]);
    await store.loadFiles([file('vip.png', 'two'), file('VIP.png', 'three')]);
    const [two, three] = store.getState().workspace.refused;
    expect(store.getState().workspace.refused).toHaveLength(2);
    expect(store.replaceWith(two?.key ?? 0)).toBeNull();
    expect(new TextDecoder().decode(store.getState().workspace.icons[0]?.bytes)).toBe('two');
    expect(store.renameRefused(three?.key ?? 0, 'vip_or')).toBeNull();
    expect(ids(store.getState())).toEqual(['vip', 'vip_or']);
    expect(store.getState().workspace.refused).toEqual([]);
  });

  it('closing the pack empties the screen; a drop without pack stays', async () => {
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    await store.loadFiles([file('solo.png')]);
    store.closePack();
    expect(ids(store.getState())).toEqual(['solo']);
    await store.loadPack(pack('P', ['p']));
    store.closePack();
    expect(ids(store.getState())).toEqual([]);
  });

  it('clearing or opening a pack keeps the client font', async () => {
    const decode = (bytes: Uint8Array): Promise<Decoded> =>
      Promise.resolve({ image: new TextDecoder().decode(bytes) === 'ascii' ? solid(128, 128) : solid(16, 16), unreadable: null });
    const store = new GlyphStore({ decode, pause: () => Promise.resolve() });
    await store.loadFiles([file('ascii.png', 'ascii')], 'font');
    await store.loadFiles([file('vip.png')]);
    expect(store.getState().workspace.ascii).not.toBeNull();
    store.clear();
    expect(ids(store.getState())).toEqual([]);
    expect(store.getState().workspace.ascii).not.toBeNull();
    await store.loadPack(pack('P', ['p']));
    expect(ids(store.getState())).toEqual(['p']);
    expect(store.getState().workspace.ascii).not.toBeNull();
  });
});

/** Decodes "ascii" to a 128x128 client font, anything else to a 16x16 icon; `gates` hold the named bytes. */
function fontAwareDecoder(gates: Map<string, Promise<void>>) {
  return async (bytes: Uint8Array): Promise<Decoded> => {
    const name = new TextDecoder().decode(bytes);
    await gates.get(name);
    return { image: name === 'ascii' ? solid(128, 128) : solid(16, 16), unreadable: null };
  };
}

const PACK_NAMES = new Set(['A', 'B']);

/**
 * The invariants of the pack read, checked on every state: an icon read from a pack (its origin is the
 * pack name) is shown only when the state names that pack and says its read is done; a read in progress
 * shows a loading line.
 */
function checkPackInvariants(s: GlyphState): void {
  for (const icon of s.workspace.icons) {
    if (!PACK_NAMES.has(icon.origin)) continue;
    expect(s.workspace.pack).toBe(icon.origin);
    // Never next to the read of another pack (the reviewer's case: A's icons while B is read).
    const readingPack = /^Dossier « (.*) »$/u.exec(s.loading?.label ?? '')?.[1];
    if (readingPack !== undefined) expect(icon.origin).toBe(readingPack);
    expect(s.packRead).toEqual({ name: icon.origin, status: 'done' });
  }
  if (s.packRead?.status === 'reading') expect(s.loading).not.toBeNull();
  if (s.packRead) expect(s.workspace.pack).toBe(s.packRead.name);
}

describe('GlyphStore: a pack read cancelled by a newer load', () => {
  it('a drop during the read of pack B never shows pack A; closing leaves nothing', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['b1', slow.promise]])), pause: () => Promise.resolve() });
    expect(await store.loadPack(pack('A', ['a1', 'a2']))).toBe('done');
    const seen: string[][] = [];
    store.subscribe((s) => { seen.push(ids(s)); });
    const b = store.loadPack(pack('B', ['b1']));
    seen.push(ids(store.getState()));
    const reading = store.getState().packRead;
    const drop = store.loadFiles([file('d.png', 'd')]);
    expect(await drop).toBe('done');
    slow.resolve();
    expect(await b).toBe('superseded');
    seen.push(ids(store.getState()));
    expect(seen.flat().filter((id) => id.startsWith('a'))).toEqual([]);
    expect(ids(store.getState())).toEqual(['d']);
    expect(store.getState().workspace.pack).toBe('B');
    const cancelled = store.getState().packRead;
    store.closePack();
    expect(ids(store.getState())).toEqual([]);
    expect(reading).toEqual({ name: 'B', status: 'reading' });
    expect(cancelled).toEqual({ name: 'B', status: 'cancelled' });
    expect(store.getState().packRead).toBeNull();
  });

  it('"reread the folder" cancelled by a client font load, then closed: nothing left, the font stays', async () => {
    const gates = new Map<string, Promise<void>>();
    const store = new GlyphStore({ decode: fontAwareDecoder(gates), pause: () => Promise.resolve() });
    const source = pack('A', ['a1']);
    expect(await store.loadPack(source)).toBe('done');
    const slow = deferred();
    gates.set('a1', slow.promise);
    const again = store.loadPack(source, true);
    const font = store.loadFiles([file('ascii.png', 'ascii')], 'font');
    expect(await font).toBe('done');
    expect(ids(store.getState())).toEqual([]);
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'cancelled' });
    slow.resolve();
    expect(await again).toBe('superseded');
    store.closePack();
    expect(ids(store.getState())).toEqual([]);
    expect(store.getState().workspace.ascii).not.toBeNull();
  });

  it('with no earlier pack, a read cancelled by a drop says so and can be read again', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['p', slow.promise]])), pause: () => Promise.resolve() });
    const source = pack('A', ['p']);
    const first = store.loadPack(source);
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'reading' });
    const drop = store.loadFiles([file('d.png', 'd')]);
    // Cancelled the moment the drop starts, not when the cancelled read notices it.
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'cancelled' });
    expect(await drop).toBe('done');
    slow.resolve();
    expect(await first).toBe('superseded');
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'cancelled' });
    expect(ids(store.getState())).toEqual(['d']);
    // The panel's button reads it again (the same source, as the effect would pass it).
    expect(await store.loadPack(source, true)).toBe('done');
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'done' });
    expect(ids(store.getState())).toEqual(['p']);
  });

  it('another folder opened (or the folder closed) from another screen drops the previous pack at once; drops without a pack stay', async () => {
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    const a = pack('A', ['a1']);
    await store.loadPack(a);
    store.followPack(a);
    expect(ids(store.getState())).toEqual(['a1']);
    store.followPack(pack('B', ['b1']));
    expect(ids(store.getState())).toEqual([]);
    expect(store.getState().packRead).toBeNull();
    await store.loadFiles([file('solo.png')]);
    store.followPack(null);
    expect(ids(store.getState())).toEqual(['solo']);
  });

  it('a read that is already running or done for the same source is not started again', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['p', slow.promise]])), pause: () => Promise.resolve() });
    const source = pack('A', ['p']);
    const first = store.loadPack(source);
    expect(await store.loadPack(source)).toBe('done'); // the effect re-running mid-read: no restart
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'reading' });
    slow.resolve();
    expect(await first).toBe('done');
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'done' });
  });

  it('a send of badge pieces will not cancel a running pack read: it waits, the read lands, the pieces land on top', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['p', slow.promise]])), pause: () => Promise.resolve() });
    const read = store.loadPack(pack('A', ['p']));
    const send = store.sendFiles(rankPieces('n'), 'Grades');
    await settle();
    // The read keeps running: the send has not superseded it.
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'reading' });
    slow.resolve();
    expect(await read).toBe('done');
    expect(await send).toBe('done');
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'done' });
    expect(ids(store.getState())).toEqual(['p', 'n_left', 'n_0', 'n_right']);
    expect(store.getState().status).toEqual({ text: 'Grades : 3 icône(s)', tone: 'ok' });
  });

  it('a send waiting for the pack read is superseded by a newer drop or a newer send, and writes nothing', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['p', slow.promise]])), pause: () => Promise.resolve() });
    const read = store.loadPack(pack('A', ['p']));
    const older = store.sendFiles(rankPieces('old'), 'Grades');
    const newer = store.sendFiles(rankPieces('new'), 'Grades');
    slow.resolve();
    expect(await read).toBe('done');
    expect(await older).toBe('superseded');
    expect(await newer).toBe('done');
    expect(ids(store.getState())).toEqual(['p', 'new_left', 'new_0', 'new_right']);

    const slow2 = deferred();
    const store2 = new GlyphStore({ decode: decoder(new Map([['p', slow2.promise]])), pause: () => Promise.resolve() });
    const read2 = store2.loadPack(pack('A', ['p']));
    const waiting = store2.sendFiles(rankPieces('s'), 'Grades');
    expect(await store2.loadFiles([file('d.png', 'd')])).toBe('done');
    slow2.resolve();
    expect(await read2).toBe('superseded');
    expect(await waiting).toBe('superseded');
    expect(ids(store2.getState())).toEqual(['d']);
  });

  it('with no pack read running, a send is a load at once', async () => {
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    expect(await store.loadPack(pack('A', ['p']))).toBe('done');
    expect(await store.sendFiles(rankPieces('n'), 'Grades')).toBe('done');
    expect(ids(store.getState())).toEqual(['p', 'n_left', 'n_0', 'n_right']);
  });

  it('a load of badge pieces (loadFiles, not the Grades tab\'s sendFiles): its pieces land together, the status names "Grades", and it cancels a running pack read', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['p', slow.promise]])), pause: () => Promise.resolve() });
    const read = store.loadPack(pack('A', ['p']));
    const pieces = ['niveau_left', 'niveau_0', 'niveau_right'].map((id): OfferedFile => {
      const path = `glyphs/${id}/texture.png`;
      return { name: 'texture.png', path, read: () => Promise.resolve(enc(id)) };
    });
    expect(await store.loadFiles(pieces, 'auto', 'Grades')).toBe('done');
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'cancelled' });
    // Several loose files: the loader names their origin "dépôt", like a drop of several PNGs.
    expect(store.getState().workspace.icons.map((e) => [e.id, e.origin])).toEqual([
      ['niveau_left', 'dépôt'], ['niveau_0', 'dépôt'], ['niveau_right', 'dépôt'],
    ]);
    expect(store.getState().status).toEqual({ text: 'Grades : 3 icône(s)', tone: 'ok' });
    slow.resolve();
    expect(await read).toBe('superseded');
    expect(ids(store.getState())).toEqual(['niveau_left', 'niveau_0', 'niveau_right']);
  });

  it('property: over any order of pack reads, drops, Grades sends, font loads, clears, closes and screen remounts, held and released, no pack icon is shown under another name, a send lands whole or not at all, a remount changes nothing, and a close leaves none', async () => {
    type Op =
      | { readonly kind: 'pack'; readonly name: 'A' | 'B'; readonly again: boolean }
      | { readonly kind: 'files' }
      | { readonly kind: 'ranks' }
      | { readonly kind: 'font' }
      | { readonly kind: 'close' }
      | { readonly kind: 'clear' }
      | { readonly kind: 'remount' }
      | { readonly kind: 'release'; readonly at: number };
    const op: fc.Arbitrary<Op> = fc.oneof(
      fc.record({ kind: fc.constant('pack' as const), name: fc.constantFrom('A' as const, 'B' as const), again: fc.boolean() }),
      fc.constant({ kind: 'files' as const }),
      fc.constant({ kind: 'ranks' as const }),
      fc.constant({ kind: 'font' as const }),
      fc.constant({ kind: 'close' as const }),
      fc.constant({ kind: 'clear' as const }),
      fc.constant({ kind: 'remount' as const }),
      fc.record({ kind: fc.constant('release' as const), at: fc.nat() }),
    );
    await fc.assert(fc.property(fc.array(op, { minLength: 1, maxLength: 12 }), async (ops) => {
      // Every decode is held until a "release" (or the end) lets it go.
      const held: (() => void)[] = [];
      const decode = async (bytes: Uint8Array): Promise<Decoded> => {
        const name = new TextDecoder().decode(bytes);
        await new Promise<void>((r) => { held.push(r); });
        return { image: name === 'ascii' ? solid(128, 128) : solid(16, 16), unreadable: null };
      };
      const store = new GlyphStore({ decode, pause: () => Promise.resolve() });
      store.subscribe(checkPackInvariants);
      const sources = { A: pack('A', ['a1', 'a2']), B: pack('B', ['b1']) };
      let pending = 0;
      const track = (load: Promise<unknown>): void => {
        pending++;
        void load.finally(() => { pending--; });
      };
      // The memory source and the store chain promises only: a few hundred microtask turns let every
      // unblocked load run to its next held decode (much cheaper than a timer per step).
      const flush = async (): Promise<void> => { for (let i = 0; i < 300; i++) await Promise.resolve(); };
      let drops = 0;
      // The Grades tab's "Envoyer dans l'onglet Icônes": one sendFiles of a badge's pieces, as glyphs/<id>/texture.png.
      const RANK_PIECES = ['left', '0', 'right'];
      let sends = 0;
      const checkSends = (s: GlyphState): void => {
        const all = [...s.workspace.icons, ...s.workspace.refused];
        for (let n = 0; n < sends; n++) {
          const landed = all.filter((e) => e.id.startsWith(`r${String(n)}_`));
          expect([0, RANK_PIECES.length], `send ${String(n)}`).toContain(landed.length);
        }
      };
      store.subscribe(checkSends);
      // The folder the pack session holds open: what the icon screen passes to loadPack when it mounts.
      let opened: 'A' | 'B' | null = null;
      for (const o of ops) {
        if (o.kind === 'pack') { opened = o.name; track(store.loadPack(sources[o.name], o.again)); }
        else if (o.kind === 'files') track(store.loadFiles([file(`d${String(drops)}.png`, 'd' + String(drops++))]));
        else if (o.kind === 'ranks') {
          const n = String(sends++);
          track(store.sendFiles(RANK_PIECES.map((p) => {
            const path = `glyphs/r${n}_${p}/texture.png`;
            return { name: 'texture.png', path, read: () => Promise.resolve(enc(path)) };
          }), 'Grades'));
        }
        else if (o.kind === 'font') track(store.loadFiles([file('ascii.png', 'ascii')], 'font'));
        else if (o.kind === 'close') { opened = null; store.closePack(); }
        else if (o.kind === 'clear') store.clear();
        else if (o.kind === 'remount') {
          // The screen comes back from another one: never removes what the user added, never rewrites the read.
          if (opened !== null) {
            const before = store.getState();
            track(store.loadPack(sources[opened]));
            const after = store.getState();
            const added = (s: GlyphState) => s.workspace.icons.filter((e) => !PACK_NAMES.has(e.origin)).map((e) => e.key);
            expect(added(after)).toEqual(added(before));
            expect(after.packRead).toEqual(before.packRead);
            expect(after.workspace).toBe(before.workspace);
          }
        }
        else if (held.length) held.splice(o.at % held.length, 1)[0]?.();
        await flush();
        checkPackInvariants(store.getState());
        checkSends(store.getState());
      }
      // Closed with reads possibly still held, then every held decode released until no load is pending.
      store.closePack();
      while (pending > 0) { held.shift()?.(); await flush(); }
      const s = store.getState();
      expect(s.workspace.icons.filter((e) => PACK_NAMES.has(e.origin))).toEqual([]);
      expect(s.packRead).toBeNull();
      expect(s.loading).toBeNull();
    }), { numRuns: 300 });
  });
});

/** A pack whose first listing throws (the folder could not be read), every later one works. */
function failingOnce(name: string, icons: readonly string[]): PackSource {
  const inner = pack(name, icons);
  let failed = false;
  return {
    ...inner,
    list: (path) => {
      if (failed) return inner.list(path);
      failed = true;
      return Promise.reject(new Error('unreadable'));
    },
  };
}

// The icon screen calls loadPack(open source) every time it mounts (coming back from another screen) and
// when the pack session hands it a new state object for the same folder. Only the first call for a source
// reads it; every later read of that source is the "Relire le dossier" button (`again`).
describe('GlyphStore: the screen mounting again with the same open folder', () => {
  it('after a read cancelled by a drop: the drop stays and the read stays cancelled', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['b1', slow.promise]])), pause: () => Promise.resolve() });
    const source = pack('B', ['b1']);
    const read = store.loadPack(source);
    expect(await store.loadFiles([file('depot.png', 'depot')])).toBe('done');
    slow.resolve();
    expect(await read).toBe('superseded');
    const before = store.getState();
    await store.loadPack(source);
    await settle();
    expect(ids(store.getState())).toEqual(['depot']);
    expect(store.getState().packRead).toEqual({ name: 'B', status: 'cancelled' });
    expect(store.getState().workspace).toBe(before.workspace);
  });

  it('after "Tout retirer" and a drop: the drop stays and no read starts', async () => {
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    const source = pack('B', ['b1']);
    expect(await store.loadPack(source)).toBe('done');
    store.clear();
    expect(await store.loadFiles([file('depot.png', 'depot')])).toBe('done');
    await store.loadPack(source);
    await settle();
    expect(ids(store.getState())).toEqual(['depot']);
    expect(store.getState().packRead).toBeNull();
    expect(store.getState().loading).toBeNull();
  });

  it('after a failed read and a drop: the drop stays, the read stays failed, the button still reads it', async () => {
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    const source = failingOnce('B', ['b1']);
    expect(await store.loadPack(source)).toBe('failed');
    expect(await store.loadFiles([file('depot.png', 'depot')])).toBe('done');
    await store.loadPack(source);
    await settle();
    expect(ids(store.getState())).toEqual(['depot']);
    expect(store.getState().packRead).toEqual({ name: 'B', status: 'failed' });
    expect(await store.loadPack(source, true)).toBe('done');
    expect(ids(store.getState())).toEqual(['b1']);
  });

  it('after a read that is done, with a drop and a rename on top: everything stays', async () => {
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    const source = pack('B', ['b1', 'b2']);
    expect(await store.loadPack(source)).toBe('done');
    expect(await store.loadFiles([file('depot.png', 'depot')])).toBe('done');
    const key = store.getState().workspace.icons.find((e) => e.id === 'b1')?.key ?? -1;
    expect(store.rename(key, 'renamed')).toBeNull();
    const before = store.getState();
    await store.loadPack(source);
    await settle();
    expect(store.getState().workspace).toBe(before.workspace);
    expect(ids(store.getState())).toEqual(['renamed', 'b2', 'depot']);
    expect(store.getState().packRead).toEqual({ name: 'B', status: 'done' });
  });

  it('while the read runs: it is not restarted and lands once', async () => {
    const slow = deferred();
    const store = new GlyphStore({ decode: decoder(new Map([['b1', slow.promise]])), pause: () => Promise.resolve() });
    const source = pack('B', ['b1']);
    const read = store.loadPack(source);
    const before = store.getState();
    await store.loadPack(source);
    expect(store.getState()).toBe(before);
    slow.resolve();
    expect(await read).toBe('done');
    expect(ids(store.getState())).toEqual(['b1']);
  });

  it('a folder never read in this store is read; the same folder after a close is read again', async () => {
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    const a = pack('A', ['a1']);
    expect(await store.loadPack(a)).toBe('done');
    expect(await store.loadPack(pack('B', ['b1']))).toBe('done');
    expect(ids(store.getState())).toEqual(['b1']);
    store.closePack();
    expect(await store.loadPack(a)).toBe('done');
    expect(ids(store.getState())).toEqual(['a1']);
  });
});
