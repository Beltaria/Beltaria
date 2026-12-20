import { describe, expect, it } from 'vitest';
import { createPackWriter } from '../../src/pack/write';
import { text } from '../../src/pack/write-testing';
import { directorySource, directoryTarget } from './fs-access';
import { fake, read, type Fake } from './fs-testing';

const ORES = 'src/main/resources/ores.yml';

const writerOver = (f: Fake) => createPackWriter(directorySource(f.root), directoryTarget(f.root, f.locks));

describe('directoryTarget: the origin-wide lock and the read-only fallback', () => {
  it('lands every byte while holding the lock named beltaria-pack-write', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    await writer.load(ORES);
    await writer.load('new.yml');
    const report = await writer.write([{ path: ORES, bytes: text('v2') }, { path: 'new.yml', bytes: text('n') }]);
    expect(report.results.map((r) => r.outcome)).toEqual(['written', 'written']);
    expect(f.lockNames).toEqual(['beltaria-pack-write', 'beltaria-pack-write']);
    expect(f.closesUnderLock).toEqual([true, true]);
  });

  it('two writers over one folder (two tabs) racing: one written, the other refused as changed', async () => {
    const f = fake({ [ORES]: 'v1' });
    const tabA = writerOver(f);
    const tabB = writerOver(f);
    await tabA.load(ORES);
    await tabB.load(ORES);
    const [a, b] = await Promise.all([
      tabA.write([{ path: ORES, bytes: text('from A') }]),
      tabB.write([{ path: ORES, bytes: text('from B') }]),
    ]);
    expect([a.results[0], b.results[0]]).toMatchObject([
      { outcome: 'written' },
      { outcome: 'refused', reason: 'changed' },
    ]);
    expect(read(f.node, ORES)).toBe('from A');
  });

  it('without Web Locks there is no target: the writer is read-only and asks no permission', async () => {
    const f = fake({ [ORES]: 'v1' });
    const target = directoryTarget(f.root, undefined);
    expect(target).toBeUndefined();
    const writer = createPackWriter(directorySource(f.root), target);
    expect(writer.writable).toBe(false);
    await writer.load(ORES);
    expect((await writer.write([{ path: ORES, bytes: text('v2') }])).results).toMatchObject([{ outcome: 'refused', reason: 'read-only' }]);
    expect(f.permissionModes).toEqual([]);
    expect(read(f.node, ORES)).toBe('v1');
  });
});

describe('directorySource + writer: the picked folder is moved or deleted', () => {
  it('load rejects with root-unreadable instead of reporting the file absent', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    f.removed = true;
    await expect(writer.load(ORES)).rejects.toMatchObject({ name: 'PackError', code: 'root-unreadable' });
    expect(writer.recorded(ORES)).toBeUndefined();
  });

  it('a write after the folder was removed is refused as folder-unreadable and asks no handle with create', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    await writer.load(ORES);
    await writer.load('new.yml');
    f.removed = true;
    const report = await writer.write([{ path: ORES, bytes: text('v2') }, { path: 'new.yml', bytes: text('n') }]);
    expect(report.results).toMatchObject([
      { outcome: 'refused', reason: 'folder-unreadable' },
      { outcome: 'refused', reason: 'folder-unreadable' },
    ]);
    expect(f.calls.filter((c) => c.endsWith(':true'))).toEqual([]);
  });
});

describe('directoryTarget: writing through a FileSystemDirectoryHandle', () => {
  it('replaces a loaded file, asking readwrite permission only at the write', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    await writer.load(ORES);
    expect(f.permissionModes).toEqual([]);
    const report = await writer.write([{ path: ORES, bytes: text('v2') }]);
    expect(report.results).toEqual([{ path: ORES, outcome: 'written' }]);
    expect(f.permissionModes).toEqual(['readwrite']);
    expect(read(f.node, ORES)).toBe('v2');
  });

  it('creates a new file and its missing folders with getDirectoryHandle/getFileHandle({ create: true })', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    const glyph = 'pack-src/glyphs/star/texture.png';
    expect(await writer.load(glyph)).toEqual({ kind: 'absent' });
    expect((await writer.write([{ path: glyph, bytes: text('png') }])).results[0]?.outcome).toBe('written');
    expect(read(f.node, glyph)).toBe('png');
    expect(f.calls).toEqual(expect.arrayContaining(['dir:pack-src:true', 'dir:glyphs:true', 'dir:star:true', 'file:texture.png:true']));
  });

  it('a refused permission writes nothing and asks no handle with create', async () => {
    const f = fake({ [ORES]: 'v1' }, { permission: 'denied' });
    const writer = writerOver(f);
    await writer.load(ORES);
    expect((await writer.write([{ path: ORES, bytes: text('v2') }])).results).toMatchObject([{ outcome: 'refused', reason: 'permission-denied' }]);
    expect(read(f.node, ORES)).toBe('v1');
    expect(f.calls.filter((c) => c.endsWith(':true'))).toEqual([]);
  });

  it('a dismissed prompt ("prompt" after the request) is a refusal too', async () => {
    const f = fake({ [ORES]: 'v1' }, { permission: 'prompt' });
    const writer = writerOver(f);
    await writer.load(ORES);
    expect((await writer.write([{ path: ORES, bytes: text('v2') }])).results).toMatchObject([{ outcome: 'refused', reason: 'permission-denied' }]);
  });

  it('a stream write that fails is aborted (the old content stays) and the result is unknown', async () => {
    const f = fake({ [ORES]: 'v1' }, { failStreamWrite: true });
    const writer = writerOver(f);
    await writer.load(ORES);
    expect((await writer.write([{ path: ORES, bytes: text('v2') }])).results).toMatchObject([
      { outcome: 'unknown', cause: 'write-failed', detail: 'Disk full' },
    ]);
    expect(f.aborted).toEqual(['ores.yml']);
    expect(read(f.node, ORES)).toBe('v1');
  });

  it('a file standing where a folder must be created makes the result unknown, never an exception', async () => {
    const f = fake({ [ORES]: 'v1', 'pack-src': 'a file' });
    const writer = writerOver(f);
    await writer.load('pack-src/pack.json');
    expect((await writer.write([{ path: 'pack-src/pack.json', bytes: text('{}') }])).results).toMatchObject([
      { outcome: 'unknown', cause: 'write-failed' },
    ]);
  });

  it('a file changed on disk since load is refused before any handle is asked with create', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    await writer.load(ORES);
    f.node.dirs.get('src')?.dirs.get('main')?.dirs.get('resources')?.files.set('ores.yml', text('edited'));
    expect((await writer.write([{ path: ORES, bytes: text('v2') }])).results).toMatchObject([{ outcome: 'refused', reason: 'changed' }]);
    expect(f.calls.filter((c) => c.endsWith(':true'))).toEqual([]);
    expect(read(f.node, ORES)).toBe('edited');
  });
});
