// The ore loader: zip archives, refused entry names, folder layout, pack.json and textures.
import { describe, expect, it } from 'vitest';
import { writeZip } from '../../src/core/zip-write';
import { createMemorySource } from '../../src/pack/memory-source';
import type { LoadContext, OfferedFile } from '../glyphs/loader';
import type { Decoded } from '../glyphs/workspace';
import { FOLDER_ORES_YML, readFolder, readOffered } from './loader';

const enc = (s: string) => new TextEncoder().encode(s);

function ctx(): LoadContext & { readonly steps: [number, number][] } {
  const steps: [number, number][] = [];
  const decode = (bytes: Uint8Array): Promise<Decoded> => {
    const [w, h] = new TextDecoder().decode(bytes).split('x').map(Number);
    return Promise.resolve(w && h ? { image: { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }, unreadable: null } : { image: null, unreadable: { kind: 'format', detail: 'format inconnu' } });
  };
  return { decode, signal: new AbortController().signal, pause: () => Promise.resolve(), progress: (d, t) => { steps.push([d, t]); }, steps };
}

const offered = (path: string, bytes: Uint8Array): OfferedFile => ({ name: path.split('/').pop() ?? path, path, read: () => Promise.resolve(bytes) });

/** A zip whose entry names are rewritten after writing, so unsafe names can be stored. */
function zipWith(entries: Record<string, string>, rename: Record<string, string> = {}): Uint8Array {
  const bytes = writeZip(Object.entries(entries).map(([name, body]) => ({ name, data: enc(body) })));
  for (const [from, to] of Object.entries(rename)) {
    expect(to.length).toBe(from.length);
    const needle = enc(from);
    for (let i = 0; i + needle.length <= bytes.length; i++) {
      if (needle.every((b, k) => bytes[i + k] === b)) bytes.set(enc(to), i);
    }
  }
  return bytes;
}

describe('readOffered', () => {
  it('unpacks a .zip and finds ores.yml, pack.json and the textures as the old page did', async () => {
    const zip = zipWith({
      'BC/ores.yml': 'a:\n  host: oak_wood\n',
      'BC/pack/pack.json': '{"ores":{}}',
      'BC/pack/ores/oak_wood/texture.png': '16x32',
      'BC/pack/ores/oak_wood/texture.png.mcmeta': '{"animation":{"frametime":2}}',
      'BC/pack/ores/mithril/texture.png': '16x16',
      '__MACOSX/BC/._ores.yml': 'junk',
    });
    const c = ctx();
    const b = await readOffered([offered('plugin.zip', zip)], c);
    expect(b.yml).toEqual({ text: 'a:\n  host: oak_wood\n', path: 'BC/ores.yml' });
    expect(b.pack.packPath).toBe('BC/pack/pack.json');
    expect(b.pack.pack).toEqual({ ores: {} });
    const t = b.pack.textures.get('oak_wood');
    expect(t?.anim.animated).toBe(true);
    expect(t?.anim.frames.length).toBe(2);
    expect(b.notes[0]).toEqual({ kind: 'ok', text: '5 fichier(s) lus, ores.yml : BC/ores.yml, pack.json : BC/pack/pack.json ; 1 texture(s) de minerai.' });
    expect(c.steps.at(-1)).toEqual([1, 1]);
  });

  it('refuses zip entries that climb out or start at the root, and never reads them', async () => {
    const zip = zipWith({ 'aa/ores.yml': 'evil:\n  host: oak_wood\n', 'ok.txt': 'x' }, { 'aa/ores.yml': '../ores.yml' });
    const b = await readOffered([offered('p.zip', zip)], ctx());
    expect(b.yml).toBeNull();
    expect(b.notes.map((n) => n.text)).toContain('p.zip : entrée « ../ores.yml » ignorée (nom refusé).');
  });

  it('reports an unreadable archive as a note', async () => {
    const b = await readOffered([offered('broken.zip', enc('not a zip'))], ctx());
    expect(b.notes.some((n) => n.kind === 'error' && n.text.startsWith('broken.zip : archive .zip illisible ('))).toBe(true);
  });

  it('keeps the mcmeta parse error and an unreadable texture as notes', async () => {
    const b = await readOffered([
      offered('ores/smooth_stone/texture.png', enc('16x32')),
      offered('ores/smooth_stone/texture.png.mcmeta', enc('{ bad')),
      offered('ores/oak_wood/texture.png', enc('zzz')),
    ], ctx());
    expect(b.pack.textures.get('smooth_stone')?.metaError).toBeTruthy();
    expect(b.pack.textures.get('smooth_stone')?.anim.animated).toBe(false);
    expect(b.notes).toContainEqual({ kind: 'error', text: 'ores/oak_wood/texture.png : format inconnu' });
  });
});

describe('readFolder', () => {
  it('reads src/main/resources/ores.yml, pack-src/pack.json and pack-src/ores/<folder>/', async () => {
    const source = createMemorySource('BeltariaContent', [
      { path: FOLDER_ORES_YML, read: () => Promise.resolve(enc('a:\n  host: oak_wood\n')) },
      { path: 'pack-src/pack.json', read: () => Promise.resolve(enc('{}')) },
      { path: 'pack-src/ores/oak_wood/texture.png', read: () => Promise.resolve(enc('16x16')) },
      { path: 'pack-src/glyphs/x/texture.png', read: () => Promise.resolve(enc('16x16')) },
      { path: 'src/main/resources/items.yml', read: () => Promise.resolve(enc('')) },
    ]);
    const b = await readFolder(source, ctx());
    expect(b.yml?.path).toBe(FOLDER_ORES_YML);
    expect(b.pack.packPath).toBe('pack-src/pack.json');
    expect([...b.pack.textures.keys()]).toEqual(['oak_wood']);
    expect(b.notes[0]?.text).toBe('3 fichier(s) lus, ores.yml : src/main/resources/ores.yml, pack.json : pack-src/pack.json ; 1 texture(s) de minerai.');
  });

  it('a folder without ores.yml gives no text', async () => {
    const b = await readFolder(createMemorySource('Empty', [{ path: 'README.md', read: () => Promise.resolve(enc('')) }]), ctx());
    expect(b.yml).toBeNull();
    expect(b.pack.loaded).toBe(true);
  });

  it('stops at once when aborted', async () => {
    const c = new AbortController();
    c.abort(new DOMException('x', 'AbortError'));
    const source = createMemorySource('A', [{ path: FOLDER_ORES_YML, read: () => Promise.resolve(enc('a: {}\n')) }]);
    await expect(readFolder(source, { ...ctx(), signal: c.signal })).rejects.toThrow();
  });
});
