import { describe, expect, it } from 'vitest';
import { PACK } from '../../src/rules/testing/item-fixtures';
import { firstEntry, indexFiles, offeredFiles, type FileMap, type LoadedFile } from './files';

const enc = new TextEncoder();
const file = (path: string, text = ''): [string, LoadedFile] => [path, { path, size: text.length, read: () => Promise.resolve(enc.encode(text)) }];
const live = (): AbortSignal => new AbortController().signal;

describe('indexFiles', () => {
  it('reads pack.json byte for byte and lists its entries', async () => {
    const files: FileMap = new Map([file('pack-src/pack.json', PACK), file('pack-src/wings/test_wings/model.json', '{}'), file('pack-src/wings/test_wings/texture.png')]);
    const ix = await indexFiles(files, live());
    expect(ix.packPath).toBe('pack-src/pack.json');
    expect(ix.packText).toBe(PACK);
    expect(ix.packProblem).toBeNull();
    expect(ix.entries.map((e) => e.key)).toEqual(expect.arrayContaining(['wings/test_wings', 'wings/other_wings', 'items/flat_sword', 'items/temoin']));
    expect(firstEntry(ix.entries)?.key).toBe('wings/test_wings');
  });

  it('refuses pack.json with comments (strict JSON) and lists no declared entry', async () => {
    const ix = await indexFiles(new Map([file('pack-src/pack.json', '{\n  // note\n  "wings": { "a": {} }\n}\n')]), live());
    expect(ix.pack).toBeNull();
    expect(ix.packProblem).not.toBeNull();
    expect(ix.entries).toEqual([]);
  });

  it('refuses dot-only ids before any path or file name is built from them', async () => {
    const pack = JSON.stringify({ folders: { wings: 'x' }, wings: { '..': {}, '.': {}, ok_wings: {} } });
    const ix = await indexFiles(new Map([file('pack-src/pack.json', pack)]), live());
    expect(ix.entries.map((e) => e.id)).toEqual(['ok_wings']);
    expect(ix.refused.map((r) => r.key).sort()).toEqual(['wings/.', 'wings/..']);
    expect(ix.refused[0]?.text).toContain('refusé');
  });

  it('stops at its checkpoint once a newer load aborted it', async () => {
    const ctl = new AbortController();
    const files: FileMap = new Map([['pack-src/pack.json', { path: 'pack-src/pack.json', size: 0, read: () => { ctl.abort(); return Promise.resolve(enc.encode(PACK)); } }]]);
    await expect(indexFiles(files, ctl.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('offeredFiles', () => {
  it('normalises paths and lets later files win', async () => {
    const m = await offeredFiles([
      { name: 'pack.json', path: 'pack-src\\pack.json', read: () => Promise.resolve(enc.encode('1')) },
      { name: 'pack.json', path: 'pack-src/pack.json', read: () => Promise.resolve(enc.encode('2')) },
    ], live());
    expect([...m.keys()]).toEqual(['pack-src/pack.json']);
    expect(new TextDecoder().decode(await m.get('pack-src/pack.json')?.read())).toBe('2');
  });
});
