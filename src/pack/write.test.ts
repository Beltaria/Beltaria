import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PackError } from './source';
import { createPackWriter, explainResult, sameBytes, type FileResult, type PackWriter } from './write';
import { decode, fakeFolder, gate, text, type FakeFolder } from './write-testing';

const ORES = 'src/main/resources/ores.yml';
const PACK = 'pack-src/pack.json';

const setup = (initial: Record<string, string> = { [ORES]: 'ores: v1', [PACK]: '{}' }) => {
  const folder = fakeFolder(initial);
  return { folder, writer: createPackWriter(folder.source, folder.target) };
};

const content = (folder: FakeFolder, path: string): string | undefined => {
  const b = folder.files.get(path);
  return b && decode(b);
};

const writeOne = async (writer: PackWriter, path: string, s: string): Promise<FileResult> => {
  const report = await writer.write([{ path, bytes: text(s) }]);
  expect(report.results).toHaveLength(1);
  const [r] = report.results;
  if (!r) throw new Error('no result');
  return r;
};

const snapshotOf = (folder: FakeFolder): Map<string, string> => new Map([...folder.files].map(([k, v]) => [k, decode(v)]));

describe('PackWriter: happy path', () => {
  it('writes a loaded file, reads it back, and records the new bytes', async () => {
    const { folder, writer } = setup();
    expect(await writer.load(ORES)).toEqual({ kind: 'file', bytes: text('ores: v1') });
    expect(await writeOne(writer, ORES, 'ores: v2')).toEqual({ path: ORES, outcome: 'written' });
    expect(content(folder, ORES)).toBe('ores: v2');
    expect(writer.recorded(ORES)).toEqual({ kind: 'file', bytes: text('ores: v2') });
  });

  it('a second edit of the same file is not refused as changed since load', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    expect((await writeOne(writer, ORES, 'ores: v2')).outcome).toBe('written');
    expect((await writeOne(writer, ORES, 'ores: v3')).outcome).toBe('written');
    expect(content(folder, ORES)).toBe('ores: v3');
  });

  it('creates a new file (and its folders) that was absent when loaded', async () => {
    const { folder, writer } = setup();
    const glyph = 'pack-src/glyphs/star/texture.png';
    expect(await writer.load(glyph)).toEqual({ kind: 'absent' });
    expect((await writeOne(writer, glyph, 'png')).outcome).toBe('written');
    expect(content(folder, glyph)).toBe('png');
  });

  it('keeps its own copy of the bytes: the caller reusing its buffer changes nothing', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    const bytes = text('ores: v2');
    const pending = writer.write([{ path: ORES, bytes }]);
    bytes.fill(0);
    expect((await pending).results[0]?.outcome).toBe('written');
    expect(content(folder, ORES)).toBe('ores: v2');
  });

  it('writes nothing by itself: loading never writes nor asks for permission', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    await writer.load('new.yml');
    expect(folder.writes).toEqual([]);
    expect(folder.permissionRequests).toBe(0);
  });
});

describe('PackWriter: rule 2, read again and refuse a file changed since load', () => {
  it('refuses a file another program changed', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    folder.files.set(ORES, text('ores: edited elsewhere'));
    const r = await writeOne(writer, ORES, 'ores: v2');
    expect(r).toMatchObject({ outcome: 'refused', reason: 'changed' });
    expect(content(folder, ORES)).toBe('ores: edited elsewhere');
    expect(folder.writes).toEqual([]);
  });

  it('refuses a file that must not exist yet and now exists', async () => {
    const { folder, writer } = setup();
    await writer.load('new.yml');
    folder.files.set('new.yml', text('someone else'));
    expect(await writeOne(writer, 'new.yml', 'mine')).toMatchObject({ outcome: 'refused', reason: 'appeared' });
    expect(content(folder, 'new.yml')).toBe('someone else');
  });

  it('refuses a file that must not exist yet when a folder now has its name', async () => {
    const { folder, writer } = setup();
    await writer.load('new');
    folder.files.set('new/inside.yml', text('x'));
    expect(await writeOne(writer, 'new', 'mine')).toMatchObject({ outcome: 'refused', reason: 'appeared' });
  });

  it('refuses a loaded file that is now gone', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    folder.files.delete(ORES);
    expect(await writeOne(writer, ORES, 'ores: v2')).toMatchObject({ outcome: 'refused', reason: 'vanished' });
    expect(folder.files.has(ORES)).toBe(false);
  });

  it('refuses a file that was never loaded', async () => {
    const { folder, writer } = setup();
    expect(await writeOne(writer, ORES, 'x')).toMatchObject({ outcome: 'refused', reason: 'not-loaded' });
    expect(folder.writes).toEqual([]);
  });

  it('refuses when the re-read fails, without writing', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    folder.hooks.failRead = () => true;
    expect(await writeOne(writer, ORES, 'x')).toMatchObject({ outcome: 'refused', reason: 'unreadable' });
    expect(folder.writes).toEqual([]);
  });

  it('a file created right after load found none reads as absent, not as a folder; the write then refuses it', async () => {
    const { folder, writer } = setup();
    folder.hooks.onReadMiss = (p) => { folder.files.set(p, text('created elsewhere')); };
    expect(await writer.load('new.yml')).toEqual({ kind: 'absent' });
    folder.hooks.onReadMiss = undefined;
    expect(await writeOne(writer, 'new.yml', 'mine')).toMatchObject({ outcome: 'refused', reason: 'appeared' });
    expect(content(folder, 'new.yml')).toBe('created elsewhere');
  });

  it('load refuses a path where a folder stands', async () => {
    const { writer } = setup();
    await expect(writer.load('pack-src')).rejects.toMatchObject({ name: 'PackError', code: 'unreadable' });
    expect(writer.recorded('pack-src')).toBeUndefined();
  });
});

describe('PackWriter: rule 4, hostile paths are refused before any handle is asked for', () => {
  it.each(['../outside.yml', '/abs.yml', 'a\\b.yml', 'C:/x.yml', 'a//b.yml', 'a/\u0000.yml', ''])('refuses %j', async (path) => {
    const { folder, writer } = setup();
    await expect(writer.load(path)).rejects.toBeInstanceOf(PackError);
    expect(await writeOne(writer, path, 'x')).toMatchObject({ outcome: 'refused', reason: 'bad-path' });
    expect(folder.writes).toEqual([]);
    expect(folder.permissionRequests).toBe(0);
  });

  it('never writes outside the folder and never throws anything but the typed refusal (property)', async () => {
    const unit = fc.constantFrom('a', 'b', '.', '/', '\\', ':', 'C', '\u0000', '\t', ' ');
    await fc.assert(
      fc.property(fc.array(fc.string({ unit, maxLength: 10 }), { minLength: 1, maxLength: 5 }), async (paths) => {
        const { folder, writer } = setup({});
        for (const p of paths) {
          try {
            await writer.load(p);
          } catch (e) {
            expect(e).toBeInstanceOf(PackError);
            expect((e as PackError).code === 'bad-path' || (e as PackError).code === 'unreadable').toBe(true);
          }
        }
        const report = await writer.write(paths.map((p) => ({ path: p, bytes: text(p) })));
        expect(report.results.map((r) => r.path)).toEqual(paths);
        for (const w of folder.writes) {
          const segments = w.split('/');
          expect(segments.every((s) => s !== '' && s !== '.' && s !== '..')).toBe(true);
          // eslint-disable-next-line no-control-regex
          expect(w).not.toMatch(/\\|^[A-Za-z]:|[\u0000-\u001f]/);
        }
      }),
    );
  });
});

describe('PackWriter: read-only source and permission', () => {
  it('a read-only source refuses every write with a typed result and asks nothing', async () => {
    const folder = fakeFolder({ [ORES]: 'v1' });
    const writer = createPackWriter(folder.source, undefined);
    expect(writer.writable).toBe(false);
    await writer.load(ORES);
    const report = await writer.write([{ path: ORES, bytes: text('v2') }, { path: '../x', bytes: text('x') }]);
    expect(report.results).toMatchObject([
      { path: ORES, outcome: 'refused', reason: 'read-only' },
      { path: '../x', outcome: 'refused', reason: 'bad-path' },
    ]);
    expect(content(folder, ORES)).toBe('v1');
  });

  it('asks permission once per write call, synchronously, and refuses every file when it is denied', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    await writer.load(PACK);
    folder.hooks.permission = () => Promise.resolve('denied');
    const pending = writer.write([{ path: ORES, bytes: text('a') }, { path: PACK, bytes: text('b') }]);
    // Asked before the first await, so inside the click that called write.
    expect(folder.permissionRequests).toBe(1);
    expect((await pending).results).toMatchObject([
      { outcome: 'refused', reason: 'permission-denied' },
      { outcome: 'refused', reason: 'permission-denied' },
    ]);
    expect(folder.writes).toEqual([]);
  });

  it('a permission request that throws (no user gesture) is a refusal, not an exception', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    folder.hooks.permission = () => Promise.reject(new DOMException('User activation is required', 'SecurityError'));
    const r = await writeOne(writer, ORES, 'x');
    expect(r).toMatchObject({ outcome: 'refused', reason: 'permission-denied' });
    expect(r.outcome === 'refused' && r.detail).toContain('User activation is required');
  });
});

describe('PackWriter: other writers and failures after the compare step', () => {
  it('a writer landing between the re-read and the write is overwritten: the documented open window', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    folder.hooks.beforeWrite = () => { folder.files.set(ORES, text('racing')); };
    expect((await writeOne(writer, ORES, 'mine')).outcome).toBe('written');
    expect(content(folder, ORES)).toBe('mine');
  });

  it('a writer landing between the write and the read-back makes the result unknown', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    folder.hooks.afterWrite = () => { folder.files.set(ORES, text('racing')); };
    const r = await writeOne(writer, ORES, 'mine');
    expect(r).toMatchObject({ outcome: 'unknown', cause: 'read-back-differs' });
    expect(writer.recorded(ORES)).toEqual({ kind: 'unknown' });
    // No blind restore and no blind retry: the other writer's content stays, nothing more was written.
    expect(content(folder, ORES)).toBe('racing');
    expect(folder.writes).toEqual([ORES]);
  });

  it('a write that fails midway is unknown, and the file must be loaded again before the next write', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    folder.hooks.failMidway = () => true;
    const r = await writeOne(writer, ORES, 'ores: v2 long');
    expect(r).toMatchObject({ outcome: 'unknown', cause: 'write-failed' });
    expect(r.outcome === 'unknown' && r.detail).toContain('Disk full');
    folder.hooks.failMidway = undefined;
    expect(await writeOne(writer, ORES, 'again')).toMatchObject({ outcome: 'refused', reason: 'state-unknown' });
    expect(folder.writes).toEqual([ORES]);
    await writer.load(ORES);
    expect((await writeOne(writer, ORES, 'again')).outcome).toBe('written');
  });

  it('a read-back that fails is unknown', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    folder.hooks.afterWrite = () => { folder.hooks.failRead = () => true; };
    expect(await writeOne(writer, ORES, 'x')).toMatchObject({ outcome: 'unknown', cause: 'read-back-failed' });
  });
});

describe('PackWriter: Studio writes keep their order', () => {
  it.each([
    ['A then B', 'A', 'B'],
    ['B then A', 'B', 'A'],
  ])('%s: the first write is slow, the newer one still lands last', async (_, first, second) => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    const slow = gate();
    let calls = 0;
    folder.hooks.beforeWrite = async () => { if (calls++ === 0) await slow.wait(); };
    const older = writer.write([{ path: ORES, bytes: text(first) }]);
    const newer = writer.write([{ path: ORES, bytes: text(second) }]);
    await new Promise((r) => setTimeout(r, 0));
    // The newer write has not even started while the older one is in flight.
    expect(folder.writes).toEqual([ORES]);
    slow.open();
    expect((await older).results[0]?.outcome).toBe('written');
    expect((await newer).results[0]?.outcome).toBe('written');
    expect(content(folder, ORES)).toBe(second);
  });

  it('a load queued behind a write records the state after that write', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    const slow = gate();
    folder.hooks.beforeWrite = () => slow.wait();
    const write = writer.write([{ path: ORES, bytes: text('v2') }]);
    const load = writer.load(ORES);
    slow.open();
    await write;
    expect(await load).toEqual({ kind: 'file', bytes: text('v2') });
  });

  it('concurrent writes with random delays always end with the newest bytes (property)', async () => {
    await fc.assert(
      fc.property(fc.array(fc.nat(3), { minLength: 2, maxLength: 6 }), async (delays) => {
        const { folder, writer } = setup();
        await writer.load(ORES);
        let i = 0;
        folder.hooks.beforeWrite = async () => {
          const d = delays[i++] ?? 0;
          for (let k = 0; k < d; k++) await new Promise((r) => setTimeout(r, 0));
        };
        const all = delays.map((_, n) => writer.write([{ path: ORES, bytes: text(`v${String(n)}`) }]));
        const reports = await Promise.all(all);
        expect(reports.every((r) => r.results[0]?.outcome === 'written')).toBe(true);
        expect(content(folder, ORES)).toBe(`v${String(delays.length - 1)}`);
      }),
      { numRuns: 40 },
    );
  });
});

describe('PackWriter: many files, each with its own result', () => {
  it('reports written, refused and unknown per file, and undoes nothing', async () => {
    const { folder, writer } = setup({ 'a.yml': 'a', 'b.yml': 'b', 'c.yml': 'c', 'd.yml': 'd' });
    for (const p of ['a.yml', 'b.yml', 'c.yml', 'd.yml']) await writer.load(p);
    folder.files.set('b.yml', text('b edited'));
    folder.hooks.failMidway = (p) => p === 'c.yml';
    const report = await writer.write([
      { path: 'a.yml', bytes: text('A') },
      { path: 'b.yml', bytes: text('B') },
      { path: 'c.yml', bytes: text('C!') },
      { path: '../e.yml', bytes: text('E') },
      { path: 'd.yml', bytes: text('D') },
    ]);
    expect(report.results).toMatchObject([
      { path: 'a.yml', outcome: 'written' },
      { path: 'b.yml', outcome: 'refused', reason: 'changed' },
      { path: 'c.yml', outcome: 'unknown', cause: 'write-failed' },
      { path: '../e.yml', outcome: 'refused', reason: 'bad-path' },
      { path: 'd.yml', outcome: 'written' },
    ]);
    expect(snapshotOf(folder)).toEqual(new Map([['a.yml', 'A'], ['b.yml', 'b edited'], ['c.yml', 'C'], ['d.yml', 'D']]));
  });

  it('explains every result in a French sentence', () => {
    const results: FileResult[] = [
      { path: 'a', outcome: 'written' },
      { path: 'a', outcome: 'refused', reason: 'changed', detail: '' },
      { path: 'a', outcome: 'refused', reason: 'folder-unreadable', detail: '' },
      { path: 'a', outcome: 'refused', reason: 'lock-unavailable', detail: '' },
      { path: 'a', outcome: 'unknown', cause: 'write-failed', detail: '' },
    ];
    for (const r of results) expect(explainResult(r)).toMatch(/^[A-ZÉ].*\.$/);
  });
});

/** Lets every pending microtask and zero-delay timer run. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('PackWriter: two Studio tabs on one folder share the origin-wide lock', () => {
  const twoTabs = (initial: Record<string, string> = { [ORES]: 'v1' }) => {
    const folder = fakeFolder(initial);
    return { folder, tabA: createPackWriter(folder.source, folder.target), tabB: createPackWriter(folder.source, folder.target) };
  };

  it('both loaded the file, both write inside the window: one written, the other refused as changed', async () => {
    const { folder, tabA, tabB } = twoTabs();
    await tabA.load(ORES);
    await tabB.load(ORES);
    const slow = gate();
    let calls = 0;
    folder.hooks.beforeWrite = async () => { if (calls++ === 0) await slow.wait(); };
    const a = tabA.write([{ path: ORES, bytes: text('from A') }]);
    await settle();
    // A is inside its window (re-read done, bytes not landed yet) and holds the lock.
    expect(folder.writes).toEqual([ORES]);
    expect(folder.lock.held).toBe(true);
    const b = tabB.write([{ path: ORES, bytes: text('from B') }]);
    await settle();
    // B waits for the lock: it has neither re-read nor written while A is in its window.
    expect(folder.writes).toEqual([ORES]);
    slow.open();
    const [ra, rb] = [(await a).results[0], (await b).results[0]];
    expect(ra).toEqual({ path: ORES, outcome: 'written' });
    expect(rb).toMatchObject({ path: ORES, outcome: 'refused', reason: 'changed' });
    expect(content(folder, ORES)).toBe('from A');
    expect(folder.lock.held).toBe(false);
  });

  it('asks permission synchronously even while another tab holds the lock', async () => {
    const { folder, tabA, tabB } = twoTabs();
    await tabA.load(ORES);
    await tabB.load(ORES);
    const slow = gate();
    folder.hooks.beforeWrite = () => slow.wait();
    const a = tabA.write([{ path: ORES, bytes: text('from A') }]);
    expect(folder.permissionRequests).toBe(1);
    await settle();
    expect(folder.lock.held).toBe(true);
    const b = tabB.write([{ path: ORES, bytes: text('from B') }]);
    // Asked before any await, so before waiting for the lock: still inside B's click.
    expect(folder.permissionRequests).toBe(2);
    slow.open();
    await Promise.all([a, b]);
  });

  it('the permission is asked before the lock is requested', () => {
    const { folder, tabA } = twoTabs();
    void tabA.write([{ path: ORES, bytes: text('x') }]);
    expect(folder.permissionRequests).toBe(1);
    expect(folder.lock.granted).toBe(0);
  });

  it.each([
    ['the write fails midway', (f: FakeFolder) => { f.hooks.failMidway = () => true; }],
    ['writeFile throws', (f: FakeFolder) => { f.hooks.beforeWrite = () => { throw new Error('boom'); }; }],
    ['the permission is refused', (f: FakeFolder) => { f.hooks.permission = () => Promise.resolve('denied'); }],
    ['the permission request rejects', (f: FakeFolder) => { f.hooks.permission = () => Promise.reject(new Error('no gesture')); }],
    ['the root becomes unreadable', (f: FakeFolder) => { f.hooks.rootUnreadable = true; }],
  ])('the lock is released when %s: the other tab still gets it', async (_, breakIt) => {
    const { folder, tabA, tabB } = twoTabs();
    await tabA.load(ORES);
    breakIt(folder);
    const ra = (await tabA.write([{ path: ORES, bytes: text('from A long') }])).results[0];
    expect(ra?.outcome).not.toBe('written');
    expect(folder.lock.held).toBe(false);
    folder.hooks.failMidway = undefined;
    folder.hooks.beforeWrite = undefined;
    folder.hooks.permission = undefined;
    folder.hooks.rootUnreadable = undefined;
    const grantedBefore = folder.lock.granted;
    await tabB.load(ORES);
    expect((await tabB.write([{ path: ORES, bytes: text('from B') }])).results[0]).toEqual({ path: ORES, outcome: 'written' });
    expect(folder.lock.granted).toBe(grantedBefore + 1);
    expect(content(folder, ORES)).toBe('from B');
  });

  it('a lock request that fails is a refusal: nothing written, write resolves', async () => {
    const { folder, tabA } = twoTabs();
    await tabA.load(ORES);
    folder.hooks.failLock = () => true;
    const r = (await tabA.write([{ path: ORES, bytes: text('x') }])).results[0];
    expect(r).toMatchObject({ outcome: 'refused', reason: 'lock-unavailable' });
    expect(folder.writes).toEqual([]);
    expect(content(folder, ORES)).toBe('v1');
    expect(tabA.recorded(ORES)).toEqual({ kind: 'file', bytes: text('v1') });
  });

  type TabOp = { readonly t: 'load' | 'write'; readonly p: string; readonly wait: number };

  it('random interleavings of two tabs: no write lands over bytes its writer did not see, the disk holds a written result (property)', async () => {
    const PATHS = ['a.yml', 'b.yml', 'd/c.yml'] as const;
    const INITIAL: Record<string, string> = { 'a.yml': 'init-a', 'b.yml': 'init-b' };
    const tabOp: fc.Arbitrary<TabOp> = fc.record({ t: fc.constantFrom('load' as const, 'write' as const), p: fc.constantFrom(...PATHS), wait: fc.nat(12) });
    // Microtask yields (a timer per yield is far too slow for 300 runs): each one lets the other tab advance.
    const ticks = async (n: number) => { for (let k = 0; k < n; k++) await Promise.resolve(); };
    await fc.assert(
      fc.property(fc.array(tabOp, { maxLength: 8 }), fc.array(tabOp, { maxLength: 8 }), fc.array(fc.nat(12), { maxLength: 20 }), async (opsA, opsB, delays) => {
        const folder = fakeFolder(INITIAL);
        const tabs = [createPackWriter(folder.source, folder.target), createPackWriter(folder.source, folder.target)];
        const violations: string[] = [];
        const landed = new Map<string, string[]>();
        // Each value names its tab: `${tab}:${op}`. At the instant the bytes land, the disk must hold the
        // base its tab compared against; otherwise a write would overwrite bytes that tab never saw.
        folder.hooks.landing = (p, bytes) => {
          const v = decode(bytes);
          const tab = tabs[Number(v.split(':')[0])];
          const base = tab?.recorded(p);
          const disk = folder.files.get(p);
          const same = base?.kind === 'absent' ? disk === undefined : base?.kind === 'file' && disk !== undefined && sameBytes(base.bytes, disk);
          if (!same) violations.push(`${v} landed on ${p} over ${disk ? decode(disk) : 'nothing'}`);
          landed.set(p, [...(landed.get(p) ?? []), v]);
        };
        let d = 0;
        folder.hooks.beforeWrite = () => ticks(delays[d++ % Math.max(1, delays.length)] ?? 0);
        const written = new Set<string>();
        const run = async (tab: number, ops: readonly TabOp[]) => {
          const writer = tabs[tab];
          if (!writer) throw new Error('no tab');
          for (const [i, o] of ops.entries()) {
            await ticks(o.wait);
            if (o.t === 'load') {
              await writer.load(o.p);
            } else {
              const v = `${String(tab)}:${String(i)}`;
              const r = (await writer.write([{ path: o.p, bytes: text(v) }])).results[0];
              expect(r?.outcome === 'written' || r?.outcome === 'refused').toBe(true);
              if (r?.outcome === 'written') written.add(v);
            }
          }
        };
        await Promise.all([run(0, opsA), run(1, opsB)]);
        expect(violations).toEqual([]);
        for (const p of PATHS) {
          const last = landed.get(p)?.at(-1);
          // No failure is injected, so every landing is a write reported written, the last one on top.
          expect(content(folder, p)).toBe(last ?? INITIAL[p]);
          if (last !== undefined) expect(written.has(last)).toBe(true);
        }
        expect([...landed.values()].flat().sort()).toEqual([...written].sort());
        expect(folder.lock.held).toBe(false);
      }),
      { numRuns: 300 },
    );
  });
});

describe('PackWriter: the opened folder becomes unreadable (moved, deleted, drive unplugged)', () => {
  it('load rejects with root-unreadable and records nothing, instead of reporting an existing file absent', async () => {
    const { folder, writer } = setup();
    folder.hooks.rootUnreadable = true;
    await expect(writer.load(ORES)).rejects.toMatchObject({ name: 'PackError', code: 'root-unreadable' });
    expect(writer.recorded(ORES)).toBeUndefined();
  });

  it('a loaded file is refused as folder-unreadable at the re-read, not as vanished, and writeFile is never called', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    folder.hooks.rootUnreadable = true;
    const r = await writeOne(writer, ORES, 'v2');
    expect(r).toMatchObject({ outcome: 'refused', reason: 'folder-unreadable' });
    expect(r.outcome === 'refused' && r.detail).toContain('Cannot read the opened folder');
    expect(folder.writes).toEqual([]);
    expect(writer.recorded(ORES)).toEqual({ kind: 'file', bytes: text('ores: v1') });
  });

  it('a file loaded as absent is refused as folder-unreadable, not written against a removed folder', async () => {
    const { folder, writer } = setup();
    await writer.load('new.yml');
    folder.hooks.rootUnreadable = true;
    expect(await writeOne(writer, 'new.yml', 'x')).toMatchObject({ outcome: 'refused', reason: 'folder-unreadable' });
    expect(folder.writes).toEqual([]);
    expect(writer.recorded('new.yml')).toEqual({ kind: 'absent' });
  });

  it('the folder becomes unreadable after the bytes landed: the read-back failed, the result is unknown', async () => {
    const { folder, writer } = setup();
    await writer.load(ORES);
    folder.hooks.afterWrite = () => { folder.hooks.rootUnreadable = true; };
    const r = await writeOne(writer, ORES, 'v2');
    expect(r).toMatchObject({ outcome: 'unknown', cause: 'read-back-failed' });
    expect(r.outcome === 'unknown' && r.detail).toContain('Cannot read the opened folder');
    expect(writer.recorded(ORES)).toEqual({ kind: 'unknown' });
  });

  it('explains the refusal in French without blaming another program', () => {
    expect(explainResult({ path: 'a', outcome: 'refused', reason: 'folder-unreadable', detail: '' })).toMatch(/dossier/);
    expect(explainResult({ path: 'a', outcome: 'refused', reason: 'folder-unreadable', detail: '' })).not.toMatch(/autre programme/);
  });
});

type Op =
  | { readonly t: 'load'; readonly p: string }
  | { readonly t: 'ext'; readonly p: string; readonly v: string | null }
  | { readonly t: 'write'; readonly p: string; readonly v: string; readonly race: 'none' | 'before' | 'after'; readonly fail: boolean };

describe('PackWriter: random interleavings of load, external change and Studio write (property)', () => {
  const path = fc.constantFrom('a.yml', 'd/b.yml');
  const value = fc.constantFrom('x', 'y', '');
  const op: fc.Arbitrary<Op> = fc.oneof(
    fc.record({ t: fc.constant('load' as const), p: path }),
    fc.record({ t: fc.constant('ext' as const), p: path, v: fc.option(value, { nil: null }) }),
    fc.record({ t: fc.constant('write' as const), p: path, v: value, race: fc.constantFrom('none' as const, 'before' as const, 'after' as const), fail: fc.boolean() }),
  );

  it('refusals change nothing, successes hold the written bytes, records never claim unread bytes', async () => {
    await fc.assert(
      fc.property(fc.array(op, { maxLength: 25 }), async (ops) => {
        const folder = fakeFolder({ 'a.yml': 'x' });
        const writer = createPackWriter(folder.source, folder.target);
        for (const o of ops) {
          if (o.t === 'load') {
            // Neither path can ever be a folder here, so a load always succeeds.
            await writer.load(o.p);
          } else if (o.t === 'ext') {
            if (o.v === null) folder.files.delete(o.p);
            else folder.files.set(o.p, text(o.v));
          } else {
            const before = snapshotOf(folder);
            const writesBefore = folder.writes.length;
            const base = writer.recorded(o.p);
            const current = folder.files.get(o.p);
            folder.hooks.beforeWrite = o.race === 'before' ? () => { folder.files.set(o.p, text('racer')); } : undefined;
            folder.hooks.afterWrite = o.race === 'after' ? () => { folder.files.set(o.p, text('racer')); } : undefined;
            folder.hooks.failMidway = o.fail ? () => true : undefined;
            const r = await writeOne(writer, o.p, o.v);
            const unchanged =
              base !== undefined && base.kind !== 'unknown' &&
              (base.kind === 'absent' ? current === undefined : current !== undefined && sameBytes(base.bytes, current));
            if (!unchanged) {
              expect(r.outcome).toBe('refused');
            } else if (o.fail) {
              expect(r).toMatchObject({ outcome: 'unknown', cause: 'write-failed' });
            } else if (o.race === 'after') {
              expect(r).toMatchObject({ outcome: 'unknown', cause: 'read-back-differs' });
            } else {
              expect(r.outcome).toBe('written');
            }
            if (r.outcome === 'refused') {
              expect(snapshotOf(folder)).toEqual(before);
              expect(folder.writes.length).toBe(writesBefore);
            }
            if (r.outcome === 'written') {
              const last = folder.reads.filter((e) => e.path === o.p).at(-1);
              expect(last?.bytes && decode(last.bytes)).toBe(o.v);
              expect(content(folder, o.p)).toBe(o.v);
            }
            folder.hooks.beforeWrite = undefined;
            folder.hooks.afterWrite = undefined;
            folder.hooks.failMidway = undefined;
          }
          for (const p of ['a.yml', 'd/b.yml']) {
            const rec = writer.recorded(p);
            if (rec === undefined || rec.kind === 'unknown') continue;
            const held = folder.reads.filter((e) => e.path === p).map((e) => e.bytes);
            if (rec.kind === 'absent') expect(held.some((b) => b === undefined)).toBe(true);
            else expect(held.some((b) => b !== undefined && sameBytes(b, rec.bytes))).toBe(true);
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});
