import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CONTENT_TYPES, type ContentFolder } from './layout';
import { indexPack, type IndexProgress } from './pack-index';
import { PROJECT_BASE, reordered, treeSource } from './testing';
import type { PackSource } from './source';

const noPause = (): Promise<void> => Promise.resolve();
const index = (source: PackSource) => indexPack(source, { pause: noPause });
const countOf = async (paths: readonly string[], folder: ContentFolder): Promise<number> =>
  (await index(treeSource([...PROJECT_BASE, ...paths]))).counts[folder];
const p = (rest: string): string => `pack-src/${rest}`;

describe('counting rules, one content type at a time', () => {
  it('items: a folder with texture.png or bow_standby.png', async () => {
    expect(
      await countOf(
        [
          p('items/sword/texture.png'),
          p('items/staff/texture.png'), p('items/staff/model.json'),
          p('items/bow/bow_standby.png'), p('items/bow/bow_pulling_0.png'),
          p('items/anim/texture.png'), p('items/anim/texture.png.mcmeta'), p('items/anim/texture_1.png'),
          p('items/empty/'),
          p('items/model_only/model.json'),
          p('items/stray.png'),
          p('items/nested/deeper/texture.png'),
        ],
        'items',
      ),
    ).toBe(4);
  });

  it('armor: a folder with layer_1.png or layer.png', async () => {
    expect(
      await countOf(
        [
          p('armor/a/layer_1.png'), p('armor/a/layer_2.png'), p('armor/a/helmet.png'),
          p('armor/b/layer.png'),
          p('armor/icons_only/helmet.png'),
          p('armor/only_2/layer_2.png'),
          p('armor/notes.txt'),
        ],
        'armor',
      ),
    ).toBe(2);
  });

  it.each(['wings', 'auras', 'motes', 'blocks'] as const)('%s: a folder with model.json', async (folder) => {
    expect(
      await countOf(
        [
          p(`${folder}/a/model.json`), p(`${folder}/a/texture.png`),
          p(`${folder}/b/model.json`), p(`${folder}/b/texture_1.png.mcmeta`), p(`${folder}/b/icon.png`),
          p(`${folder}/texture_only/texture.png`),
          p(`${folder}/empty/`),
          p(`${folder}/model.json`),
          p(`${folder}/c/sub/model.json`),
        ],
        folder,
      ),
    ).toBe(2);
  });

  it('ores: a host folder with texture.png or texture_1.png', async () => {
    expect(
      await countOf(
        [
          p('ores/smooth_stone/texture_1.png'), p('ores/smooth_stone/texture_2.png'), p('ores/smooth_stone/texture_1_e.png'),
          p('ores/jungle_wood/texture.png'), p('ores/jungle_wood/texture.png.mcmeta'),
          p('ores/glow_only/texture_e.png'),
          p('ores/second_face_only/texture_2.png'),
        ],
        'ores',
      ),
    ).toBe(2);
  });

  it('glyphs: a folder with texture.png; chars.json and stray files do not count', async () => {
    expect(
      await countOf(
        [p('glyphs/chars.json'), p('glyphs/vip/texture.png'), p('glyphs/vip/test.png'), p('glyphs/draft/test.png'), p('glyphs/mvp/texture.png')],
        'glyphs',
      ),
    ).toBe(2);
  });

  it('monsters: a folder <model> holding <model>.bbmodel; models.yml does not count', async () => {
    expect(
      await countOf(
        [
          p('monsters/models.yml'),
          p('monsters/gob/gob.bbmodel'), p('monsters/gob/gob_e.png'),
          p('monsters/boss/boss.bbmodel'),
          p('monsters/misnamed/other.bbmodel'),
          p('monsters/texture_only/texture_only_e.png'),
        ],
        'monsters',
      ),
    ).toBe(2);
  });

  it('sounds: each .ogg file in a folder of sounds/', async () => {
    expect(
      await countOf(
        [
          p('sounds/gob/attack.ogg'), p('sounds/gob/death.ogg'), p('sounds/gob/readme.txt'),
          p('sounds/boss/roar.ogg'),
          p('sounds/empty/'),
          p('sounds/top_level.ogg'),
          p('sounds/boss/deep/hidden.ogg'),
        ],
        'sounds',
      ),
    ).toBe(3);
  });
});

describe('indexPack', () => {
  it('counts 0 everywhere and reports every content folder missing on a bare project', async () => {
    const result = await index(treeSource([...PROJECT_BASE]));
    expect(Object.values(result.counts).every((n) => n === 0)).toBe(true);
    expect(result.missingFolders).toEqual(CONTENT_TYPES.map((t) => t.folder));
    expect(result.missingFiles).toEqual([]);
  });

  it('reports each missing yml file, and an empty content folder as present', async () => {
    const result = await index(treeSource(['pack-src/pack.json', 'src/main/resources/items.yml', p('items/'), p('sounds/')]));
    expect(result.missingFiles).toEqual(['src/main/resources/config.yml', 'src/main/resources/lang.yml', 'src/main/resources/ores.yml']);
    expect(result.missingFolders).not.toContain('items');
    expect(result.missingFolders).not.toContain('sounds');
    expect(result.missingFolders).toContain('wings');
  });

  it('reads only pack-src content folders, their direct subfolders and the yml paths', async () => {
    const asked: string[] = [];
    const base = treeSource([...PROJECT_BASE, p('items/a/texture.png'), p('items/a/deep/x/texture.png'), p('assets/minecraft/x.png')]);
    const spy: PackSource = {
      name: base.name,
      list: (path) => { asked.push(`list ${path}`); return base.list(path); },
      readFile: (path) => { asked.push(`read ${path}`); return base.readFile(path); },
      exists: (path) => { asked.push(`exists ${path}`); return base.exists(path); },
      checkRoot: () => { asked.push('checkRoot'); return base.checkRoot(); },
    };
    await index(spy);
    const allowed = /^(exists src\/main\/resources\/\w+\.yml|list pack-src\/\w+|list pack-src\/\w+\/[^/]+)$/;
    expect(asked.filter((a) => !allowed.test(a))).toEqual([]);
    expect(asked).not.toContain('list pack-src/items/a/deep');
    expect(asked).not.toContain('list pack-src/assets');
    expect(asked.some((a) => a.startsWith('read'))).toBe(false);
  });

  it('reports progress up to the total of entry folders, and pauses every step', async () => {
    const paths = Array.from({ length: 70 }, (_, i) => p(`items/i${String(i)}/texture.png`));
    const seen: IndexProgress[] = [];
    let pauses = 0;
    await indexPack(treeSource([...PROJECT_BASE, ...paths]), {
      step: 32,
      pause: () => { pauses++; return Promise.resolve(); },
      onProgress: (pr) => seen.push(pr),
    });
    expect(seen[0]).toEqual({ done: 0, total: 70 });
    expect(seen.at(-1)).toEqual({ done: 70, total: 70 });
    expect(seen.map((s) => s.done)).toEqual([0, 32, 64, 70]);
    expect(pauses).toBe(2);
  });

  it('stops with the abort reason when its signal is aborted', async () => {
    const controller = new AbortController();
    const paths = Array.from({ length: 10 }, (_, i) => p(`items/i${String(i)}/texture.png`));
    const run = indexPack(treeSource([...PROJECT_BASE, ...paths]), {
      signal: controller.signal,
      step: 1,
      pause: () => { controller.abort(new Error('stop')); return Promise.resolve(); },
    });
    await expect(run).rejects.toThrow('stop');
  });

  it('gives the same result whatever the listing order (property)', async () => {
    const folders = CONTENT_TYPES.map((t) => t.folder);
    const files = ['texture.png', 'bow_standby.png', 'layer_1.png', 'layer.png', 'model.json', 'texture_1.png', 'x.bbmodel', 'a.ogg', 'b.ogg', 'junk.txt'];
    const pathArb = fc.tuple(fc.constantFrom(...folders), fc.constantFrom('x', 'y', 'z', 'w'), fc.constantFrom(...files))
      .map(([folder, dir, f]) => p(`${folder}/${dir}/${f}`));
    await fc.assert(
      fc.property(fc.uniqueArray(pathArb, { maxLength: 40 }), fc.integer(), async (paths, seed) => {
        const tree = treeSource([...PROJECT_BASE, ...paths]);
        const shuffle = <T,>(items: readonly T[]): T[] => {
          const out = [...items];
          let s = seed;
          for (let i = out.length - 1; i > 0; i--) {
            s = (s * 1103515245 + 12345) | 0;
            const j = Math.abs(s) % (i + 1);
            [out[i], out[j]] = [out[j] as T, out[i] as T];
          }
          return out;
        };
        expect(await index(reordered(tree, shuffle))).toEqual(await index(tree));
        expect(await index(reordered(tree, (items) => [...items].reverse()))).toEqual(await index(tree));
      }),
      { numRuns: 100 },
    );
  });
});
