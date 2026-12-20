// The write side as the application wires it (main.tsx): the controller opens a picked folder with
// `directorySource` and `directoryTarget` under one shared Web Locks stand-in, the session puts a writer in
// the open state, and the screens write through `state.writer`. Proves the synchronization story stated in
// controller.ts: two tabs racing on one file, a reopen dropping the old records, a failure after a partial
// write ending "unknown" with nothing retried, and imports or a missing lock staying read-only.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PackSession, type PackState } from '../../src/pack/session';
import { PROJECT_BASE } from '../../src/pack/testing';
import type { PackWriter } from '../../src/pack/write';
import { text } from '../../src/pack/write-testing';
import { createPackActions, type PackActions } from './controller';
import { directorySource, directoryTarget } from './fs-access';
import { fake, read, type Fake } from './fs-testing';
import type { HandleStore } from './handle-store';

const ORES = 'src/main/resources/ores.yml';
const ICON = 'pack-src/glyphs/vip/texture.png';

const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

/** A project folder: the four yml files and pack.json, ores.yml holding `v1`. */
const project = (options: Parameters<typeof fake>[1] = {}): Fake =>
  fake(Object.fromEntries(PROJECT_BASE.map((p) => [p, p === ORES ? 'v1' : 'x'])), options);

const handles: HandleStore = {
  load: () => Promise.resolve(undefined),
  save: () => Promise.resolve(),
  forget: () => Promise.resolve(),
};

interface Tab {
  readonly session: PackSession;
  readonly actions: PackActions;
  writer(): PackWriter;
  state(): PackState;
}

/** One Studio tab, wired like main.tsx; `locks` false mimics a browser without Web Locks. */
function tab(f: Fake, locks = true): Tab {
  const session = new PackSession({ status: 'restoring' }, { pause: () => Promise.resolve() });
  const actions = createPackActions(session, handles, {
    canPick: true,
    pickDirectory: () => Promise.resolve(f.root),
    queryPermission: () => Promise.resolve('granted'),
    requestPermission: () => Promise.resolve('granted'),
    sourceOf: directorySource,
    targetOf: (h) => directoryTarget(h, locks ? f.locks : undefined),
  });
  return {
    session,
    actions,
    state: () => session.getState(),
    writer: () => {
      const s = session.getState();
      if (s.status !== 'open') throw new Error(`pack not open: ${s.status}`);
      return s.writer;
    },
  };
}

/** Lets `n` microtask turns pass, to start a racer at a chosen point of the other's await chain. */
const turns = async (n: number): Promise<void> => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

describe('the writer in the open state of a picked folder', () => {
  it('is writable, and lands bytes under the lock named beltaria-pack-write', async () => {
    const f = project();
    const t = tab(f);
    await t.actions.pickFolder();
    expect(t.state().status).toBe('open');
    expect(t.writer().writable).toBe(true);
    await t.writer().load(ICON);
    const report = await t.writer().write([{ path: ICON, bytes: text('png') }]);
    expect(report.results).toEqual([{ path: ICON, outcome: 'written' }]);
    expect(read(f.node, ICON)).toBe('png');
    expect(f.lockNames).toEqual(['beltaria-pack-write']);
    expect(f.closesUnderLock).toEqual([true]);
  });

  it('two tabs racing on one file, at every interleaving: one written, the other refused as changed', async () => {
    await fc.assert(
      fc.property(fc.nat({ max: 60 }), fc.boolean(), async (delay, secondFirst) => {
        const f = project();
        const a = tab(f);
        const b = tab(f);
        await a.actions.pickFolder();
        await b.actions.pickFolder();
        await a.writer().load(ORES);
        await b.writer().load(ORES);
        const [early, late] = secondFirst ? [b, a] : [a, b];
        const [first, second] = await Promise.all([
          early.writer().write([{ path: ORES, bytes: text(early === a ? 'from-a' : 'from-b') }]),
          turns(delay).then(() => late.writer().write([{ path: ORES, bytes: text(late === a ? 'from-a' : 'from-b') }])),
        ]);
        const outcomes = [first.results[0], second.results[0]];
        const written = outcomes.filter((r) => r?.outcome === 'written');
        const refused = outcomes.filter((r) => r?.outcome === 'refused');
        expect(written).toHaveLength(1);
        expect(refused).toHaveLength(1);
        expect(refused[0]).toMatchObject({ outcome: 'refused', reason: 'changed' });
        // The file holds the winner's bytes; the loser's never landed (one close only, under the lock).
        const winner = written[0] === first.results[0] ? early : late;
        expect(read(f.node, ORES)).toBe(winner === a ? 'from-a' : 'from-b');
        expect(f.closesUnderLock).toEqual([true]);
      }),
      { numRuns: 60 },
    );
  });

  it('a write and a reopen of the same folder racing: the new opening has a new writer with no records', async () => {
    const f = project();
    const t = tab(f);
    await t.actions.pickFolder();
    const old = t.writer();
    await old.load(ORES);
    const writing = old.write([{ path: ORES, bytes: text('v2') }]);
    const reopening = t.actions.pickFolder();
    const [report] = await Promise.all([writing, reopening]);
    // The write that was asked for still runs to its own end, on its own records.
    expect(report.results[0]?.outcome).toBe('written');
    const fresh = t.writer();
    expect(fresh).not.toBe(old);
    expect(fresh.recorded(ORES)).toBeUndefined();
    // A change prepared on the old opening cannot land through the new writer without a new load.
    const stale = await fresh.write([{ path: ORES, bytes: text('stale') }]);
    expect(stale.results[0]).toMatchObject({ outcome: 'refused', reason: 'not-loaded' });
    expect(read(f.node, ORES)).toBe('v2');
  });

  it('a failure after a partial write ends "unknown": nothing retried, restored or written again', async () => {
    const f = project({ failStreamWrite: true });
    const t = tab(f);
    await t.actions.pickFolder();
    const w = t.writer();
    await w.load(ICON);
    await w.load(ORES);
    const report = await w.write([{ path: ICON, bytes: text('png') }, { path: ORES, bytes: text('v2') }]);
    expect(report.results.map((r) => r.outcome)).toEqual(['unknown', 'unknown']);
    expect(report.results[0]).toMatchObject({ cause: 'write-failed' });
    // The parent folders and the empty new file may remain: state unknown, never cleaned up behind the user.
    expect(f.node.dirs.get('pack-src')?.dirs.get('glyphs')?.dirs.has('vip')).toBe(true);
    expect(f.aborted).toEqual(['texture.png', 'ores.yml']);
    const createsBefore = f.calls.filter((c) => c.endsWith(':true')).length;
    const again = await w.write([{ path: ICON, bytes: text('png') }, { path: ORES, bytes: text('v2') }]);
    expect(again.results).toMatchObject([
      { outcome: 'refused', reason: 'state-unknown' },
      { outcome: 'refused', reason: 'state-unknown' },
    ]);
    expect(f.calls.filter((c) => c.endsWith(':true')).length).toBe(createsBefore);
  });

  it('without Web Locks the opened folder is read-only and asks no permission', async () => {
    const f = project();
    const t = tab(f, false);
    await t.actions.pickFolder();
    expect(t.writer().writable).toBe(false);
    await t.writer().load(ORES);
    const report = await t.writer().write([{ path: ORES, bytes: text('v2') }]);
    expect(report.results[0]).toMatchObject({ outcome: 'refused', reason: 'read-only' });
    expect(f.permissionModes).toEqual([]);
    expect(read(f.node, ORES)).toBe('v1');
  });
});

describe('an imported folder', () => {
  it('gets a read-only writer, even when the session is handed a target', async () => {
    const f = project();
    const session = new PackSession({ status: 'restoring' }, { pause: () => Promise.resolve() });
    const outcome = await session.open(session.begin(), directorySource(f.root), 'import', directoryTarget(f.root, f.locks));
    expect(outcome).toBe('open');
    const s = session.getState();
    if (s.status !== 'open') throw new Error('not open');
    expect(s.writer.writable).toBe(false);
    await s.writer.load(ORES);
    const report = await s.writer.write([{ path: ORES, bytes: text('v2') }]);
    expect(report.results[0]).toMatchObject({ outcome: 'refused', reason: 'read-only' });
    expect(f.lockNames).toEqual([]);
    await settle();
  });
});
