// The ore store: newest action wins, the folder read once per open, edits kept across remounts, close
// removes everything, the boundary refusals, and a property over random action orders.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createMemorySource } from '../../src/pack/memory-source';
import type { PackSource } from '../../src/pack/source';
import { appendOre, rawIds } from '../../src/rules/ores/edit';
import { NEW_FILE_TEXT, NEW_ORE_ID, newOre, uniqueId } from '../../src/rules/ores/form';
import { validate } from '../../src/rules/ores/validate';
import type { OfferedFile } from '../glyphs/loader';
import type { Decoded } from '../glyphs/workspace';
import { EXAMPLE_TEXT } from './example';
import { FOLDER_ORES_YML } from './loader';
import { OreStore } from './store';
import type { OreState } from './store';

const enc = (s: string) => new TextEncoder().encode(s);
const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

const decode = (bytes: Uint8Array): Promise<Decoded> => {
  const n = bytes.length % 2 === 0 ? 16 : 0;
  return Promise.resolve(n ? { image: { width: 16, height: 32, data: new Uint8ClampedArray(16 * 32 * 4) }, unreadable: null } : { image: null, unreadable: { kind: 'format', detail: 'format inconnu' } });
};

/** Reads that wait until released, in the order they started. */
class Gates {
  private queue: (() => void)[] = [];
  wait(): Promise<void> {
    return new Promise((r) => { this.queue.push(r); });
  }
  get size(): number {
    return this.queue.length;
  }
  releaseAll(): void {
    const q = this.queue;
    this.queue = [];
    for (const r of q) r();
  }
}

/** Releases the gates until `p` settles (an aborted read may stop before it reaches its gate). */
async function drain<T>(p: Promise<T>, gates: Gates): Promise<T> {
  const state = { done: false };
  void p.finally(() => { state.done = true; });
  while (!state.done) {
    gates.releaseAll();
    await settle();
  }
  return p;
}

const oreText = (marker: string): string => `${marker}_ore:\n  host: oak_wood\n  name: "&a${marker}"\n`;

function folder(name: string, gates: Gates | null = null, extra: Record<string, string> = {}): PackSource {
  const files: Record<string, string> = { [FOLDER_ORES_YML]: oreText(name), ...extra };
  return createMemorySource(name, Object.entries(files).map(([path, body]) => ({
    path,
    read: async () => {
      if (gates && path === FOLDER_ORES_YML) await gates.wait();
      return enc(body);
    },
  })));
}

const offered = (name: string, body: string, gates: Gates | null = null): OfferedFile => ({
  name,
  path: name,
  read: async () => {
    if (gates) await gates.wait();
    return enc(body);
  },
});

const newStore = () => new OreStore({ decode, pause: () => Promise.resolve() });

describe('OreStore: loads', () => {
  it('reads the open folder once; a remount keeps edits and reads nothing', async () => {
    const store = newStore();
    const a = folder('alpha');
    expect(await store.loadPack(a)).toBe('done');
    expect(store.getState().doc.text).toBe(oreText('alpha'));
    expect(store.getState().packRead).toEqual({ name: 'alpha', status: 'done' });
    store.addOre();
    const edited = store.getState().doc.text;
    expect(edited).toContain('nouveau_minerai:');
    expect(await store.loadPack(a)).toBe('done');
    expect(store.getState().doc.text).toBe(edited);
    expect(store.getState().packRead?.status).toBe('done');
  });

  it('"Relire le dossier" reads the same folder again and replaces the edits', async () => {
    const store = newStore();
    const a = folder('alpha');
    await store.loadPack(a);
    store.addOre();
    expect(await store.loadPack(a, true)).toBe('done');
    expect(store.getState().doc.text).toBe(oreText('alpha'));
  });

  it('shows nothing of a folder while its read runs, then shows it under its name', async () => {
    const gates = new Gates();
    const store = newStore();
    store.example();
    const read = store.loadPack(folder('alpha', gates));
    expect(store.getState().doc.text).toBeNull();
    expect(store.getState().packRead).toEqual({ name: 'alpha', status: 'reading' });
    while (gates.size === 0) await settle();
    gates.releaseAll();
    expect(await read).toBe('done');
    expect(store.getState().doc.text).toBe(oreText('alpha'));
  });

  it('a newer folder wins even when the older read ends last', async () => {
    const gates = new Gates();
    const store = newStore();
    const a = store.loadPack(folder('alpha', gates));
    const b = store.loadPack(folder('beta'));
    expect(await b).toBe('done');
    expect(await drain(a, gates)).toBe('superseded');
    expect(store.getState().doc.text).toBe(oreText('beta'));
    expect(store.getState().packRead).toEqual({ name: 'beta', status: 'done' });
  });

  it('an edit during a folder read cancels it and says so', async () => {
    const gates = new Gates();
    const store = newStore();
    const read = store.loadPack(folder('alpha', gates));
    store.newFile();
    expect(store.getState().packRead).toEqual({ name: 'alpha', status: 'cancelled' });
    expect(store.getState().loading).toBeNull();
    expect(await drain(read, gates)).toBe('superseded');
    expect(store.getState().doc.text).toBe(NEW_FILE_TEXT);
  });

  it('closing the folder removes what came from it, even mid-read', async () => {
    const gates = new Gates();
    const store = newStore();
    const a = folder('alpha', gates);
    const read = store.loadPack(a);
    store.followPack(null);
    expect(await drain(read, gates)).toBe('superseded');
    expect(store.getState().doc.text).toBeNull();
    expect(store.getState().packRead).toBeNull();
    await store.loadPack(folder('beta'));
    store.addOre();
    store.closePack();
    expect(store.getState().doc.text).toBeNull();
    expect(store.getState().pack.loaded).toBe(false);
  });

  it('a folder opened again after a close is read again', async () => {
    const store = newStore();
    const a = folder('alpha');
    await store.loadPack(a);
    store.followPack(null);
    expect(await store.loadPack(a)).toBe('done');
    expect(store.getState().doc.text).toBe(oreText('alpha'));
  });

  it('files without ores.yml keep the text and replace the pack data (old page)', async () => {
    const store = newStore();
    store.example();
    await store.loadFiles([offered('pack-src/ores/smooth_stone/texture.png', 'xx')]);
    const s = store.getState();
    expect(s.doc.text).toBe(EXAMPLE_TEXT);
    expect(s.pack.textures.get('smooth_stone')?.image.height).toBe(32);
    expect(s.notes[0]?.text).toBe('1 fichier(s) lus, sans ores.yml ; 1 texture(s) de minerai.');
  });

  it('an unreadable texture is a note, not a failed load', async () => {
    const store = newStore();
    expect(await store.loadFiles([offered('ores/oak_wood/texture.png', 'odd')])).toBe('done');
    expect(store.getState().notes.map((n) => n.text)).toContain('ores/oak_wood/texture.png : format inconnu');
  });

  it('a picked ores.yml sets the notes; a dropped one keeps them', async () => {
    const store = newStore();
    store.example();
    await store.loadYml(offered('mine.yml', oreText('m')), true);
    expect(store.getState().notes).toEqual([{ kind: 'ok', text: 'mine.yml chargé.' }]);
    expect(store.getState().doc.fileName).toBe('mine.yml');
    await store.loadYml(offered('other.yaml', oreText('o')), false);
    expect(store.getState().notes).toEqual([{ kind: 'ok', text: 'mine.yml chargé.' }]);
    expect(store.getState().doc.text).toBe(oreText('o'));
  });

  it('the pack.json error drops private references', async () => {
    const store = newStore();
    await store.loadFiles([offered('pack/pack.json', '{ nope')]);
    expect(store.getState().pack.packError).toMatch(/^pack\/pack\.json : JSON invalide \(.+\) ; BeltariaContent refuserait tout le pack\.$/);
  });
});

describe('OreStore: edits', () => {
  it('refuses a rename to a reserved id and keeps the text', () => {
    const store = newStore();
    store.example();
    const before = store.getState().doc.text;
    store.renameSelected('con');
    expect(store.getState().doc.text).toBe(before);
    expect(store.getState().actionMsg?.kind).toBe('error');
    expect(store.getState().actionMsg?.text).toMatch(/périphérique réservé/);
  });

  it('refuses a form edit whose text would not read back', () => {
    const store = newStore();
    store.setText('gem:\n  host: oak_wood\n  worlds: &w\n  - world\n');
    const before = store.getState().doc.text;
    store.mutate((raw) => ({ ...raw, 'vein-size': 4 }));
    expect(store.getState().doc.text).toBe(before);
    expect(store.getState().actionMsg?.text).toMatch(/^Modification refusée : le texte produit ne se relirait pas/);
  });

  it('refuses a rename to an id that exists', () => {
    const store = newStore();
    store.example();
    store.renameSelected('exemple_bloc');
    expect(store.getState().actionMsg).toEqual({ kind: 'error', text: '« exemple_bloc » existe déjà dans ores.yml.' });
  });

  it('a refused edit does not cancel a running read', async () => {
    const gates = new Gates();
    const store = newStore();
    const read = store.loadPack(folder('alpha', gates));
    store.mutate((raw) => raw);
    expect(store.getState().packRead?.status).toBe('reading');
    while (gates.size === 0) await settle();
    gates.releaseAll();
    expect(await read).toBe('done');
  });

  it('typing keeps CRLF line ends', () => {
    const store = newStore();
    store.setText('a:\r\n  host: oak_wood\r\n');
    store.setText('a:\n  host: birch_wood\n');
    expect(store.getState().doc.text).toBe('a:\r\n  host: birch_wood\r\n');
  });

  it('adds, renames and removes as the old page did', () => {
    const store = newStore();
    store.addOre();
    expect(store.getState().doc.sel).toBe('nouveau_minerai');
    expect(store.getState().doc.original).toBe('');
    expect(store.getState().actionMsg?.text).toBe("Minerai nouveau_minerai ajouté en fin de fichier sur l'hôte libre smooth_stone.");
    store.renameSelected('  ruby  ');
    expect(store.getState().doc.sel).toBe('ruby');
    store.removeSelected();
    expect(store.getState().actionMsg?.text).toBe('Minerai ruby retiré (ses lignes seulement).');
    expect(store.getState().doc.sel).toBeNull();
  });
});

// ---------- Property: random action orders against a reference model ----------

type Action =
  | { readonly t: 'open'; readonly i: number }
  | { readonly t: 'close' }
  | { readonly t: 'mount' }
  | { readonly t: 'unmount' }
  | { readonly t: 'reread' }
  | { readonly t: 'drop'; readonly i: number }
  | { readonly t: 'edit' }
  | { readonly t: 'settle' };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  fc.record({ t: fc.constant('open' as const), i: fc.integer({ min: 0, max: 2 }) }),
  fc.constant({ t: 'close' as const }),
  fc.constant({ t: 'mount' as const }),
  fc.constant({ t: 'unmount' as const }),
  fc.constant({ t: 'reread' as const }),
  fc.record({ t: fc.constant('drop' as const), i: fc.integer({ min: 0, max: 2 }) }),
  fc.constant({ t: 'edit' as const }),
  fc.constant({ t: 'settle' as const }),
);

const NAMES = ['alpha', 'beta', 'gamma'] as const;
const DROPS = ['d0', 'd1', 'd2'] as const;

function added(text: string | null): string {
  const t = text ?? '';
  return appendOre(t, uniqueId(rawIds(t), NEW_ORE_ID), newOre(validate(t).hostsUsed).raw);
}

/** The model: what the screen must show once every read has settled. */
interface Model {
  text: string | null;
  pending: { readonly text: string } | null;
  held: PackSource | null;
  open: PackSource | null;
  mounted: boolean;
}

function folderOf(text: string | null): string | null {
  return NAMES.find((n) => text?.includes(`${n}_ore:`)) ?? null;
}

describe('OreStore: random action orders', () => {
  it('matches the model and never shows a folder under another name or before its read ends', async () => {
    await fc.assert(fc.property(fc.array(actionArb, { maxLength: 25 }), async (actions) => {
      const gates = new Gates();
      const sources = NAMES.map((n) => folder(n, gates));
      const store = newStore();
      const m: Model = { text: null, pending: null, held: null, open: null, mounted: true };
      const seen: OreState[] = [];
      store.subscribe((s) => seen.push(s));

      const startFolder = (src: PackSource, again: boolean): void => {
        if (!again && src === m.held) return;
        m.held = src;
        m.text = null;
        m.pending = { text: oreText(src.name) };
        void store.loadPack(src, again);
      };
      const follow = (open: PackSource | null): void => {
        m.open = open;
        if (open !== m.held && m.held !== null) {
          m.held = null;
          m.text = null;
          m.pending = null;
        }
        store.followPack(open);
      };

      for (const a of actions) {
        switch (a.t) {
          case 'open': {
            const src = sources[a.i] ?? sources[0];
            if (!src) break;
            follow(src);
            if (m.mounted) startFolder(src, false);
            break;
          }
          case 'close':
            follow(null);
            break;
          case 'mount':
            m.mounted = true;
            if (m.open) startFolder(m.open, false);
            break;
          case 'unmount':
            m.mounted = false;
            break;
          case 'reread':
            if (m.mounted && m.open) startFolder(m.open, true);
            break;
          case 'drop': {
            const body = oreText(DROPS[a.i] ?? 'd0');
            m.pending = { text: body };
            void store.loadYml(offered('drop.yml', body, gates), false);
            break;
          }
          case 'edit':
            m.pending = null;
            m.text = added(m.text);
            store.addOre();
            break;
          case 'settle':
            for (let n = 0; n < 20 && (gates.size > 0 || store.getState().loading); n++) {
              gates.releaseAll();
              await settle();
            }
            if (m.pending) {
              m.text = m.pending.text;
              m.pending = null;
            }
            expect(store.getState().loading).toBeNull();
            expect(store.getState().doc.text).toBe(m.text);
            break;
        }
      }
      // Every state ever published: a folder's text only under that folder's name, once its read ended.
      for (const s of seen) {
        const f = folderOf(s.doc.text);
        if (f !== null) {
          expect(s.packRead?.name).toBe(f);
          expect(s.packRead?.status).not.toBe('reading');
        }
      }
      gates.releaseAll();
    }), { numRuns: 300 });
  });
});
