import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { ZipError } from '../core/zip-error';
import { writeZip } from '../core/zip-write';
import { createMemorySource, sourceFromFolderFiles, sourceFromZip, type ImportedFile } from './memory-source';
import { PackError, parseRelativePath } from './source';
import { treeSource } from './testing';

const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const decode = (b: Uint8Array): string => new TextDecoder().decode(b);
const file = (path: string, content = path): ImportedFile => ({ path, read: () => Promise.resolve(text(content)) });
const names = async (source: { list: (p: string) => Promise<readonly { name: string; kind: string }[] | undefined> }, path: string) =>
  (await source.list(path))?.map((e) => `${e.name}:${e.kind}`).sort();

function expectPackError(run: () => unknown, code: string, message: RegExp): void {
  let caught: unknown;
  try {
    run();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(PackError);
  expect((caught as PackError).code).toBe(code);
  expect((caught as PackError).message).toMatch(message);
}

describe('parseRelativePath', () => {
  it('splits a safe path and drops empty and "." segments', () => {
    expect(parseRelativePath('pack-src/items/a/texture.png')).toEqual(['pack-src', 'items', 'a', 'texture.png']);
    expect(parseRelativePath('pack-src/items/')).toEqual(['pack-src', 'items']);
    expect(parseRelativePath('a//./b')).toEqual(['a', 'b']);
  });

  it.each(['/pack-src/pack.json', '../pack-src/pack.json', 'pack-src/../../x', 'pack-src\\pack.json', ''])(
    'refuses %j with a contextual PackError',
    (path) => {
      expectPackError(() => parseRelativePath(path), 'bad-path', /Refused path/);
    },
  );
});

describe('createMemorySource', () => {
  const source = treeSource([
    'pack-src/pack.json',
    'pack-src/items/sword/texture.png',
    'pack-src/items/empty/',
    'src/main/resources/items.yml',
    'src/main/resources/plugin.yml',
    '.git/HEAD',
    'build/out.zip',
    'README.md',
  ]);

  it('lists directories and files, and says undefined for what is not a directory', async () => {
    expect(await names(source, '')).toEqual(['pack-src:directory', 'src:directory']);
    expect(await names(source, 'pack-src/items')).toEqual(['empty:directory', 'sword:directory']);
    expect(await names(source, 'pack-src/items/empty')).toEqual([]);
    expect(await source.list('pack-src/pack.json')).toBeUndefined();
    expect(await source.list('nope')).toBeUndefined();
  });

  it('keeps only pack-src and the four yml files: never .git, build output or other files', async () => {
    expect(await source.exists('src/main/resources/items.yml')).toBe(true);
    expect(await source.exists('src/main/resources/plugin.yml')).toBe(false);
    expect(await source.exists('.git/HEAD')).toBe(false);
    expect(await source.exists('.git')).toBe(false);
    expect(await source.exists('build')).toBe(false);
    expect(await source.exists('README.md')).toBe(false);
  });

  it('reads files lazily, and refuses to read a missing file or a directory', async () => {
    let reads = 0;
    const lazy = createMemorySource('x', [{ path: 'pack-src/pack.json', read: () => { reads++; return Promise.resolve(text('{}')); } }]);
    expect(reads).toBe(0);
    expect(decode(await lazy.readFile('pack-src/pack.json'))).toBe('{}');
    expect(reads).toBe(1);
    await expect(lazy.readFile('pack-src')).rejects.toThrow(PackError);
    await expect(lazy.readFile('pack-src/missing.json')).rejects.toThrow(/No such file.*pack-src\/missing\.json/);
  });

  it('refuses the whole import on one bad path, even outside the kept paths', () => {
    expectPackError(() => createMemorySource('x', [file('pack-src/pack.json'), file('.git/../../evil')]), 'bad-path', /"\.\." segment.*evil/);
    expectPackError(() => createMemorySource('x', [file('/abs/pack-src/pack.json')]), 'bad-path', /start with "\/"/);
    expectPackError(() => createMemorySource('x', [file('pack-src\\pack.json')]), 'bad-path', /backslash/);
  });

  it('refuses two entries at one path, and a file where a folder is', () => {
    expectPackError(() => createMemorySource('x', [file('pack-src/a'), file('pack-src/a')]), 'bad-path', /share this path/);
    expectPackError(() => createMemorySource('x', [file('pack-src/a'), file('pack-src/a/b')]), 'bad-path', /file and a folder/);
    expectPackError(() => createMemorySource('x', [file('pack-src/a/b'), file('pack-src/a')]), 'bad-path', /share this path/);
  });
});

describe('sourceFromFolderFiles', () => {
  it('names the source after the picked folder and strips it from the paths', async () => {
    const source = sourceFromFolderFiles([file('MyPack/pack-src/pack.json', '{"a":1}'), file('MyPack/.git/config')]);
    expect(source.name).toBe('MyPack');
    expect(decode(await source.readFile('pack-src/pack.json'))).toBe('{"a":1}');
    expect(await source.exists('.git')).toBe(false);
  });

  it('keeps a top-level pack.json, so a picked pack-src can be told apart', async () => {
    const source = sourceFromFolderFiles([file('pack-src/pack.json'), file('pack-src/items/a/texture.png')]);
    expect(source.name).toBe('pack-src');
    expect(await source.exists('pack.json')).toBe(true);
    expect(await source.exists('items')).toBe(false);
  });

  it('refuses an empty list, a path outside the folder and a bad path', () => {
    expectPackError(() => sourceFromFolderFiles([]), 'unreadable', /empty/);
    expectPackError(() => sourceFromFolderFiles([file('A/pack-src/pack.json'), file('B/x')]), 'bad-path', /outside the folder "A"/);
    expectPackError(() => sourceFromFolderFiles([file('A/pack-src/pack.json'), file('A/../x')]), 'bad-path', /"\.\."/);
  });
});

describe('sourceFromZip', () => {
  it('reads a zip holding the project at its top level, named after the zip', async () => {
    const zip = writeZip([
      { name: 'pack-src/pack.json', data: text('{}') },
      { name: 'pack-src/items/a/texture.png', data: text('png') },
      { name: '.git/HEAD', data: text('ref') },
    ]);
    const source = sourceFromZip('export.ZIP', zip);
    expect(source.name).toBe('export');
    expect(decode(await source.readFile('pack-src/items/a/texture.png'))).toBe('png');
    expect(await source.exists('.git')).toBe(false);
  });

  it('strips one single top folder (a zipped project folder), with or without directory entries', async () => {
    const zip = zipSync({ 'BeltariaContent/': new Uint8Array(0), 'BeltariaContent/pack-src/pack.json': text('{}'), 'BeltariaContent/pack-src/items/': new Uint8Array(0) });
    const source = sourceFromZip('x.zip', zip);
    expect(source.name).toBe('BeltariaContent');
    expect(await source.exists('pack-src/pack.json')).toBe(true);
    expect(await names(source, 'pack-src/items')).toEqual([]);
  });

  it('refuses a zip with a "../" entry name, before keeping anything', () => {
    const zip = zipSync({ 'pack-src/pack.json': text('{}'), '../evil.txt': text('x') });
    expectPackError(() => sourceFromZip('x.zip', zip), 'bad-path', /"\.\." segment.*\.\.\/evil\.txt/);
  });

  it('throws ZipError on a truncated zip', () => {
    const zip = writeZip([{ name: 'pack-src/pack.json', data: text('{}') }]);
    expect(() => sourceFromZip('x.zip', zip.subarray(0, zip.length - 10))).toThrow(ZipError);
  });

  it('reports a corrupt entry when it is read, as a ZipError', async () => {
    const zip = writeZip([{ name: 'pack-src/pack.json', data: text('{}') }]).slice();
    const at = 30 + 'pack-src/pack.json'.length;
    zip[at] = (zip[at] ?? 0) ^ 0xff;
    const source = sourceFromZip('x.zip', zip);
    await expect(source.readFile('pack-src/pack.json')).rejects.toThrow(ZipError);
  });
});
