// The folder reader of the Sons screen on a made-up pack in memory: nested sounds, files that are not
// Ogg, unreadable files, broken JSON, hand-placed conflicts, and a cancelled read.
import { describe, expect, it } from 'vitest';
import { createMemorySource } from '../../src/pack/memory-source';
import { vorbisFile } from '../../src/rules/testing/sound-fixtures';
import { readSoundsFolder, soundFilePath } from './loader';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const ok = (bytes: Uint8Array) => (): Promise<Uint8Array> => Promise.resolve(bytes);
const mono = vorbisFile(1, 44_100, 44_100, { serial: 3 });

describe('readSoundsFolder', () => {
  it('lists every sound at any depth with its header, category and problems', async () => {
    const source = createMemorySource('F', [
      { path: 'pack-src/pack.json', read: ok(enc(JSON.stringify({ sounds: { 'mob.grr': { category: 'hostile' } } }))) },
      { path: 'pack-src/sounds/pop.ogg', read: ok(mono) },
      { path: 'pack-src/sounds/mob/grr.ogg', read: ok(mono) },
      { path: 'pack-src/sounds/large.ogg', read: ok(vorbisFile(2, 48_000, 48_000, { serial: 4 })) },
      { path: 'pack-src/sounds/notes.txt', read: ok(enc('x')) },
    ]);
    const listing = await readSoundsFolder(source, new AbortController().signal);
    const byPath = new Map(listing.sounds.map((s) => [s.path, s]));
    expect(byPath.get('pop.ogg')).toMatchObject({ id: 'pop', playName: 'beltaria.pop', category: 'master', problems: [] });
    expect(byPath.get('pop.ogg')?.info).toMatchObject({ channels: 1, rate: 44_100 });
    expect(byPath.get('mob/grr.ogg')).toMatchObject({ id: 'mob.grr', category: 'hostile', problems: [] });
    expect(byPath.get('large.ogg')?.problems.join(' ')).toContain('mono');
    expect(byPath.get('notes.txt')?.problems.length).toBeGreaterThan(0);
  });

  it('names an unreadable file, a broken pack.json and hand-placed conflicts', async () => {
    const source = createMemorySource('F', [
      { path: 'pack-src/pack.json', read: ok(enc('{ nope')) },
      { path: 'pack-src/sounds/a.ogg', read: ok(mono) },
      { path: 'pack-src/sounds/b.ogg', read: () => Promise.reject(new Error('locked')) },
      { path: 'pack-src/assets/minecraft/sounds.json', read: ok(enc(JSON.stringify({ 'beltaria.a': { sounds: [] } }))) },
      { path: 'pack-src/assets/minecraft/sounds/beltaria/a.ogg', read: ok(mono) },
    ]);
    const listing = await readSoundsFolder(source, new AbortController().signal);
    expect(listing.problems.join(' ')).toContain('pack.json illisible');
    const a = listing.sounds.find((s) => s.path === 'a.ogg');
    expect(a?.problems.join(' ')).toContain('sounds.json');
    expect(a?.problems.join(' ')).toContain('posé à la main');
    expect(listing.sounds.find((s) => s.path === 'b.ogg')?.problems).toEqual(['illisible : locked']);
  });

  it('an empty folder lists nothing, and a cancelled read stops', async () => {
    const empty = createMemorySource('E', []);
    expect((await readSoundsFolder(empty, new AbortController().signal)).sounds).toEqual([]);
    const ctl = new AbortController();
    ctl.abort();
    await expect(readSoundsFolder(createMemorySource('F', [{ path: 'pack-src/sounds/a.ogg', read: ok(mono) }]), ctl.signal)).rejects.toThrow();
  });

  it('maps a sound path to its pack path', () => {
    expect(soundFilePath('mob/grr.ogg')).toBe('pack-src/sounds/mob/grr.ogg');
  });
});
