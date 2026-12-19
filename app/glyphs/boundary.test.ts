// The three defects closed at the screen boundary, each pinned by a test written before its fix:
// ids made only of dots, memory-file keys that would break the rewritten JSON, and one id from two sources.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { indexZip } from '../../src/core/zip-read';
import { assemble } from '../../src/rules/glyphs/assemble';
import type { RgbaImage } from '../../src/rules/glyphs/atlas';
import { buildExportZip, exportEntries } from './export';
import { commitBatch, EMPTY_BATCH, EMPTY_WORKSPACE, assembleInput, type LoadedBatch, type LoadedIcon, type Workspace } from './workspace';

function filled(w: number, h: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = 200; data[i + 3] = 255; }
  return { width: w, height: h, data };
}

const icon = (id: string, origin = id + '.png', bytes = new Uint8Array([1, 2, 3])): LoadedIcon =>
  ({ id, origin, bytes, image: filled(16, 16), unreadable: null });

const batch = (part: Partial<LoadedBatch>): LoadedBatch => ({ ...EMPTY_BATCH, ...part });

const load = (ws: Workspace, part: Partial<LoadedBatch>) => commitBatch(ws, batch(part));

describe('boundary: an id made only of dots is refused before the assembly and the export', () => {
  for (const id of ['.', '..', '...']) {
    it(`"${id}" is set aside with a French reason, never exported`, () => {
      const { workspace, summary } = load(EMPTY_WORKSPACE, { icons: [icon('vip'), icon(id)] });
      expect(workspace.icons.map((e) => e.id)).toEqual(['vip']);
      expect(workspace.refused.map((e) => [e.id, e.reason])).toEqual([[id, 'dots']]);
      expect(workspace.refused[0]?.message).toContain('seulement de points');
      expect(summary.refused.map((e) => e.id)).toEqual([id]);
      const result = assemble(assembleInput(workspace));
      const names = exportEntries(workspace, result, true).map((e) => e.name);
      expect(names).toEqual(['glyphs/vip/texture.png', 'glyphs/chars.json']);
      expect(() => buildExportZip(workspace, result, true)).not.toThrow();
    });
  }

  it('a folder without texture named only of dots is not kept', () => {
    const { workspace, summary } = load(EMPTY_WORKSPACE, { folders: [{ id: '..', origin: 'x.zip' }] });
    expect([...workspace.folders.keys()]).toEqual([]);
    expect(summary.problems.join(' ')).toContain('seulement de points');
  });
});

describe('boundary: a chars.json key that would break the rewritten file is refused', () => {
  const keys = ['a"b', 'a\\b', 'a\u0001b', 'tab\there', 'nl\nx'];
  for (const key of keys) {
    it(`key ${JSON.stringify(key)}: the file is refused, the written chars.json stays valid JSON`, () => {
      const text = JSON.stringify({ [key]: { char: 'F900', cells: 1 } });
      const { workspace, summary } = load(EMPTY_WORKSPACE, { icons: [icon('vip')], chars: { text, origin: 'chars.json' } });
      expect(workspace.charsJson).toBeNull();
      expect(workspace.charsRefusal).toContain('refusé');
      expect(summary.charsRefused).not.toBeNull();
      const result = assemble(assembleInput(workspace));
      expect(result.charsOut).not.toBeNull();
      expect(() => { JSON.parse(result.charsOut ?? ''); }).not.toThrow();
      const zip = buildExportZip(workspace, result, true);
      expect([...indexZip(zip).keys()]).toContain('glyphs/chars.json');
    });
  }

  it('a refused file leaves the previously loaded one in place', () => {
    const good = { text: '{ "vip": { "char": "F905", "cells": 1 } }', origin: 'bon.json' };
    const first = load(EMPTY_WORKSPACE, { icons: [icon('vip')], chars: good }).workspace;
    const { workspace } = load(first, { chars: { text: '{ "x\\"y": { "char": "F900", "cells": 1 } }', origin: 'mauvais.json' } });
    expect(workspace.charsJson).toEqual(good);
    expect(workspace.charsRefusal).toContain('mauvais.json');
    // The message says which file is still used, and does not claim the characters go without one.
    expect(workspace.charsRefusal).toContain('Le chars.json chargé avant (bon.json) reste celui utilisé.');
    expect(workspace.charsRefusal).not.toContain('calculés sans ce fichier');
  });

  it('a refused file with none loaded before says the characters are computed without it', () => {
    const { workspace } = load(EMPTY_WORKSPACE, { chars: { text: '{ "x\\"y": { "char": "F900", "cells": 1 } }', origin: 'mauvais.json' } });
    expect(workspace.charsRefusal).toContain('Les caractères sont calculés sans ce fichier.');
    expect(workspace.charsRefusal).not.toContain('reste celui utilisé');
  });

  it('property: whatever the keys, the memory file the screen shows is valid JSON', async () => {
    const unit = fc.constantFrom('a', 'b', '_', '"', '\\', '\n', '\u0000', '\u001f', 'é');
    const keys = fc.uniqueArray(fc.string({ unit, minLength: 1, maxLength: 5 }), { maxLength: 6 });
    await fc.assert(fc.property(keys, (list) => {
      const memory: Record<string, unknown> = {};
      list.forEach((k, i) => { memory[k] = { char: (0xf905 + 2 * i).toString(16).toUpperCase(), cells: 1 }; });
      const { workspace } = load(EMPTY_WORKSPACE, { icons: [icon('vip')], chars: { text: JSON.stringify(memory), origin: 'c.json' } });
      const out = assemble(assembleInput(workspace)).charsOut;
      if (out !== null) JSON.parse(out);
    }));
  });
});

describe('boundary: one id from two sources is reported, not silently replaced', () => {
  it('inside one batch: the first is kept, the second is set aside naming both sources', () => {
    const first = new Uint8Array([1]);
    const second = new Uint8Array([2]);
    const { workspace, summary } = load(EMPTY_WORKSPACE, {
      icons: [icon('grade_vip', 'Grade VIP.png', first), icon('grade_vip', 'grade_vip.png', second)],
    });
    expect(workspace.icons.map((e) => [e.id, e.origin])).toEqual([['grade_vip', 'Grade VIP.png']]);
    expect(workspace.icons[0]?.bytes).toBe(first);
    expect(workspace.refused.map((e) => [e.id, e.reason, e.origin])).toEqual([['grade_vip', 'duplicate', 'grade_vip.png']]);
    expect(workspace.refused[0]?.message).toContain('Grade VIP.png');
    expect(workspace.refused[0]?.message).toContain('grade_vip.png');
    expect(summary.refused).toHaveLength(1);
  });

  it('across loads: an icon already there stays; the newcomer waits beside it', () => {
    const ws = load(EMPTY_WORKSPACE, { icons: [icon('vip', 'pack')] }).workspace;
    const { workspace } = load(ws, { icons: [icon('vip', 'vip.png')] });
    expect(workspace.icons.map((e) => e.origin)).toEqual(['pack']);
    expect(workspace.refused.map((e) => e.origin)).toEqual(['vip.png']);
  });
});
