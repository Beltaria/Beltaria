import { describe, expect, it } from 'vitest';
import { PackSession } from '../../src/pack/session';
import { PROJECT_BASE } from '../../src/pack/testing';
import { directorySource } from './fs-access';

const notFound = (): DOMException => new DOMException('A requested file or directory could not be found.', 'NotFoundError');

interface FakeTree {
  readonly dirs: Map<string, FakeTree>;
  readonly files: Set<string>;
}

const tree = (paths: readonly string[]): FakeTree => {
  const root: FakeTree = { dirs: new Map(), files: new Set() };
  for (const p of paths) {
    const parts = p.split('/');
    const file = parts.pop() ?? '';
    let dir = root;
    for (const s of parts) {
      let next = dir.dirs.get(s);
      if (!next) {
        next = { dirs: new Map(), files: new Set() };
        dir.dirs.set(s, next);
      }
      dir = next;
    }
    dir.files.add(file);
  }
  return root;
};

/**
 * A directory handle over `node` with the error behaviour Chromium shows: once `gone()` is true (the
 * folder was deleted, moved, or its drive unplugged), every call on it or under it throws NotFoundError.
 */
function fakeDir(name: string, node: FakeTree, gone: () => boolean, onFile?: (name: string) => void): FileSystemDirectoryHandle {
  const fail = <T>(): Promise<T> => Promise.reject(notFound());
  const handle = {
    name,
    kind: 'directory' as const,
    getDirectoryHandle: (s: string) => {
      if (gone()) return fail();
      const child = node.dirs.get(s);
      if (child) return Promise.resolve(fakeDir(s, child, gone, onFile));
      return node.files.has(s) ? Promise.reject(new DOMException('Not a directory', 'TypeMismatchError')) : fail();
    },
    getFileHandle: (s: string) => {
      if (gone()) return fail();
      onFile?.(s);
      if (!node.files.has(s)) return fail();
      return Promise.resolve({ name: s, kind: 'file', getFile: () => Promise.resolve(new Blob([s])) });
    },
    values: () => {
      const entries = [
        ...[...node.dirs.keys()].map((n) => ({ name: n, kind: 'directory' })),
        ...[...node.files].map((n) => ({ name: n, kind: 'file' })),
      ];
      let i = 0;
      const it = {
        next: () => (gone() ? fail() : Promise.resolve(i < entries.length ? { done: false, value: entries[i++] } : { done: true, value: undefined })),
        return: () => Promise.resolve({ done: true, value: undefined }),
        [Symbol.asyncIterator]: () => it,
      };
      return it;
    },
  };
  return handle as unknown as FileSystemDirectoryHandle;
}

const newSession = (): PackSession => new PackSession({ status: 'restoring' }, { pause: () => Promise.resolve() });

describe('directorySource: a folder that cannot be read is not a folder without a pack', () => {
  it('maps NotFoundError on the opened folder itself to a root-unreadable PackError', async () => {
    const source = directorySource(fakeDir('BeltariaContent', tree([...PROJECT_BASE]), () => true));
    await expect(source.checkRoot()).rejects.toMatchObject({ name: 'PackError', code: 'root-unreadable' });
  });

  it('still reports a missing entry inside a readable folder as absent', async () => {
    const source = directorySource(fakeDir('BeltariaContent', tree([...PROJECT_BASE]), () => false));
    await expect(source.checkRoot()).resolves.toBeUndefined();
    expect(await source.exists('pack-src/pack.json')).toBe(true);
    expect(await source.exists('pack-src/items')).toBe(false);
    expect(await source.list('pack-src/items')).toBeUndefined();
  });

  it('a remembered folder that is gone ends unreachable, never refused as "not a BeltariaContent project"', async () => {
    const session = newSession();
    const source = directorySource(fakeDir('BeltariaContent', tree([...PROJECT_BASE]), () => true));
    expect(await session.open(session.begin(), source, 'folder')).toBe('unreachable');
    const state = session.getState();
    expect(state.status).toBe('unreachable');
    expect(state.status === 'unreachable' && state.name).toBe('BeltariaContent');
    expect(state.status === 'unreachable' && state.detail).toContain('could not be found');
  });

  it('a folder that vanishes during indexing ends unreachable, not open with every count at 0', async () => {
    const session = newSession();
    let gone = false;
    // The marker is found, then the folder disappears before the content folders are read.
    const handle = fakeDir('BeltariaContent', tree([...PROJECT_BASE, 'pack-src/items/a/texture.png']), () => gone, (n) => {
      if (n === 'pack.json') gone = true;
    });
    expect(await session.open(session.begin(), directorySource(handle), 'folder')).toBe('unreachable');
    expect(session.getState().status).toBe('unreachable');
  });

  it('a readable folder that is not a project is still refused as unrelated', async () => {
    const session = newSession();
    const source = directorySource(fakeDir('Documents', tree(['notes.txt']), () => false));
    expect(await session.open(session.begin(), source, 'folder')).toBe('refused');
    expect(session.getState()).toEqual({ status: 'empty', notice: { kind: 'refused', name: 'Documents', refusal: 'unrelated' } });
  });
});
