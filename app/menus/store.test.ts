// The Menus store's synchronization story (see store.ts): newest action wins, an older read never lands
// after a newer action, a folder change or close drops what came from the previous folder. Example
// tests with a gated reader that finishes out of order, then a property test over random action orders.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createMemorySource } from '../../src/pack/memory-source';
import type { PackSource } from '../../src/pack/source';
import type { OfferedFile } from '../glyphs/loader';
import { decodeFile, MAX_FILE_BYTES, MAX_FILE_NODES, parsed } from './files';
import { MenuStore } from './store';
import type { MenuState } from './store';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((res) => { resolve = res; });
  return { promise, resolve };
}

const configOf = (label: string): string => `# dossier ${label}\nwings:\n  a: {}\n  b: {}\nmenus:\n  wings:\n    rows: 3\n`;
const LANG = 'wings:\n  menu-title: "&8Mes ailes"\n';
const ITEMS = 'ruby_like:\n  material: PAPER\n';

/**
 * A folder whose config.yml and items.yml reads wait on `gate` (when given): the first and the last
 * file read, so a check missing after any await shows. The config text names the folder.
 */
function folder(label: string, gate?: Promise<void>, extra: { lang?: string; items?: string } = {}): PackSource {
  const items = extra.items ?? ITEMS;
  const files = [
    { path: 'src/main/resources/config.yml', read: async () => { await gate; return enc(configOf(label)); } },
    { path: 'src/main/resources/items.yml', read: async () => { await gate; return enc(items); } },
  ];
  if (extra.lang !== undefined) { const t = extra.lang; files.push({ path: 'src/main/resources/lang.yml', read: () => Promise.resolve(enc(t)) }); }
  return createMemorySource(label, files);
}

const offered = (name: string, text: string | Uint8Array): OfferedFile => ({ name, path: name, read: () => Promise.resolve(typeof text === 'string' ? enc(text) : text) });

const labelOf = (s: MenuState): string | null => /^# dossier (\w+)/.exec(s.docs.config?.text ?? '')?.[1] ?? null;

describe('loads', () => {
  it('reads the three files of the folder once, then not again unless asked', async () => {
    const store = new MenuStore();
    const src = folder('A', undefined, { lang: LANG, items: ITEMS });
    expect(await store.loadPack(src)).toBe('done');
    const s = store.getState();
    expect(labelOf(s)).toBe('A');
    expect(s.docs.lang?.text).toBe(LANG);
    expect(s.packRead).toEqual({ name: 'A', status: 'done' });
    expect(s.notes[0]).toEqual({ kind: 'ok', text: 'Lu dans le dossier : config.yml, lang.yml, items.yml.' });
    store.setRows(4);
    await store.loadPack(src);
    expect(store.getState().docs.config?.text).toContain('rows: 4');
    await store.loadPack(src, true);
    expect(store.getState().docs.config?.text).toContain('rows: 3');
  });

  it('names the absent files and refuses bad ones with the file name, without throwing', async () => {
    const store = new MenuStore();
    const src = createMemorySource('B', [
      { path: 'src/main/resources/config.yml', read: () => Promise.resolve(enc('menus: [\n')) },
      { path: 'src/main/resources/lang.yml', read: () => Promise.resolve(new Uint8Array([0xff, 0xfe, 0x00])) },
      { path: 'src/main/resources/items.yml', read: () => Promise.resolve(new Uint8Array(MAX_FILE_BYTES + 1)) },
    ]);
    expect(await store.loadPack(src)).toBe('done');
    const texts = store.getState().notes.map((n) => n.text);
    expect(texts[0]).toBe('config.yml illisible (ligne 2) : un crochet [ ou une accolade { n’est pas refermé. Il n’est pas lu.');
    expect(texts[1]).toBe('lang.yml : ce n’est pas du texte UTF-8, il n’est pas lu.');
    expect(texts[2]).toBe('items.yml : fichier trop gros (4,0 Mo, 4,0 Mo au plus), il n’est pas lu.');
    expect(store.getState().docs).toEqual({ config: null, lang: null, items: null });
    const empty = new MenuStore();
    await empty.loadPack(createMemorySource('C', []));
    expect(empty.getState().notes.map((n) => n.kind)).toEqual(['warn', 'warn', 'warn']);
  });

  it('a read that throws on the folder fails with a French message', async () => {
    const store = new MenuStore();
    const src: PackSource = { name: 'D', list: () => Promise.resolve([]), readFile: () => Promise.reject(new Error('x')), exists: () => Promise.reject(new Error('gone')), checkRoot: () => Promise.resolve() };
    expect(await store.loadPack(src)).toBe('failed');
    expect(store.getState().notice?.text).toBe('Dossier « D » : lecture impossible (gone).');
    expect(store.getState().packRead?.status).toBe('failed');
  });

  it('picked files replace only their own text and name what they ignore', async () => {
    const store = new MenuStore();
    await store.loadPack(folder('A', undefined, { lang: LANG }));
    expect(await store.loadFiles([offered('lang.yml', 'wings:\n  menu-title: x\n'), offered('notes.txt', 'x'), offered('Items.YML', ITEMS)])).toBe('done');
    const s = store.getState();
    expect(labelOf(s)).toBe('A');
    expect(s.docs.lang?.text).toBe('wings:\n  menu-title: x\n');
    expect(s.docs.items?.text).toBe(ITEMS);
    expect(s.packRead?.status).toBe('replaced');
    expect(s.notes.map((n) => n.text)).toEqual(['Chargé : lang.yml, items.yml.', 'Ignoré : notes.txt. Seuls config.yml, lang.yml et items.yml sont lus ici.']);
    expect(await store.loadFiles([offered('config.yml', 'a: [\n')])).toBe('failed');
    expect(labelOf(store.getState())).toBe('A');
  });

  it('refuses chained YAML aliases (lists or maps) quickly, naming the file', () => {
    const chain = (open: string, item: (prev: string) => string, close: string, depth: number): string => {
      let text = `n0: &n0 ${open}${Array.from({ length: 10 }, (_, i) => item(`v${String(i)}`)).join(', ')}${close}\n`;
      for (let i = 1; i <= depth; i++) text += `n${String(i)}: &n${String(i)} ${open}${Array.from({ length: 10 }, (_, j) => item(`*n${String(i - 1)}`).replace('KEY', `k${String(j)}`)).join(', ')}${close}\n`;
      return text;
    };
    const lists = chain('[', (p) => p, ']', 9) + 'menus: *n9\n';
    const maps = chain('{', (p) => `KEY: ${p}`, '}', 9) + 'wings:\n  menu-title: *n9\n';
    const started = Date.now();
    for (const [name, text] of [['config.yml', lists], ['lang.yml', maps]] as const) {
      const d = decodeFile(name, enc(text));
      expect(d).toEqual({ ok: false, problem: `${name} : plus de ${String(MAX_FILE_NODES)} valeurs une fois les alias YAML déroulés (alias en chaîne ?), il n’est pas lu.` });
      expect(parsed(text)).toBeNull();
    }
    expect(Date.now() - started).toBeLessThan(2000);
    // A plain alias stays readable.
    expect(decodeFile('config.yml', enc('base: &b { rows: 3 }\nmenus:\n  wings: *b\n')).ok).toBe(true);
  });

  it('says in French why a file does not read, with one final stop', () => {
    expect(decodeFile('lang.yml', enc('- a\n- b\n'))).toEqual({ ok: false, problem: 'lang.yml illisible (ligne 1) : le fichier n’est pas un bloc de lignes « clé: valeur ». Il n’est pas lu.' });
    expect(decodeFile('items.yml', enc('a:\n  b: 1\n c: 2\n'))).toEqual({ ok: false, problem: 'items.yml illisible (ligne 3) : une clé est mal indentée. Il n’est pas lu.' });
    expect(decodeFile('config.yml', enc('plain text'))).toEqual({ ok: false, problem: 'config.yml illisible (ligne 1) : le fichier n’est pas un bloc de lignes « clé: valeur ». Il n’est pas lu.' });
  });

  it('a newly picked config.yml starts the button selection over', async () => {
    const store = new MenuStore();
    await store.loadFiles([offered('config.yml', 'menus:\n  wings:\n    rows: 4\n')]);
    store.setRows(3);
    store.addButton();
    store.addButton();
    store.addButton();
    expect(store.getState().button).toBe(2);
    await store.loadFiles([offered('config.yml', 'menus:\n  wings:\n    rows: 3\n    buttons:\n      - { slot: 20, icon: { material: PAPER }, actions: [{ type: close }] }\n')]);
    expect(store.getState().button).toBe(0);
    store.setButtonSlot(21);
    expect(store.getState().notice).toBeNull();
    expect(store.getState().docs.config?.text).toContain('slot: 21');
    // A pick without config.yml keeps the selection.
    store.addButton();
    await store.loadFiles([offered('lang.yml', LANG)]);
    expect(store.getState().button).toBe(1);
  });

  it('several files of one name in a drop: the one at the project place is read, and a note says so', async () => {
    const store = new MenuStore();
    await store.loadFiles([
      // As a real drop gives them: the base name in `name`, the folder path in `path`.
      { name: 'config.yml', path: 'proj/build/resources/main/config.yml', read: () => Promise.resolve(enc(configOf('Build'))) },
      { name: 'config.yml', path: 'proj/src/main/resources/config.yml', read: () => Promise.resolve(enc(configOf('Src'))) },
      { name: 'config.yml', path: 'other/config.yml', read: () => Promise.resolve(enc(configOf('Other'))) },
    ]);
    expect(labelOf(store.getState())).toBe('Src');
    expect(store.getState().notes.map((n) => n.text)).toContain('Plusieurs config.yml dans le dépôt : seul « proj/src/main/resources/config.yml » est lu.');
  });
});

describe('edits', () => {
  it('edits config.yml and lang.yml, refuses what the rules refuse, resets to the loaded text', async () => {
    const store = new MenuStore();
    await store.loadPack(folder('A', undefined, { lang: LANG }));
    store.addButton();
    // The next arrow holds the last slot by default: the first button cannot be the Retour there.
    expect(store.getState().docs.config?.text).toContain('      - { slot: 25, icon: { material: PAPER, name: "&fBouton" }, actions: [{ type: close }] }');
    store.removeButton();
    store.setSlot('next-slot', 24);
    store.addButton();
    const s1 = store.getState();
    expect(s1.docs.config?.text).toContain('      - { slot: 26, icon: { material: ARROW, name: "&eRetour" }, actions: [{ type: player, command: menu }] }');
    store.setRows('auto');
    // One sentence, one final stop (the rule's reason already carries it).
    expect(store.getState().notice?.text).toMatch(/^Modification refusée : .*[^.]\.$/);
    expect(store.getState().docs.config?.text).toBe(s1.docs.config?.text);
    store.setTitle('&8Ailes rares');
    expect(store.getState().docs.lang?.text).toBe('wings:\n  menu-title: "&8Ailes rares"\n');
    store.setTitle('a'.repeat(33));
    expect(store.getState().notice?.text).toBe('Titre refusé : 33 caractères, 32 au plus, codes couleur compris.');
    store.reset();
    expect(store.getState().docs.config?.text).toBe(configOf('A'));
    expect(store.getState().docs.lang?.text).toBe(LANG);
  });

  it('a folder that reports the files absent: edits start new files that reset removes', async () => {
    const store = new MenuStore();
    await store.loadPack(createMemorySource('E', []));
    store.selectMenu('aura');
    store.setRows(4);
    expect(store.getState().docs.config?.text).toBe('menus:\n  aura:\n    rows: 4\n');
    store.setTitle('&8Aura');
    expect(store.getState().docs.lang?.text).toBe('aura:\n  menu-title: "&8Aura"\n');
    store.reset();
    expect(store.getState().docs.config).toBeNull();
    expect(store.getState().docs.lang).toBeNull();
  });

  it('nothing picked: edits are refused and there is nothing to download', () => {
    const store = new MenuStore();
    store.setRows(4);
    expect(store.getState().notice).toEqual({ kind: 'error', text: 'config.yml n’est pas lu : choisis-le ou ouvre le dossier.' });
    expect(store.getState().docs.config).toBeNull();
    store.addButton();
    expect(store.getState().docs.config).toBeNull();
    store.setTitle('&8Ailes');
    expect(store.getState().notice).toEqual({ kind: 'error', text: 'lang.yml n’est pas lu : choisis-le ou ouvre le dossier.' });
    expect(store.getState().docs.lang).toBeNull();
  });

  it('only lang.yml picked: a menu edit is refused, config.yml never appears', async () => {
    const store = new MenuStore();
    await store.loadFiles([offered('lang.yml', LANG)]);
    store.setRows(4);
    expect(store.getState().notice?.text).toBe('config.yml n’est pas lu : choisis-le ou ouvre le dossier.');
    expect(store.getState().docs.config).toBeNull();
    store.setTitle('&8Ailes rares');
    expect(store.getState().docs.lang?.text).toBe('wings:\n  menu-title: "&8Ailes rares"\n');
  });

  it('a file refused at load (invalid, not UTF-8) is not replaced by an edit', async () => {
    const store = new MenuStore();
    const src = createMemorySource('F', [
      { path: 'src/main/resources/config.yml', read: () => Promise.resolve(enc('menus: [\n')) },
      { path: 'src/main/resources/lang.yml', read: () => Promise.resolve(new Uint8Array([0xff, 0xfe, 0x00])) },
    ]);
    await store.loadPack(src);
    expect(store.getState().docs).toEqual({ config: null, lang: null, items: null });
    store.setRows(4);
    expect(store.getState().notice?.text).toBe('config.yml n’est pas lu : choisis-le ou ouvre le dossier.');
    expect(store.getState().docs.config).toBeNull();
    store.setTitle('&8Ailes');
    expect(store.getState().notice?.text).toBe('lang.yml n’est pas lu : choisis-le ou ouvre le dossier.');
    expect(store.getState().docs.lang).toBeNull();
  });

  it('a file whose read fails is not replaced by an edit either', async () => {
    const store = new MenuStore();
    const src = createMemorySource('G', [{ path: 'src/main/resources/config.yml', read: () => Promise.reject(new Error('disque')) }]);
    await store.loadPack(src);
    store.setRows(4);
    expect(store.getState().docs.config).toBeNull();
    expect(store.getState().notice?.kind).toBe('error');
  });

  it('a menus value that is not a block is refused, not overwritten', async () => {
    const store = new MenuStore();
    await store.loadFiles([offered('config.yml', 'menus:\n  wings: 3\n')]);
    store.setRows(4);
    expect(store.getState().notice?.text).toBe('Modification refusée : menus.wings n’est pas un bloc dans config.yml : corrige-le à la main avant de le régler.');
    expect(store.getState().docs.config?.text).toBe('menus:\n  wings: 3\n');
  });

  it('button selection follows adds and removes', async () => {
    const store = new MenuStore();
    await store.loadFiles([offered('config.yml', 'menus:\n  wings:\n    rows: 4\n')]);
    store.setRows(3);
    store.addButton();
    store.addButton();
    expect(store.getState().button).toBe(1);
    store.removeButton();
    expect(store.getState().button).toBe(0);
  });
});

describe('synchronization', () => {
  it('an older folder read that finishes last never lands', async () => {
    const gateA = deferred();
    const store = new MenuStore();
    const a = store.loadPack(folder('A', gateA.promise));
    const b = store.loadPack(folder('B'));
    expect(await b).toBe('done');
    gateA.resolve();
    expect(await a).toBe('superseded');
    expect(labelOf(store.getState())).toBe('B');
    expect(store.getState().packRead).toEqual({ name: 'B', status: 'done' });
  });

  it('a read superseded while its last file is read does not land either', async () => {
    const gate = deferred();
    const store = new MenuStore();
    const slowItems = createMemorySource('A', [
      { path: 'src/main/resources/config.yml', read: () => Promise.resolve(enc(configOf('A'))) },
      { path: 'src/main/resources/items.yml', read: async () => { await gate.promise; return enc(ITEMS); } },
    ]);
    const a = store.loadPack(slowItems);
    await settle();
    expect(store.getState().packRead?.status).toBe('reading');
    await store.loadPack(folder('B'));
    gate.resolve();
    expect(await a).toBe('superseded');
    expect(labelOf(store.getState())).toBe('B');
  });

  it('closing the folder mid-read cancels it and drops everything', async () => {
    const gate = deferred();
    const store = new MenuStore();
    const src = folder('A', gate.promise);
    const a = store.loadPack(src);
    store.followPack(null);
    gate.resolve();
    expect(await a).toBe('superseded');
    expect(store.getState().docs.config).toBeNull();
    expect(store.getState().packRead).toBeNull();
  });

  it('an edit refused during a read (config.yml not read yet) cancels nothing', async () => {
    const gate = deferred();
    const store = new MenuStore();
    const a = store.loadPack(folder('A', gate.promise));
    store.setRows(5);
    expect(store.getState().notice?.text).toBe('config.yml n’est pas lu : choisis-le ou ouvre le dossier.');
    expect(store.getState().packRead?.status).toBe('reading');
    gate.resolve();
    expect(await a).toBe('done');
    expect(labelOf(store.getState())).toBe('A');
  });

  it('a pick that finishes after a newer folder read does not land', async () => {
    const gate = deferred();
    const store = new MenuStore();
    const slow: OfferedFile = { name: 'config.yml', path: 'config.yml', read: async () => { await gate.promise; return enc(configOf('P')); } };
    const p = store.loadFiles([slow]);
    await store.loadPack(folder('B'));
    gate.resolve();
    expect(await p).toBe('superseded');
    expect(labelOf(store.getState())).toBe('B');
  });

  it('a drop takes its turn at the drop: an edit made during its folder walk wins', async () => {
    let finishWalk: (files: readonly OfferedFile[]) => void = () => undefined;
    const walk = new Promise<readonly OfferedFile[]>((res) => { finishWalk = res; });
    const store = new MenuStore();
    await store.loadFiles([offered('config.yml', 'menus:\n  wings:\n    rows: 3\n')]);
    const drop = store.loadFiles(walk);
    store.setRows(5);
    finishWalk([offered('config.yml', configOf('Drop'))]);
    expect(await drop).toBe('superseded');
    expect(store.getState().docs.config?.text).toBe('menus:\n  wings:\n    rows: 5\n');
  });

  it('a drop whose walk fails or brings nothing says so in French', async () => {
    const store = new MenuStore();
    expect(await store.loadFiles(Promise.reject(new Error('dossier parti')))).toBe('failed');
    expect(store.getState().notice?.text).toBe('Dépôt illisible : dossier parti.');
    expect(await store.loadFiles(Promise.resolve([]))).toBe('failed');
    expect(store.getState().notice?.text).toBe('Aucun fichier reçu : rien n’est chargé.');
    expect(store.getState().loading).toBeNull();
  });

  type Action =
    | { readonly kind: 'open'; readonly folder: 0 | 1; readonly again: boolean }
    | { readonly kind: 'close' }
    | { readonly kind: 'edit'; readonly rows: number }
    | { readonly kind: 'pick' }
    | { readonly kind: 'release'; readonly which: number };

  const action: fc.Arbitrary<Action> = fc.oneof(
    fc.record({ kind: fc.constant('open' as const), folder: fc.constantFrom(0 as const, 1 as const), again: fc.boolean() }),
    fc.constant({ kind: 'close' as const }),
    fc.record({ kind: fc.constant('edit' as const), rows: fc.integer({ min: 2, max: 6 }) }),
    fc.constant({ kind: 'pick' as const }),
    fc.record({ kind: fc.constant('release' as const), which: fc.nat({ max: 20 }) }),
  );

  it('random action orders: the folder text on screen is always the newest open folder\'s (property)', async () => {
    await fc.assert(fc.property(fc.array(action, { maxLength: 25 }), async (actions) => {
      const store = new MenuStore();
      const gates: { resolve: () => void }[] = [];
      const pending: Promise<unknown>[] = [];
      const labels = ['A', 'B'] as const;
      // Each open gets its own source object, as the pack session hands a new one per opening.
      // Two gates per folder, on its first and its last file, released in any order.
      const sources = labels.map((l) => {
        const first = deferred();
        const last = deferred();
        gates.push(first, last);
        return createMemorySource(l, [
          { path: 'src/main/resources/config.yml', read: async () => { await first.promise; return enc(configOf(l)); } },
          { path: 'src/main/resources/items.yml', read: async () => { await last.promise; return enc(ITEMS); } },
        ]);
      });
      // Model: the source the store follows, and whether a later edit or pick replaced its text.
      let open: number | null = null;
      for (const a of actions) {
        if (a.kind === 'open') {
          const src = sources[a.folder];
          if (!src) continue;
          store.followPack(src);
          pending.push(store.loadPack(src, a.again));
          open = a.folder;
        } else if (a.kind === 'close') {
          store.followPack(null);
          open = null;
        } else if (a.kind === 'edit') {
          store.setRows(a.rows);
        } else if (a.kind === 'pick') {
          pending.push(store.loadFiles([offered('config.yml', 'menus: {}\n')]));
        } else {
          gates[a.which % gates.length]?.resolve();
          await settle();
        }
        const s = store.getState();
        const shown = labelOf(s);
        // Never a folder text other than the followed folder's, never one of a closed folder.
        if (shown !== null) expect(open !== null ? labels[open] : null).toBe(shown);
        if (s.packRead?.status === 'done') expect(s.packRead.name).toBe(open !== null ? labels[open] : '');
      }
      for (const g of gates) g.resolve();
      await Promise.all(pending);
      await settle();
      const s = store.getState();
      expect(s.loading).toBeNull();
      expect(s.packRead?.status).not.toBe('reading');
      const shown = labelOf(s);
      if (shown !== null) expect(open !== null ? labels[open] : null).toBe(shown);
    }), { numRuns: 150 });
  }, 60_000);
});
