// The loader over synthetic files and sources: classification, archives, forced pickers, the opened
// pack, untrusted names and client font checks.
import { describe, expect, it } from 'vitest';
import { writeZip } from '../../src/core/zip-write';
import { createMemorySource } from '../../src/pack/memory-source';
import type { RgbaImage } from '../../src/rules/glyphs/atlas';
import { readOffered, readPack, type LoadContext, type OfferedFile } from './loader';
import type { Decoded } from './workspace';

const enc = (s: string) => new TextEncoder().encode(s);

/** Bytes "WxH" decode to a white WxH image; anything else is not an image. */
async function decode(bytes: Uint8Array): Promise<Decoded> {
  await Promise.resolve();
  const m = /^(\d+)x(\d+)$/.exec(new TextDecoder().decode(bytes));
  if (!m) return { image: null, unreadable: { kind: 'format', detail: '' } };
  const w = Number(m[1]), h = Number(m[2]);
  const image: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
  return { image, unreadable: null };
}

function ctx(signal = new AbortController().signal): LoadContext {
  return { decode, signal, progress: () => undefined, pause: () => Promise.resolve() };
}

const file = (name: string, body: string | Uint8Array, path = name): OfferedFile =>
  ({ name, path, read: () => Promise.resolve(typeof body === 'string' ? enc(body) : body) });

describe('readOffered', () => {
  it('bare PNG names become ids; chars.json and pack.json are recognised by name', async () => {
    const b = await readOffered([file('Grade VIP.png', '16x16'), file('chars.json', '{}'), file('pack.json', '{ "description": "d" }'), file('notes.txt', 'x')], 'auto', ctx());
    expect(b.icons.map((i) => [i.id, i.origin])).toEqual([['grade_vip', 'Grade VIP.png']]);
    expect(b.chars?.text).toBe('{}');
    expect(b.pack?.origin).toBe('dépôt');
    expect(b.ignored).toBe(1);
  });

  it('an archive is its own batch; a .jar keeps only the client font', async () => {
    const zip = writeZip([
      { name: 'pack-src/pack.json', data: enc('{}') },
      { name: 'pack-src/glyphs/vip/texture.png', data: enc('16x16') },
      { name: 'pack-src/glyphs/vide/notes.txt', data: enc('x') },
      { name: 'pack-src/assets/minecraft/font/glyph_sizes.bin', data: new Uint8Array(4) },
    ]);
    const jar = writeZip([
      { name: 'assets/minecraft/font/glyph_sizes.bin', data: new Uint8Array(65536) },
      { name: 'assets/minecraft/textures/font/ascii.png', data: enc('128x128') },
      { name: 'net/Main.class', data: enc('x') },
    ]);
    const b = await readOffered([file('p.zip', zip), file('client.jar', jar)], 'auto', ctx());
    expect(b.icons.map((i) => [i.id, i.origin])).toEqual([['vip', 'p.zip']]);
    expect(b.folders).toEqual([{ id: 'vide', origin: 'p.zip' }]);
    expect(b.pack?.origin).toBe('p.zip (pack-src/pack.json)');
    expect(b.assetPaths).toEqual(['assets/minecraft/font/glyph_sizes.bin']);
    expect(b.vanilla?.origin).toBe('client.jar');
    expect(b.ascii?.size).toBe(128);
  });

  it('client font of the wrong size and a corrupt archive are reported in French, not thrown', async () => {
    const jar = writeZip([
      { name: 'assets/minecraft/font/glyph_sizes.bin', data: new Uint8Array(10) },
      { name: 'assets/minecraft/textures/font/ascii.png', data: enc('100x100') },
    ]);
    const b = await readOffered([file('c.jar', jar), file('casse.zip', 'pas un zip')], 'auto', ctx());
    expect(b.problems.join(' ')).toContain('octets au lieu de 65 536');
    expect(b.problems.join(' ')).toContain('ascii.png doit être carré');
    expect(b.problems.join(' ')).toContain('archive illisible');
    expect(b.vanilla).toBeNull();
  });

  it('forced pickers take their file whatever its name', async () => {
    expect((await readOffered([file('memoire.txt', '{}')], 'chars', ctx())).chars?.origin).toBe('memoire.txt');
    expect((await readOffered([file('d.txt', '{}')], 'pack', ctx())).pack?.origin).toBe('d.txt');
    expect((await readOffered([file('police.png', '256x256')], 'font', ctx())).ascii?.size).toBe(256);
  });

  it('archive entries with an unsafe name are left out and reported', async () => {
    // writeZip refuses such names, so the entry is renamed in place in the built archive.
    const zip = writeZip([{ name: 'glyphs/xx/texture.png', data: enc('16x16') }, { name: 'glyphs/ok/texture.png', data: enc('16x16') }]);
    const bytes = new Uint8Array(zip);
    const text = new TextDecoder('latin1').decode(bytes);
    for (let at = text.indexOf('glyphs/xx/'); at >= 0; at = text.indexOf('glyphs/xx/', at + 1)) bytes.set(enc('glyphs/../'), at);
    const b = await readOffered([file('evil.zip', bytes)], 'auto', ctx());
    expect(b.icons.map((i) => i.id)).toEqual(['ok']);
    expect(b.problems.join(' ')).toContain('nom refusé');
  });

  it('stops at the next checkpoint once aborted', async () => {
    const c = new AbortController();
    c.abort();
    await expect(readOffered([file('a.png', '16x16')], 'auto', ctx(c.signal))).rejects.toThrow(/newer load/);
  });
});

describe('readPack', () => {
  it('reads glyphs, folders without texture, chars.json, pack.json and the assets paths', async () => {
    const source = createMemorySource('Projet', [
      { path: 'pack-src/pack.json', read: () => Promise.resolve(enc('{ "description": "d" }')) },
      { path: 'pack-src/glyphs/vip/texture.png', read: () => Promise.resolve(enc('16x16')) },
      { path: 'pack-src/glyphs/elite/texture.png', read: () => Promise.resolve(enc('32x32')) },
      { path: 'pack-src/glyphs/vide/notes.txt', read: () => Promise.resolve(enc('x')) },
      { path: 'pack-src/glyphs/chars.json', read: () => Promise.resolve(enc('{}')) },
      { path: 'pack-src/glyphs/lisez.txt', read: () => Promise.resolve(enc('x')) },
      { path: 'pack-src/assets/minecraft/font/glyph_sizes.bin', read: () => Promise.resolve(new Uint8Array(1)) },
    ]);
    const done: number[] = [];
    const b = await readPack(source, { ...ctx(), progress: (d) => done.push(d) });
    expect(b.icons.map((i) => [i.id, i.image?.width])).toEqual([['elite', 32], ['vip', 16]]);
    expect(b.folders).toEqual([{ id: 'vide', origin: 'Projet' }]);
    expect(b.chars?.origin).toBe('Projet (pack-src/glyphs/chars.json)');
    expect(b.pack?.text).toContain('description');
    expect(b.assetPaths).toEqual(['assets/minecraft/font/glyph_sizes.bin']);
    expect(b.ignored).toBe(1);
    expect(done).toEqual([0, 1, 2]);
  });

  it('a pack without glyphs gives an empty batch', async () => {
    const source = createMemorySource('Vide', [{ path: 'pack-src/pack.json', read: () => Promise.resolve(enc('{}')) }]);
    const b = await readPack(source, ctx());
    expect(b.icons).toEqual([]);
    expect(b.chars).toBeNull();
  });
});
