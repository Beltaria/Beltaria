import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { appendOre, rawOre, removeOre, renameOre, setOre } from '../../src/rules/ores/edit';
import { cloneRaw, setKey } from '../../src/rules/ores/form';
import { VEIN_KEYS } from '../../src/rules/ores/validate';
import { downloadName, editProblem, pathProblem, reservedIdProblem } from './boundary';

describe('downloadName', () => {
  it('keeps the name of a plain YAML file, as the old page did', () => {
    expect(downloadName('ores.yml')).toBe('ores.yml');
    expect(downloadName('ores.yaml')).toBe('ores.yaml');
    expect(downloadName('mes-minerais_2 (copie).yml')).toBe('mes-minerais_2 (copie).yml');
  });

  it('falls back to ores.yml for a name that is not a safe file name', () => {
    for (const bad of ['', '..yml', '.yml', 'a/b.yml', 'a\\b.yml', 'con.yml', 'NUL.yaml', 'x.yml.exe', 'notes.txt', 'a\u0000.yml', 'a:b.yml', '<b>.yml', ' lead.yml', 'trail .yml', 'x'.repeat(200) + '.yml']) {
      expect(downloadName(bad), bad).toBe('ores.yml');
    }
  });

  it('only ever returns a safe name', async () => {
    await fc.assert(fc.property(fc.string({ unit: 'binary' }), (s) => {
      const n = downloadName(s);
      return n === 'ores.yml' || (n === s && /^[A-Za-z0-9_][A-Za-z0-9 _.()-]*\.ya?ml$/i.test(n) && !n.includes('..'));
    }));
  });
});

describe('reservedIdProblem', () => {
  it('refuses ids that name a special folder or a Windows device', () => {
    for (const id of ['.', '..', 'con', 'prn', 'aux', 'nul', 'com1', 'com9', 'lpt1', 'lpt9', 'CON']) {
      expect(reservedIdProblem(id), id).not.toBeNull();
    }
  });

  it('accepts ordinary ids', () => {
    for (const id of ['ruby', 'console', 'com', 'lpt10', 'nul_ore', 'a-b', 'nouveau_minerai']) {
      expect(reservedIdProblem(id), id).toBeNull();
    }
  });
});

describe('pathProblem', () => {
  it('refuses entry names that climb out or are absolute', () => {
    for (const p of ['../ores.yml', 'a/../../ores.yml', '/ores.yml', 'a\\ores.yml', '']) expect(pathProblem(p), p).not.toBeNull();
  });

  it('accepts relative names', () => {
    for (const p of ['ores.yml', 'pack/ores/oak_wood/texture.png', 'BeltariaContent/pack/pack.json']) expect(pathProblem(p), p).toBeNull();
  });
});

describe('editProblem', () => {
  // An anchored block list at the same indent as its key ("worlds: &w" then "- world") is valid
  // YAML, but the line edit inserts new keys between the key and its items: the file no longer
  // reads back. (Without the anchor, the line index places such a list under its key.)
  const SAME_INDENT_LIST = 'gem:\n  host: oak_wood\n  worlds: &w\n  - world\n';

  it('refuses an edit whose text would not read back to the intended values', () => {
    const raw = cloneRaw(rawOre(SAME_INDENT_LIST, 'gem')) as Record<string, unknown>;
    const want = setKey(raw, 'vein-size', 4, VEIN_KEYS);
    const after = setOre(SAME_INDENT_LIST, 'gem', want);
    expect(rawOre(after, 'gem')).toBeNull();
    expect(editProblem(SAME_INDENT_LIST, after, { kind: 'set', id: 'gem', raw: want })).toMatch(/ne se relirait pas/);
  });

  it('refuses an edit that changes another entry', () => {
    const before = 'a:\n  host: oak_wood\nb:\n  host: birch_wood\n';
    const after = 'a:\n  host: oak_wood\n  vein-size: 4\nb:\n  host: jungle_wood\n';
    expect(editProblem(before, after, { kind: 'set', id: 'a', raw: { host: 'oak_wood', 'vein-size': 4 } })).toMatch(/b/);
  });

  it('accepts what the line edits write for ordinary entries', async () => {
    const base = 'a:\n  host: oak_wood # hôte\n  name: "&aA"\n  worlds:\n    world: {}\nb:\n  host: birch_wood\n';
    await fc.assert(fc.property(fc.string({ unit: 'binary' }), fc.constantFrom('name', 'tool', 'worlds'), (s, key) => {
      const raw = cloneRaw(rawOre(base, 'a')) as Record<string, unknown>;
      const value = key === 'worlds' ? { [s || 'w']: {} } : s || undefined;
      const want = setKey(raw, key, value);
      return editProblem(base, setOre(base, 'a', want), { kind: 'set', id: 'a', raw: want }) === null;
    }));
    expect(editProblem(base, removeOre(base, 'a'), { kind: 'remove', id: 'a' })).toBeNull();
    expect(editProblem(base, renameOre(base, 'a', 'c'), { kind: 'rename', id: 'a', to: 'c' })).toBeNull();
    expect(editProblem(base, appendOre(base, 'z', { host: 'smooth_stone' }), { kind: 'set', id: 'z', raw: { host: 'smooth_stone' } })).toBeNull();
  });

  it('says nothing when the text before the edit did not read either', () => {
    const broken = 'a:\n\thost: oak_wood\n';
    expect(editProblem(broken, appendOre(broken, 'z', {}), { kind: 'set', id: 'z', raw: {} })).toBeNull();
  });
});
