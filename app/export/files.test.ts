// What the Export screen gathers: each group holds the very bytes its screen downloads, at its place in
// the root of BeltariaContent, and a path two groups produce differently is never written.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { extractZipEntry, indexZip } from '../../src/core/zip-read';
import type { RgbaImage } from '../../src/rules/glyphs/atlas';
import type { Pixels } from '../../src/rules/fusion/palette';
import { validate } from '../../src/rules/ores/validate';
import { PIECE_NAMES } from '../../src/rules/ranks/badge';
import type { SetFile } from '../armor/loader';
import { EMPTY_SET, type ArmorSetState } from '../armor/store';
import { exportEntriesOf } from '../armor/view';
import { commitBatch, EMPTY_BATCH, EMPTY_WORKSPACE, type LoadedIcon } from '../glyphs/workspace';
import { downloadName as oreDownloadName } from '../ores/boundary';
import { oresBytes } from '../ores/download';
import type { OreDoc } from '../ores/store';
import { INITIAL_FORM, type RankForm } from '../ranks/form';
import { downloadOf, levelEntries, rankDownload } from '../ranks/output';
import { viewOf } from '../ranks/view';
import { armorGroup, collectGroups, glyphGroup, mergeFiles, oreGroup, ORES_YML_PATH, projectZip, rankGroup, sameFiles, type ExportFile, type Group } from './files';

const enc = new TextEncoder();

function filled(w: number, h: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = 200; data[i + 3] = 255; }
  return { width: w, height: h, data };
}
const icon = (id: string, bytes = new Uint8Array([1, 2, 3])): LoadedIcon => ({ id, origin: id + '.png', bytes, image: filled(16, 16), unreadable: null });

const solid = (w: number, h: number): Pixels => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(200) });
const layer = (name: string): [string, SetFile] => [name, { bytes: enc.encode(name), image: solid(64, 32), label: name }];
const setOf = (typedId: string, files: [string, SetFile][]): ArmorSetState => ({ ...EMPTY_SET, typedId, files: new Map(files) });

const doc = (text: string | null): OreDoc => ({ text, original: text, fileName: 'ores.yml', sel: null });
const form = (edits: Partial<RankForm>) => viewOf({ ...INITIAL_FORM, ...edits });

const ef = (path: string, body: string, group: ExportFile['group'] = 'glyphs'): ExportFile => ({ group, path, entry: path, bytes: enc.encode(body) });
const groupOf = (id: Group['id'], files: ExportFile[]): Group => ({ id, title: id, files, problem: null, empty: '', download: null });

describe('glyphGroup', () => {
  it('no icon: nothing to write and no problem', () => {
    expect(glyphGroup(EMPTY_WORKSPACE, true)).toMatchObject({ files: [], problem: null });
    expect(glyphGroup(EMPTY_WORKSPACE, false)).toMatchObject({ files: [], problem: null });
  });

  it('each icon keeps its original bytes under pack-src/glyphs/<id>/texture.png, with pack-src/glyphs/chars.json', () => {
    const bytes = new Uint8Array([9, 8, 7]);
    const { workspace } = commitBatch(EMPTY_WORKSPACE, { ...EMPTY_BATCH, icons: [icon('vip', bytes), icon('mvp')] });
    const g = glyphGroup(workspace, true);
    expect(g.problem).toBeNull();
    expect(g.files.map((f) => [f.path, f.entry]).sort()).toEqual([
      ['pack-src/glyphs/chars.json', 'chars.json'],
      ['pack-src/glyphs/mvp/texture.png', 'mvp'],
      ['pack-src/glyphs/vip/texture.png', 'vip'],
    ]);
    expect(g.files.find((f) => f.entry === 'vip')?.bytes).toEqual(bytes);
    const chars = g.files.find((f) => f.entry === 'chars.json');
    expect(() => JSON.parse(new TextDecoder().decode(chars?.bytes)) as unknown).not.toThrow();
  });

  it('chars.json is offered only when the memory is the opened folder\'s, and carries the text it was built on', () => {
    const { workspace } = commitBatch(EMPTY_WORKSPACE, { ...EMPTY_BATCH, icons: [icon('vip')] });
    const notRead = glyphGroup(workspace, false);
    expect(notRead.files.map((f) => f.path)).toEqual(['pack-src/glyphs/vip/texture.png']);
    expect(notRead.problem).toBe('pack-src/glyphs/chars.json pas écrit : le dossier n’a pas été lu en entier. Relis le dossier dans l’écran Icônes pour garder les caractères des icônes déjà là.');
    expect(notRead.files.every((f) => f.base === undefined)).toBe(true);

    const read = glyphGroup(workspace, true);
    expect(read.problem).toBeNull();
    expect(read.files.find((f) => f.entry === 'chars.json')?.base).toBeNull();
    const memory = '{ "vip": { "char": "F900", "cells": 1 } }';
    const withMemory = commitBatch(workspace, { ...EMPTY_BATCH, chars: { text: memory, origin: 'chars.json' } }).workspace;
    expect(glyphGroup(withMemory, true).files.find((f) => f.entry === 'chars.json')?.base).toBe(memory);
    // The zip download is the screen's own: it holds chars.json either way.
    expect(notRead.download).not.toBeNull();
  });
});

describe('rankGroup', () => {
  it('a rank is pack-src/glyphs/<id>/texture.png holding the Grades tab\'s download', () => {
    const v = form({ mode: 'rank', rankId: 'vip' });
    const g = rankGroup(v);
    expect(g.problem).toBeNull();
    expect(g.files.map((f) => f.path)).toEqual(['pack-src/glyphs/vip/texture.png']);
    if (v.kind !== 'rank') throw new Error('rank expected');
    expect(g.files[0]?.bytes).toEqual(rankDownload(v).bytes);
  });

  it('a level is its twelve pieces, each the level zip\'s bytes', () => {
    const v = form({ mode: 'level', style: 'or' });
    if (v.kind !== 'level') throw new Error('level expected');
    const g = rankGroup(v);
    expect(g.files.map((f) => f.path)).toEqual(PIECE_NAMES.map((p) => `pack-src/glyphs/or_${p}/texture.png`));
    expect(g.files.map((f) => f.bytes)).toEqual(levelEntries(v).map((e) => e.data));
  });

  it('an id the pack refuses writes nothing and says why', () => {
    for (const rankId of ['..', 'Bad Id']) {
      const g = rankGroup(form({ mode: 'rank', rankId }));
      expect(g.files).toEqual([]);
      expect(g.problem).toContain('Écriture impossible');
    }
  });
});

describe('oreGroup', () => {
  const ok = 'alpha_ore:\n  host: oak_wood\n  name: "&aalpha"\n';

  it('no ores.yml open: nothing and no problem', () => {
    expect(oreGroup(doc(null), null)).toMatchObject({ files: [], problem: null });
  });

  it('an ores.yml the server accepts is written at src/main/resources/ores.yml with the download\'s bytes', () => {
    const res = validate(ok);
    expect(res.status).not.toBe('error');
    const g = oreGroup(doc(ok), res);
    expect(ORES_YML_PATH).toBe('src/main/resources/ores.yml');
    expect(g.files.map((f) => f.path)).toEqual([ORES_YML_PATH]);
    expect(g.files[0]?.bytes).toEqual(oresBytes(ok));
  });

  it('an ores.yml the server would refuse or read as empty is never written', () => {
    const broken = 'alpha_ore: [\n';
    expect(validate(broken).status).toBe('empty');
    expect(oreGroup(doc(broken), validate(broken))).toMatchObject({ files: [], problem: expect.stringContaining('sans minerai') as unknown });
    const refused = validate(ok);
    expect(oreGroup(doc(ok), { ...refused, status: 'error' })).toMatchObject({ files: [], problem: expect.stringContaining('refusé') as unknown });
  });
});

describe('armorGroup', () => {
  it('empty set: nothing and no problem', () => {
    expect(armorGroup(EMPTY_SET)).toMatchObject({ files: [], problem: null });
  });

  it('a complete set is its zip\'s entries under pack-src/', () => {
    const set = setOf('onyx', [layer('layer_1.png'), layer('layer_2.png')]);
    const g = armorGroup(set);
    expect(g.problem).toBeNull();
    expect(g.files.map((f) => f.path)).toEqual(exportEntriesOf(set).map((e) => 'pack-src/' + e.name));
    expect(g.files.every((f) => f.path.startsWith('pack-src/armor/onyx/') && f.entry === 'onyx')).toBe(true);
  });

  it('a set the rules refuse writes nothing and says why', () => {
    const g = armorGroup(setOf('onyx', [layer('layer_1.png')]));
    expect(g.files).toEqual([]);
    expect(g.problem).toMatch(/^Set refusé : /);
  });
});

describe('each group\'s download is its screen\'s own', () => {
  it('glyphs.zip is the Icônes tab\'s zip; texture.png and <style>.zip the Grades tab\'s; ores.yml under its safe name; <set>.zip the set\'s entries', async () => {
    const { workspace } = commitBatch(EMPTY_WORKSPACE, { ...EMPTY_BATCH, icons: [icon('vip')] });
    const g = glyphGroup(workspace, true).download?.();
    expect(g?.name).toBe('glyphs.zip');
    expect([...indexZip(g?.bytes ?? new Uint8Array()).keys()].sort()).toEqual(['glyphs/chars.json', 'glyphs/vip/texture.png']);

    const rank = form({ mode: 'rank', rankId: 'vip' });
    expect(rankGroup(rank).download?.()).toEqual(downloadOf(rank));
    const lvl = form({ mode: 'level', style: 'or' });
    expect(rankGroup(lvl).download?.().name).toBe('or.zip');
    // A bad id writes nothing, but the tab's download is still offered (it names no folder).
    expect(rankGroup(form({ mode: 'rank', rankId: '..' })).download?.().name).toBe('texture.png');

    const ok = 'alpha_ore:\n  host: oak_wood\n  name: "&aalpha"\n';
    const ore = oreGroup({ ...doc(ok), fileName: 'mes ores.yml' }, validate(ok)).download?.();
    expect(ore).toEqual({ name: oreDownloadName('mes ores.yml'), bytes: oresBytes(ok), type: 'text/yaml' });

    const set = setOf('onyx', [layer('layer_1.png'), layer('layer_2.png')]);
    const zip = armorGroup(set).download?.();
    expect(zip?.name).toBe('onyx.zip');
    const index = indexZip(zip?.bytes ?? new Uint8Array());
    const entries = exportEntriesOf(set);
    expect([...index.keys()]).toEqual(entries.map((e) => e.name));
    const first = index.get(entries[0]?.name ?? '');
    if (!first || !zip) throw new Error('missing entry');
    expect(await extractZipEntry(zip.bytes, first)).toEqual(entries[0]?.data);
  });

  it('nothing loaded: no download', () => {
    expect(glyphGroup(EMPTY_WORKSPACE, true).download).toBeNull();
    expect(oreGroup(doc(null), null).download).toBeNull();
    expect(armorGroup(EMPTY_SET).download).toBeNull();
    expect(armorGroup(setOf('onyx', [layer('layer_1.png')])).download).toBeNull();
  });
});

describe('collectGroups', () => {
  const sources = { workspace: EMPTY_WORKSPACE, charsFromFolder: true, rankForm: INITIAL_FORM, oreDoc: doc(null), oreRes: null, armorSet: EMPTY_SET };

  it('the four screens in order; the Grades form as the tab opens offers nothing (nothing was made yet)', () => {
    const groups = collectGroups(sources);
    expect(groups.map((g) => g.id)).toEqual(['glyphs', 'ranks', 'ores', 'armor']);
    expect(groups.every((g) => g.files.length === 0 && g.problem === null && g.download === null)).toBe(true);
    expect(groups[1]?.empty).toBe('Aucun grade en cours dans l’onglet Grades.');
  });

  it('an edited Grades form offers its badge', () => {
    const groups = collectGroups({ ...sources, rankForm: { ...INITIAL_FORM, rankId: 'vip' } });
    expect(groups[1]?.files.map((f) => f.path)).toEqual(['pack-src/glyphs/vip/texture.png']);
  });
});

describe('mergeFiles', () => {
  it('the same path with the same bytes is kept once; different bytes are a conflict, written by neither', () => {
    const m = mergeFiles([
      groupOf('glyphs', [ef('pack-src/glyphs/vip/texture.png', 'A'), ef('pack-src/glyphs/x/texture.png', 'X')]),
      groupOf('ranks', [ef('pack-src/glyphs/vip/texture.png', 'A', 'ranks'), ef('pack-src/glyphs/x/texture.png', 'Y', 'ranks')]),
    ]);
    expect(m.files.map((f) => f.path)).toEqual(['pack-src/glyphs/vip/texture.png']);
    expect(m.conflicts).toEqual(['pack-src/glyphs/x/texture.png']);
  });

  it('property: every path is offered at most once, and an offered path holds bytes every group agrees on', async () => {
    const pathArb = fc.constantFrom('a', 'b', 'c', 'd');
    const groupArb = fc.array(fc.tuple(pathArb, fc.constantFrom('1', '2')), { maxLength: 5 });
    await fc.assert(fc.property(fc.array(groupArb, { maxLength: 4 }), (raw) => {
      const groups = raw.map((files, i) => groupOf('glyphs', files.map(([p, b]) => ef(p, b, i % 2 === 0 ? 'glyphs' : 'ranks'))));
      const { files, conflicts } = mergeFiles(groups);
      const paths = files.map((f) => f.path);
      expect(new Set(paths).size).toBe(paths.length);
      for (const f of files) {
        expect(conflicts).not.toContain(f.path);
        for (const g of groups) for (const h of g.files) if (h.path === f.path) expect(h.bytes).toEqual(f.bytes);
      }
      const all = new Set(groups.flatMap((g) => g.files.map((f) => f.path)));
      expect(new Set([...paths, ...conflicts])).toEqual(all);
    }), { numRuns: 200 });
  });
});

describe('sameFiles and projectZip', () => {
  it('sameFiles compares paths and bytes in order', () => {
    expect(sameFiles([ef('a', '1')], [ef('a', '1')])).toBe(true);
    expect(sameFiles([ef('a', '1')], [ef('a', '2')])).toBe(false);
    expect(sameFiles([ef('a', '1')], [ef('b', '1')])).toBe(false);
    expect(sameFiles([ef('a', '1')], [])).toBe(false);
    // Same bytes built on another folder text: a comparison made for one base is not kept for the other.
    expect(sameFiles([{ ...ef('a', '1'), base: 'x' }], [{ ...ef('a', '1'), base: 'x' }])).toBe(true);
    expect(sameFiles([{ ...ef('a', '1'), base: 'x' }], [{ ...ef('a', '1'), base: null }])).toBe(false);
  });

  it('the zip lays every file out at its project path with its bytes; an empty list is refused', async () => {
    const files = [ef('pack-src/glyphs/vip/texture.png', 'png'), ef(ORES_YML_PATH, 'yml', 'ores')];
    const zip = projectZip(files);
    const index = indexZip(zip);
    expect([...index.keys()]).toEqual(files.map((f) => f.path));
    for (const f of files) {
      const entry = index.get(f.path);
      if (!entry) throw new Error('missing ' + f.path);
      expect(await extractZipEntry(zip, entry)).toEqual(f.bytes);
    }
    expect(() => projectZip([])).toThrow('Rien à télécharger.');
  });
});
