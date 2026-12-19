// Unit tests of the armour set rules on their own: happy path, edges, errors, hostile input.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  ArmorExportError, armorExportEntries, armorSummaryText, exportButtonLabel, fallbackSetId, iconLine, locateArmorSet, normalisePath, NOTHING_LOADED,
  otherSetsText, slotStatusText, uploadRejectionText, validateArmorSet, validLayerSize, zipFileEntries, type ArmorInput,
} from './armor-set';

const input = (setId: string, files: string[], extra: Partial<ArmorInput> = {}): ArmorInput => ({ setId, files, itemIcons: [], sizes: new Map(), ...extra });
const codes = (i: ArmorInput): string[] => validateArmorSet(i).messages.map((m) => m.code);

describe('validateArmorSet', () => {
  it('spec cases', () => {
    expect(validateArmorSet(input('ruby', ['helmet.png'])).errors).toEqual(['pack.json : armor.ruby : aucune couche layer.png dans armor/ruby']);
    expect(validateArmorSet(input('ruby', ['layer.png.mcmeta'])).errors[0]).toContain('layer_1.png absente');
    expect(validateArmorSet(input('ruby', ['layer_2.png'])).ok).toBe(false);
    const three = validateArmorSet(input('ruby', ['layer_1.png', 'layer_2.png', 'layer_3.png']));
    expect(three.ok).toBe(true);
    expect(three.messages.map((m) => m.text)).toContain('layer_3.png : copiée dans le pack mais citée par aucune couche.');
    expect(codes(input('Ruby Set', ['layer.png']))).toContain('set-id-invalid');
    expect(codes(input('', ['layer.png']))).toContain('set-id-missing');
    expect(codes(input('onyx', ['layer_one.png', 'layer_2.png']))).toContain('layer-name');
    expect(validateArmorSet(input('a', ['layer_1.png'])).errors[0]).toContain('layer_2.png absente');
    const mixed = validateArmorSet(input('a', ['layer_1.png', 'layer.png']));
    expect(mixed.layers).toEqual(['layer_1.png', 'layer.png']);
    expect(mixed.messages.map((m) => m.text)).toContain('Couche 1 : layer_1.png · couche 2 : layer.png.');
    expect(validateArmorSet(input('a', ['layer.png'])).layers).toEqual(['layer.png', 'layer.png']);
  });

  it('sizes, ignored files and icons', () => {
    const r = validateArmorSet(input('a', ['layer.png', 'helmet.png', 'notes.txt'], { itemIcons: ['boots', 'helmet'], sizes: new Map([['layer.png', [64, 64]]]) }));
    expect(r.messages.map((m) => m.code)).toEqual(['layer-shared', 'layer-size', 'file-ignored']);
    expect(r.ok).toBe(true);
    expect(r.icons).toEqual({ helmet: 'armor', chestplate: null, leggings: null, boots: 'items' });
    expect([validLayerSize(64, 32), validLayerSize(128, 64), validLayerSize(96, 48), validLayerSize(64, 64), validLayerSize(0, 0)]).toEqual([true, true, false, false, true]);
  });

  it('hostile names never throw, never leak', async () => {
    const name = fc.oneof(fc.string({ maxLength: 12 }), fc.constantFrom('__proto__', 'constructor', 'layer_99999999999999999999.png', 'layer.png.mcmeta.png'));
    await fc.assert(fc.property(fc.string({ maxLength: 8 }), fc.array(name, { maxLength: 8 }), (id, files) => {
      const r = validateArmorSet(input(id, files));
      for (const m of r.messages) expect(m.text).not.toMatch(/\.java|\/content|plugins\//);
      expect(r.ok).toBe(r.errors.length === 0);
      expect(r.ok || r.layers === null || r.errors.length > 0).toBe(true);
    }), { numRuns: 300 });
  });
});

describe('locateArmorSet', () => {
  it('pack tree, set folder and loose files', () => {
    const tree = locateArmorSet(['pack-src/armor/zeus/layer.png', 'pack-src\\armor\\adamant\\layer_1.png', 'pack-src/items/adamant_leggings/texture.png', 'pack-src/items/adamant_x/texture.png'], '');
    expect(tree.setId).toBe('adamant');
    expect([...tree.files]).toEqual([['layer_1.png', 'pack-src/armor/adamant/layer_1.png']]);
    expect([...tree.itemIcons]).toEqual([['leggings', 'pack-src/items/adamant_leggings/texture.png']]);
    expect(tree.otherSets).toEqual(['zeus']);
    expect(locateArmorSet(['adamant/layer_1.png', 'adamant/helmet.png'], '').setId).toBe('adamant');
    expect(locateArmorSet(['layer.png'], 'mon_set').setId).toBe('mon_set');
    expect(locateArmorSet([], 'x')).toEqual({ setId: 'x', files: new Map(), itemIcons: new Map(), otherSets: [] });
    expect(normalisePath('a\\\\b//c/')).toBe('a/b/c');
  });
});

describe('screen texts', () => {
  it('slots, rejections, icons, summary', () => {
    expect(slotStatusText('1', { layer1: 'a.png' })).toBe('✅ a.png');
    expect(slotStatusText('2', { shared: 's.png' })).toBe('✅ s.png (layer.png, sert aux deux couches)');
    expect(slotStatusText('both', {})).toBe('Aucun fichier');
    expect(uploadRejectionText('x.png', null)).toBe('❌ x.png : image illisible');
    expect(uploadRejectionText('x.png', { width: 64, height: 64 })).toContain('attendu 64x32 ou un multiple');
    expect(iconLine('ruby', 'helmet', 'armor')).toBe('✅ helmet.png (casque) → règle ruby_helmet');
    expect(iconLine('ruby', 'boots', 'items')).toBe('✅ items/ruby_boots/texture.png (bottes)');
    expect(iconLine('ruby', 'leggings', null)).toContain('vanilla');
    expect(armorSummaryText('a', [{ level: 'error' }]).state).toBe('error');
    expect(armorSummaryText('a', [{ level: 'warn' }]).state).toBe('warn');
    expect(armorSummaryText('a', [{ level: 'ok' }])).toEqual({ state: 'ok', text: '✅ armor/a/ prêt pour BeltariaContent.' });
    expect(NOTHING_LOADED).toBe('Importez des couches ou un set.');
    expect(exportButtonLabel('')).toBe('⬇ Zip armor/<set>/');
    expect(fallbackSetId('Sanguin.ZIP', 'typed')).toBe('sanguin');
    expect(fallbackSetId(undefined, 'typed')).toBe('typed');
    expect(otherSetsText([])).toBeNull();
    expect(otherSetsText(['b', 'c'])).toBe('Un set à la fois : b, c non chargé(s).');
  });
});

describe('export', () => {
  const b = new Uint8Array([1]);

  it('keeps only what the build reads, sorted, then item icons', () => {
    const files = new Map([['layer_2.png', b], ['notes.txt', b], ['layer_1.png', b], ['boots.png', b]]);
    const report = validateArmorSet(input('a', [...files.keys()]));
    expect(armorExportEntries('a', files, new Map([['helmet', b]]), report).map((e) => e.name))
      .toEqual(['armor/a/boots.png', 'armor/a/layer_1.png', 'armor/a/layer_2.png', 'items/a_helmet/texture.png']);
  });

  it('refuses a set the build refuses, with its first error', () => {
    const files = new Map([['helmet.png', b]]);
    const report = validateArmorSet(input('ruby', [...files.keys()]));
    expect(() => armorExportEntries('ruby', files, new Map(), report)).toThrow(ArmorExportError);
    expect(() => armorExportEntries('ruby', files, new Map(), report)).toThrow('aucune couche');
  });

  it('zip directory entries are skipped', () => {
    expect(zipFileEntries([{ name: 'a/' }, { name: 'a/b' }])).toEqual([{ name: 'a/b' }]);
  });
});
