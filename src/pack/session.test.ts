import { describe, expect, it } from 'vitest';
import { PackSession, type PackState } from './session';
import { PROJECT_BASE, slowed, treeSource } from './testing';

const noPause = (): Promise<void> => Promise.resolve();
const newSession = (): PackSession => new PackSession({ status: 'restoring' }, { pause: noPause });

/** A gate: calls wait until `open()` is called. */
function gate(): { wait: () => Promise<void>; open: () => void } {
  let release: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => { release = resolve; });
  return { wait: () => opened, open: () => { release(); } };
}

const project = (name: string, items: number) =>
  treeSource([...PROJECT_BASE, ...Array.from({ length: items }, (_, i) => `pack-src/items/i${String(i)}/texture.png`)], name);

describe('PackSession', () => {
  it('opens a project: indexing, then open with the index; observers see every state', async () => {
    const session = newSession();
    const seen: PackState['status'][] = [];
    session.subscribe((s) => seen.push(s.status));
    expect(await session.open(session.begin(), project('Pack', 3), 'folder')).toBe('open');
    const state = session.getState();
    expect(state.status).toBe('open');
    if (state.status === 'open') {
      expect(state.index.counts.items).toBe(3);
      expect(state.origin).toBe('folder');
      expect(state.source.name).toBe('Pack');
    }
    expect(seen[0]).toBe('indexing');
    expect(seen.at(-1)).toBe('open');
  });

  it('refuses a wrong folder and says why', async () => {
    const session = newSession();
    expect(await session.open(session.begin(), treeSource(['pack.json'], 'pack-src'), 'folder')).toBe('refused');
    expect(session.getState()).toEqual({ status: 'empty', notice: { kind: 'refused', name: 'pack-src', refusal: 'pack-src' } });
    expect(await session.open(session.begin(), treeSource([], 'Downloads'), 'import')).toBe('refused');
    expect(session.getState()).toEqual({ status: 'empty', notice: { kind: 'refused', name: 'Downloads', refusal: 'unrelated' } });
  });

  it('turns a read failure into an unreadable notice', async () => {
    const session = newSession();
    const broken = { ...project('Broken', 1), list: () => Promise.reject(new Error('disk gone')) };
    expect(await session.open(session.begin(), broken, 'folder')).toBe('refused');
    expect(session.getState()).toEqual({ status: 'empty', notice: { kind: 'unreadable', name: 'Broken', detail: 'disk gone' } });
  });

  it('newest request wins: a slow older indexing never overwrites a newer result', async () => {
    const session = newSession();
    const slow = gate();
    const older = session.open(session.begin(), slowed(project('Old', 5), slow.wait), 'folder');
    const newer = await session.open(session.begin(), project('New', 2), 'folder');
    expect(newer).toBe('open');
    slow.open();
    expect(await older).toBe('superseded');
    const state = session.getState();
    expect(state.status === 'open' && state.source.name).toBe('New');
    expect(state.status === 'open' && state.index.counts.items).toBe(2);
  });

  it('newest request wins against a slow older request finishing mid-indexing', async () => {
    const session = newSession();
    let calls = 0;
    const slow = gate();
    // The older source answers its first calls at once, then blocks inside the indexing loop.
    const old = project('Old', 40);
    const halfSlow = { ...old, list: async (path: string) => { if (++calls > 12) await slow.wait(); return old.list(path); } };
    const older = session.open(session.begin(), halfSlow, 'folder');
    await new Promise((r) => setTimeout(r, 0));
    expect(session.getState().status).toBe('indexing');
    const closeRequest = session.begin();
    session.showEmpty(closeRequest);
    slow.open();
    expect(await older).toBe('superseded');
    expect(session.getState()).toEqual({ status: 'empty', notice: null });
  });

  it('a superseded request can no longer offer a reopen, show empty or fail', () => {
    const session = newSession();
    const stale = session.begin();
    session.offerReopen(session.begin(), 'Pack');
    session.showEmpty(stale);
    session.offerReopen(stale, 'Other');
    session.fail(stale, 'x', new Error('late'));
    expect(session.getState()).toEqual({ status: 'reopen', name: 'Pack' });
  });

  it('unsubscribe stops notifications', async () => {
    const session = newSession();
    let n = 0;
    const off = session.subscribe(() => { n++; });
    off();
    await session.open(session.begin(), project('P', 1), 'folder');
    expect(n).toBe(0);
  });
});
