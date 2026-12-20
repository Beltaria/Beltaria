// The item store's synchronization story (see store.ts): newest load wins, folder data only under its
// folder's name once read, one automatic read per folder, edits kept across remounts, closing removes
// what came from the folder. Example tests, then a property test over random action orders.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createMemorySource } from '../../src/pack/memory-source';
import { PackSession } from '../../src/pack/session';
import type { PackSource } from '../../src/pack/source';
import { WING_MODEL } from '../../src/rules/testing/item-fixtures';
import { idProblem } from './boundary';
import { firstEntry, type OfferedFile } from './files';
import type { Decode } from './selection';
import { ItemStore, type ItemState } from './store';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

const decode = (): Promise<{ width: number; height: number; data: Uint8ClampedArray }> =>
  Promise.resolve({ width: 16, height: 32, data: new Uint8ClampedArray(16 * 32 * 4).fill(200) });

const packJson = (label: string): string => JSON.stringify({ description: label, folders: { wings: 'beltaria/cosmetiques' }, wings: { test_wings: { head: { translation: [0, -23, 0] } } } }, null, 2);

/**
 * A folder whose pack.json read waits on `gate` (when given): its description names the folder. Its
 * textures carry tags for the gated decoder (test_wings 1, other_wings 2, armor set "iron" 11 and 12).
 */
function folder(name: string, gate?: Promise<void>): PackSource {
  return createMemorySource(name, [
    { path: 'pack-src/pack.json', read: async () => { await gate; return enc(packJson(name)); } },
    { path: 'pack-src/wings/test_wings/model.json', read: () => Promise.resolve(enc(JSON.stringify(WING_MODEL))) },
    { path: 'pack-src/wings/test_wings/texture.png', read: () => Promise.resolve(enc('16,16,1')) },
    { path: 'pack-src/wings/other_wings/texture.png', read: () => Promise.resolve(enc('16,16,2')) },
    { path: 'pack-src/armor/iron/layer_1.png', read: () => Promise.resolve(enc('64,32,11')) },
    { path: 'pack-src/armor/iron/layer_2.png', read: () => Promise.resolve(enc('64,32,12')) },
  ]);
}

const picked = (label: string): OfferedFile[] => [{ name: 'pack.json', path: 'pack-src/pack.json', read: () => Promise.resolve(enc(packJson(label))) }];

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((res) => { resolve = res; });
  return { promise, resolve };
}

const labelOf = (s: ItemState): string | null => (s.indexed?.pack ? String(s.indexed.pack.description) : null);

/** Image bytes the gated decoder understands: its size and a tag written into its first pixel. */
const tagged = (w: number, h: number, tag: number): Uint8Array => enc(`${String(w)},${String(h)},${String(tag)}`);

/**
 * A decoder whose calls can be held (Deferred pattern): each tag has a FIFO of gates, a decode of that tag
 * waits on the next one. Tags 90 and above fail once released. Other bytes decode at once as `decode`.
 */
function gatedDecode(): { decode: Decode; hold: (tag: number) => () => void; pass: (tag: number) => void } {
  const queues = new Map<number, (Promise<void> | undefined)[]>();
  const queue = (tag: number): (Promise<void> | undefined)[] => {
    let q = queues.get(tag);
    if (!q) { q = []; queues.set(tag, q); }
    return q;
  };
  const gated: Decode = async (bytes) => {
    const m = /^(\d+),(\d+),(\d+)$/.exec(new TextDecoder().decode(bytes));
    if (!m) return decode();
    const [w, h, tag] = [Number(m[1]), Number(m[2]), Number(m[3])];
    await queue(tag).shift();
    if (tag >= 90) throw new Error('image illisible');
    const data = new Uint8ClampedArray(w * h * 4).fill(200);
    data[0] = tag;
    return { width: w, height: h, data };
  };
  return {
    decode: gated,
    hold: (tag) => { const d = deferred(); queue(tag).push(d.promise); return d.resolve; },
    pass: (tag) => { queue(tag).push(undefined); },
  };
}

const file = (path: string, bytes: Uint8Array): OfferedFile => ({ name: path.slice(path.lastIndexOf('/') + 1), path, read: () => Promise.resolve(bytes) });

const RICH_PACK = JSON.stringify({ description: 'R', folders: { wings: 'beltaria/cosmetiques' }, wings: { a_wings: { head: { translation: [0, -1, 0] } }, b_wings: { head: { translation: [0, -2, 0] } } } });

/** Two entries with a texture each (tags 1 and 2) and an armor set "iron" (layers tagged 11 and 12). */
const rich = (): OfferedFile[] => [
  file('pack-src/pack.json', enc(RICH_PACK)),
  file('pack-src/wings/a_wings/texture.png', tagged(16, 16, 1)),
  file('pack-src/wings/b_wings/texture.png', tagged(16, 16, 2)),
  file('pack-src/armor/iron/layer_1.png', tagged(64, 32, 11)),
  file('pack-src/armor/iron/layer_2.png', tagged(64, 32, 12)),
];

/** Picked armor layers tagged 41 and 42. */
const pickedLayers = (): OfferedFile[] => [file('x/layer_1.png', tagged(64, 32, 41)), file('x/layer_2.png', tagged(64, 32, 42))];

describe('ItemStore reads that are not loads: the newest call wins', () => {
  it('a slow select(A) that lands after a fast select(B) is dropped: B stays selected', async () => {
    const g = gatedDecode();
    const store = new ItemStore({ decode: g.decode });
    expect(await store.loadFiles(rich())).toBe('done');
    const releaseA = g.hold(1);
    const a = store.select('wings/a_wings');
    g.pass(2);
    expect(await store.select('wings/b_wings')).toBe('done');
    releaseA();
    expect(await a).toBe('superseded');
    const s = store.getState();
    expect(s.selection?.key).toBe('wings/b_wings');
    expect(s.selection?.textures['']?.image.data[0]).toBe(2);
    expect(s.entry).toEqual({ head: { translation: [0, -2, 0] } });
  });

  it('a slow setArmor that lands after a fast loadArmorFiles is dropped: the picked layers stay', async () => {
    const g = gatedDecode();
    const store = new ItemStore({ decode: g.decode });
    await store.loadFiles(rich());
    const release = g.hold(11);
    const older = store.setArmor('iron');
    expect(await store.loadArmorFiles(pickedLayers())).toBe('done');
    release();
    expect(await older).toBe('superseded');
    const s = store.getState();
    expect(s.armor?.name).toBe('couches chargées');
    expect(s.armor?.layer1.data[0]).toBe(41);
    expect(s.armor?.layer2.data[0]).toBe(42);
  });

  it('a slow loadArmorFiles that lands after a fast setArmor is dropped: the pack set stays', async () => {
    const g = gatedDecode();
    const store = new ItemStore({ decode: g.decode });
    await store.loadFiles(rich());
    const release = g.hold(41);
    const older = store.loadArmorFiles(pickedLayers());
    expect(await store.setArmor('iron')).toBe('done');
    release();
    expect(await older).toBe('superseded');
    const s = store.getState();
    expect(s.armor?.name).toBe('iron');
    expect(s.armor?.layer1.data[0]).toBe(11);
    expect(s.armor?.layer2.data[0]).toBe(12);
    expect(s.armorMsg).toBeNull();
  });

  it('two overlapping loadSkin: the older one lands last and is dropped', async () => {
    const g = gatedDecode();
    const store = new ItemStore({ decode: g.decode });
    const release = g.hold(21);
    const older = store.loadSkin(file('a.png', tagged(64, 64, 21)));
    expect(await store.loadSkin(file('b.png', tagged(64, 64, 22)))).toBe('done');
    release();
    expect(await older).toBe('superseded');
    expect(store.getState().skin?.data[0]).toBe(22);
    expect(store.getState().skinMsg).toBeNull();
  });

  it('an older loadSkin that fails after a newer one finished leaves no error and keeps the newer skin', async () => {
    const g = gatedDecode();
    const store = new ItemStore({ decode: g.decode });
    const release = g.hold(91);
    const older = store.loadSkin(file('bad.png', tagged(64, 64, 91)));
    expect(await store.loadSkin(file('b.png', tagged(64, 64, 22)))).toBe('done');
    release();
    expect(await older).toBe('superseded');
    expect(store.getState().skin?.data[0]).toBe(22);
    expect(store.getState().skinMsg).toBeNull();
  });

  it('a slow loadSkin dropped by "default mannequin" (null) never brings the skin back', async () => {
    const g = gatedDecode();
    const store = new ItemStore({ decode: g.decode });
    const release = g.hold(21);
    const older = store.loadSkin(file('a.png', tagged(64, 64, 21)));
    expect(await store.loadSkin(null)).toBe('done');
    release();
    expect(await older).toBe('superseded');
    expect(store.getState().skin).toBeNull();
  });

  it('two overlapping loadVoxel: the older one lands last and is dropped', async () => {
    const g = gatedDecode();
    const store = new ItemStore({ decode: g.decode });
    const release = g.hold(31);
    const older = store.loadVoxel([file('a.png', tagged(16, 16, 31))]);
    expect(await store.loadVoxel([file('b.png', tagged(32, 32, 32))])).toBe('done');
    release();
    expect(await older).toBe('superseded');
    expect(store.getState().voxel?.info).toBe('Item simple : 32x32');
    expect(store.getState().voxel?.baseSize).toBe(32);
    expect(store.getState().voxelMsg).toBeNull();
  });

  it('relabel during a running select: the select of the old label is dropped, the new label stays', async () => {
    const g = gatedDecode();
    const store = new ItemStore({ decode: g.decode });
    await store.loadFiles([file('texture.png', tagged(16, 16, 5)), file('pack.json', enc(RICH_PACK))]);
    expect(store.getState().selection?.key).toBe('*loose');
    const release = g.hold(5);
    const older = store.select('*loose');
    g.pass(5);
    expect(await store.relabel('wings', 'b_wings')).toBe('done');
    release();
    expect(await older).toBe('superseded');
    const s = store.getState();
    expect(s.selection?.key).toBe('*loose');
    expect(s.selection?.id).toBe('b_wings');
    expect(s.selection?.declared).toBe(true);
    expect(s.entry).toEqual({ head: { translation: [0, -2, 0] } });
  });

  it('relabel with a refused id says the refusal once, as boundary.ts words it', async () => {
    const store = new ItemStore({ decode });
    await store.loadFiles([file('texture.png', tagged(16, 16, 5)), file('pack.json', enc(RICH_PACK))]);
    expect(await store.relabel('wings', 'Mauvais ID')).toBe('failed');
    const text = store.getState().action?.text ?? '';
    expect(text).toBe(idProblem('Mauvais ID'));
    expect(text.match(/refusé/g)).toHaveLength(1);
  });
});

describe('ItemStore loads', () => {
  it('a newer folder read cancels an older one still running', async () => {
    const store = new ItemStore({ decode });
    const slow = deferred();
    const a = store.loadPack(folder('A', slow.promise));
    const b = store.loadPack(folder('B'));
    expect(await b).toBe('done');
    slow.resolve();
    expect(await a).toBe('superseded');
    expect(labelOf(store.getState())).toBe('B');
    expect(store.getState().packRead).toEqual({ name: 'B', status: 'done' });
  });

  it('shows no folder data before its read finished, only under its name after', async () => {
    const store = new ItemStore({ decode });
    const gate = deferred();
    const p = store.loadPack(folder('A', gate.promise));
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'reading' });
    expect(store.getState().indexed).toBeNull();
    expect(store.getState().files.size).toBe(0);
    gate.resolve();
    await p;
    expect(store.getState().packRead).toEqual({ name: 'A', status: 'done' });
    expect(labelOf(store.getState())).toBe('A');
    expect(store.getState().selection?.category).toBe('wings');
  });

  it('reads a folder automatically once: a second loadPack (remount) keeps the edits', async () => {
    const store = new ItemStore({ decode });
    const src = folder('A');
    await store.loadPack(src);
    expect(store.setComponent('head', 'translation', [0, -20, 0]).ok).toBe(true);
    const edited = store.getState().entry;
    expect(await store.loadPack(src)).toBe('done');
    expect(store.getState().entry).toBe(edited);
    await store.loadPack(src, true); // "Relire le dossier"
    expect(store.getState().entry).toEqual({ head: { translation: [0, -23, 0] } });
  });

  it('closing the folder during its read cancels it and leaves nothing of it', async () => {
    const store = new ItemStore({ decode });
    const gate = deferred();
    const src = folder('A', gate.promise);
    const p = store.loadPack(src);
    store.followPack(null);
    gate.resolve();
    expect(await p).toBe('superseded');
    expect(store.getState().indexed).toBeNull();
    expect(store.getState().origin).toBeNull();
  });

  it('closing the folder keeps picked files, which are not the folder\'s', async () => {
    const store = new ItemStore({ decode });
    const src = folder('A');
    await store.loadPack(src);
    await store.loadFiles(picked('P'));
    store.followPack(null);
    expect(labelOf(store.getState())).toBe('P');
    expect(store.getState().packRead).toBeNull();
  });

  it('a remount after a drop never reads the folder over the dropped files', async () => {
    const store = new ItemStore({ decode });
    const src = folder('A');
    await store.loadPack(src);
    await store.loadFiles(picked('P'));
    expect(await store.loadPack(src)).toBe('done');
    expect(labelOf(store.getState())).toBe('P');
  });

  it('a remount after a drop that cancelled the folder\'s read keeps the drop (same calls as the old counterexample)', async () => {
    // fast-check seed -1924413088, path 99:2:0:4:7:7:8:13: [open F2 slow, drop P0, open F2 slow], where the
    // second "open" reached the store as loadPack(same source) only, which is what a remount sends.
    // The drop cancels the first read at its listing step, before pack.json is read: the gate never holds it.
    const store = new ItemStore({ decode });
    const gate = deferred();
    const src = folder('F2s', gate.promise);
    store.followPack(src);
    const first = store.loadPack(src);
    expect(await store.loadFiles(picked('P0'))).toBe('done');
    expect(await store.loadPack(src)).toBe('done');
    gate.resolve();
    expect(await first).toBe('superseded');
    await settle();
    expect(labelOf(store.getState())).toBe('P0');
    expect(store.getState().packRead).toBeNull();
  });

  it('opening the same folder again after a drop shows the folder (wired as main.tsx and the screen do)', async () => {
    // The pack session writes 'indexing' before 'open' on every open, so followPack(null) always runs
    // between two opens, even of the same source object: the store forgets it and the screen's loadPack reads.
    const store = new ItemStore({ decode });
    const session = new PackSession({ status: 'restoring' }, { pause: () => Promise.resolve() });
    session.subscribe((state) => { store.followPack(state.status === 'open' ? state.source : null); });
    const seen: string[] = [];
    store.subscribe((s) => { if (s.packRead?.status === 'done') seen.push(String(labelOf(s))); });
    let gate: Promise<void> | undefined;
    // Like folder(), but the pack.json read waits on whatever gate is set when it starts.
    const src = createMemorySource('F2', [
      { path: 'pack-src/pack.json', read: async () => { await gate; return enc(packJson('F2')); } },
      { path: 'pack-src/wings/test_wings/model.json', read: () => Promise.resolve(enc(JSON.stringify(WING_MODEL))) },
      { path: 'pack-src/wings/test_wings/texture.png', read: () => Promise.resolve(enc('16,16,1')) },
    ]);
    expect(await session.open(session.begin(), src, 'folder')).toBe('open');
    const held = deferred();
    gate = held.promise;
    // The screen's effect. The drop just below cancels this read at its listing step, before pack.json
    // is read, so the gate never holds it: the test covers a read cancelled by a drop, not one in flight.
    const first = store.loadPack(src);
    expect(await store.loadFiles(picked('P0'))).toBe('done');
    expect(labelOf(store.getState())).toBe('P0');
    gate = undefined;
    expect(await session.open(session.begin(), src, 'folder')).toBe('open'); // the user opens the folder again
    expect(await store.loadPack(src)).toBe('done'); // the screen's effect on the new pack state
    held.resolve();
    expect(await first).toBe('superseded');
    await settle();
    expect(labelOf(store.getState())).toBe('F2');
    expect(store.getState().packRead).toEqual({ name: 'F2', status: 'done' });
    expect(seen).toEqual(['F2']);
  });

  it('switching folders drops the old folder data at once', async () => {
    const store = new ItemStore({ decode });
    const a = folder('A');
    await store.loadPack(a);
    const b = folder('B');
    store.followPack(b);
    expect(store.getState().indexed).toBeNull();
    await store.loadPack(b);
    expect(labelOf(store.getState())).toBe('B');
  });
});

type Action =
  | { readonly kind: 'open'; readonly folder: number; readonly slow: boolean }
  | { readonly kind: 'reread' }
  | { readonly kind: 'drop'; readonly label: number }
  | { readonly kind: 'edit'; readonly y: number }
  | { readonly kind: 'close' }
  | { readonly kind: 'remount' }
  | { readonly kind: 'release' }
  | { readonly kind: 'settle' }
  | { readonly kind: 'select'; readonly entry: number; readonly slow: boolean }
  | { readonly kind: 'armor'; readonly on: boolean; readonly slow: boolean }
  | { readonly kind: 'skin'; readonly which: number; readonly slow: boolean };

/** The gated decoder's tag of an entry's texture in `folder()`. */
const ENTRY_TAG: Readonly<Record<string, number>> = { 'wings/test_wings': 1, 'wings/other_wings': 2 };
const SKIN_TAGS = [null, 21, 22] as const;

const action: fc.Arbitrary<Action> = fc.oneof(
  fc.record({ kind: fc.constant('select' as const), entry: fc.integer({ min: 0, max: 3 }), slow: fc.boolean() }),
  fc.record({ kind: fc.constant('armor' as const), on: fc.boolean(), slow: fc.boolean() }),
  fc.record({ kind: fc.constant('skin' as const), which: fc.integer({ min: 0, max: 2 }), slow: fc.boolean() }),
  fc.record({ kind: fc.constant('open' as const), folder: fc.integer({ min: 0, max: 2 }), slow: fc.boolean() }),
  fc.constant({ kind: 'reread' as const }),
  fc.record({ kind: fc.constant('drop' as const), label: fc.integer({ min: 0, max: 2 }) }),
  fc.record({ kind: fc.constant('edit' as const), y: fc.integer({ min: -24, max: 24 }) }),
  fc.constant({ kind: 'close' as const }),
  fc.constant({ kind: 'remount' as const }),
  fc.constant({ kind: 'release' as const }),
  fc.constant({ kind: 'settle' as const }),
);

describe('ItemStore under random action orders', () => {
  it('ends with the newest load, entry, armor and skin shown, under the right name, and never shows a cancelled read', async () => {
    await fc.assert(fc.property(fc.array(action, { maxLength: 25 }), async (actions) => {
      const g = gatedDecode();
      const store = new ItemStore({ decode: g.decode });
      const gates: (() => void)[] = [];
      const sources = new Map<string, PackSource>();
      let open: PackSource | null = null; // what the pack session reports
      let expected: string | null = null; // label of the newest load, null after a close of the folder
      let expectedPack: string | null = null;
      let edit: { label: string; y: number } | null = null;
      // The newest select since the newest load (null: the load's first entry), the newest armor set
      // asked since the newest load (null: none), the newest skin asked (tag, null: default mannequin).
      let expectedSel: string | null = null;
      let expectedArmor: string | null = null;
      let expectedSkin: number | null = null;
      let selectsInFlight = 0;
      /** Runs a load, close or follow; when it began a new read (the state was replaced), entry and armor reads restart. */
      const loadStep = (run: () => unknown): void => {
        const before = store.getState();
        void run();
        if (store.getState() !== before) { expectedSel = null; expectedArmor = null; }
      };
      const slowOrNot = (tag: number, slow: boolean): void => {
        if (slow) gates.push(g.hold(tag));
        else g.pass(tag);
      };
      const check = (s: ItemState): void => {
        // Folder data is shown only under its folder's name, once its read finished.
        if (s.origin === 'pack' && s.indexed) expect(s.packRead).toEqual({ name: labelOf(s), status: 'done' });
        if (s.packRead?.status === 'reading') expect(s.indexed).toBeNull();
        // An entry or an armor set shown always belongs to the files shown.
        if (s.loading !== null) expect(s.selection).toBeNull();
        if (s.selection) expect(s.indexed?.entries.some((e) => e.key === s.selection?.key && e.id === s.selection.id)).toBe(true);
        if (s.armor) expect(s.indexed?.armorSets.some((x) => x.name === s.armor?.name)).toBe(true);
        if (s.skin) expect([21, 22]).toContain(s.skin.data[0]);
      };
      store.subscribe(check);
      for (const a of actions) {
        if (a.kind === 'select') {
          const s = store.getState();
          const entries = s.indexed?.entries ?? [];
          const e = entries[a.entry % Math.max(1, entries.length)];
          if (s.loading === null && e) {
            const tag = ENTRY_TAG[e.key];
            if (tag !== undefined) slowOrNot(tag, a.slow);
            expectedSel = e.key;
            edit = null;
            selectsInFlight++;
            void store.select(e.key).finally(() => { selectsInFlight--; });
          }
        } else if (a.kind === 'armor') {
          const s = store.getState();
          if (!a.on) {
            expectedArmor = null;
            void store.setArmor('');
          } else if (s.loading === null && s.indexed?.armorSets.some((x) => x.name === 'iron')) {
            slowOrNot(11, a.slow);
            expectedArmor = 'iron';
            void store.setArmor('iron');
          }
        } else if (a.kind === 'skin') {
          const tag = SKIN_TAGS[a.which] ?? null;
          if (tag !== null) slowOrNot(tag, a.slow);
          expectedSkin = tag;
          void store.loadSkin(tag === null ? null : file(`skin${String(tag)}.png`, tagged(64, 64, tag)));
        } else if (a.kind === 'open') {
          const name = `F${String(a.folder)}${a.slow ? 's' : ''}`;
          let src = sources.get(name);
          if (!src) {
            const d = a.slow ? deferred() : null;
            if (d) gates.push(d.resolve);
            src = folder(name, d?.promise);
            sources.set(name, src);
          }
          // As the pack session does on every open (src/pack/session.ts open()): it writes 'indexing'
          // (main.tsx: followPack(null)) before 'open' with the source, even when the same folder is
          // opened again; then the screen's effect calls loadPack. So an open always reads the folder.
          // A loadPack of the open source with no session passage is a remount, modelled by 'remount'.
          open = src;
          const follow = src;
          loadStep(() => { store.followPack(null); });
          loadStep(() => { store.followPack(follow); });
          edit = null;
          expected = name;
          expectedPack = name;
          const next = src;
          loadStep(() => store.loadPack(next));
        } else if (a.kind === 'reread') {
          if (open) { expected = open.name; expectedPack = open.name; edit = null; const src = open; loadStep(() => store.loadPack(src, true)); }
        } else if (a.kind === 'drop') {
          const label = `P${String(a.label)}`;
          expected = label; expectedPack = null; edit = null;
          loadStep(() => store.loadFiles(picked(label)));
        } else if (a.kind === 'edit') {
          const s = store.getState();
          if (expected !== null && selectsInFlight === 0 && s.selection && s.loading === null && labelOf(s) === expected && store.setComponent('head', 'translation', [0, a.y, 0]).ok) {
            edit = { label: expected, y: a.y };
          }
        } else if (a.kind === 'close') {
          if (open) {
            open = null;
            loadStep(() => { store.followPack(null); });
            if (expectedPack !== null) { expected = null; expectedPack = null; edit = null; }
          }
        } else if (a.kind === 'remount') {
          if (open) { const src = open; loadStep(() => store.loadPack(src)); }
        } else if (a.kind === 'release') {
          gates.shift()?.();
        } else {
          await settle();
        }
        check(store.getState());
      }
      for (const release of gates) release();
      await settle();
      await settle();
      const s = store.getState();
      check(s);
      expect(s.loading).toBeNull();
      expect(labelOf(s)).toBe(expected);
      if (expectedPack !== null) expect(s.packRead).toEqual({ name: expectedPack, status: 'done' });
      if (edit && edit.label === expected) expect(s.entry).toEqual({ head: { translation: [0, edit.y, 0] } });
      // The newest entry, armor and skin asked are the ones shown: no older read landed after them.
      if (s.indexed) expect(s.selection?.key).toBe(expectedSel ?? firstEntry(s.indexed.entries)?.key);
      expect(s.armor?.name ?? null).toBe(expectedArmor);
      expect(s.skin ? s.skin.data[0] : null).toBe(expectedSkin);
    }), { numRuns: 150 });
  }, 60_000);
});
