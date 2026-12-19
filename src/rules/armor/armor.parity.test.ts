/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- the oracle is untyped legacy JavaScript */
// Differential tests: the armour set rules against the legacy armour preview, run as is
// (testing/legacy-armor). Inputs: the Playwright specs' cases, then generated ones.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { extractZipEntry, indexZip } from '../../core/zip-read';
import { dosTimestampFromDate } from '../../core/zip-write';
import { legacyArmor } from '../testing/legacy-armor';
import { pageZip } from '../textures/zip';
import { ARMOR_ID_RE, armorExportEntries, locateArmorSet, PIECES, validateArmorSet, zipFileEntries, type ArmorInput } from './armor-set';

const RUNS = { numRuns: 300 };
const { ArmorSet, ArmorZip } = legacyArmor();

/** Code-to-citation pairs seen across the runs: one citation per code, checked at the end. */
const refsByCode = new Map<string, Set<string>>();

function compare(input: ArmorInput): void {
  const port = validateArmorSet(input);
  const old = ArmorSet.validate({ ...input, sizes: Object.fromEntries(input.sizes) });
  expect(port.messages.map((m) => ({ level: m.level, text: m.text }))).toEqual(old.messages.map((m: any) => ({ level: m.level, text: m.text })));
  port.messages.forEach((m, i) => {
    const set = refsByCode.get(m.code) ?? new Set<string>();
    set.add(old.messages[i].ref);
    refsByCode.set(m.code, set);
  });
  expect({ ok: port.ok, errors: port.errors, layers: port.layers, icons: port.icons })
    .toEqual({ ok: old.ok, errors: old.errors, layers: old.layers, icons: old.icons });
}

const input = (setId: string, files: string[], extra: Partial<ArmorInput> = {}): ArmorInput => ({ setId, files, itemIcons: [], sizes: new Map(), ...extra });

describe('armour set checks = ArmorSet.validate', () => {
  it('constants', () => {
    expect(ARMOR_ID_RE.source).toBe(ArmorSet.ID_RE.source);
    expect([...PIECES]).toEqual(ArmorSet.PIECES);
  });

  it('spec cases', () => {
    compare(input('ruby', ['helmet.png']));
    compare(input('ruby', ['layer.png.mcmeta']));
    compare(input('ruby', ['layer_2.png']));
    compare(input('ruby', ['layer_1.png', 'layer_2.png', 'layer_3.png']));
    compare(input('Ruby Set', ['layer_1.png', 'layer_2.png']));
    compare(input('onyx', ['layer_one.png', 'layer_2.png']));
    compare(input('adamant', ['layer_1.png']));
    compare(input('adamant', ['layer_1.png', 'layer.png']));
    compare(input('', ['layer.png']));
    compare(input('adamant', ['boots.png', 'helmet.png', 'layer_1.png', 'layer_2.png'], { itemIcons: ['leggings'] }));
    compare(input('a', ['layer_1.png', 'layer_2.png'], { sizes: new Map([['layer_1.png', [64, 64]], ['layer_2.png', [128, 64]]]) }));
  });

  it('generated folders, icons and sizes', async () => {
    const name = fc.oneof(
      fc.constantFrom('layer.png', 'layer_1.png', 'layer_2.png', 'layer_3.png', 'layer_10.png', 'layer.png.mcmeta', 'layer_1.png.mcmeta',
        'layer_one.png', 'layerx.png', 'layer_.png', 'Layer_1.png', 'layer_1.PNG', 'helmet.png', 'chestplate.png', 'leggings.png',
        'boots.png', 'helmet.PNG', 'readme.txt', '__proto__', 'constructor', 'layer'),
      fc.string({ unit: fc.constantFrom(...'layer_12.pngm'.split('')), maxLength: 12 }),
    );
    const size = fc.tuple(fc.constantFrom(0, 16, 32, 64, 128, 256, 96, 63), fc.constantFrom(0, 16, 32, 64, 128, 48));
    const setId = fc.oneof(fc.constantFrom('', 'ruby', 'Ruby Set', 'a.b-c_1', 'é', '__proto__'), fc.string({ maxLength: 5 }));
    await fc.assert(
      fc.property(setId, fc.array(name, { maxLength: 7 }), fc.subarray([...PIECES, 'x']), fc.array(fc.tuple(name, size), { maxLength: 5 }), (id, files, icons, sz) => {
        compare({ setId: id, files, itemIcons: icons, sizes: new Map(sz) });
      }),
      { numRuns: 1000 },
    );
  });

  it('each message code stands for exactly one legacy citation', () => {
    for (const [code, refs] of refsByCode) expect([code, refs.size]).toEqual([code, 1]);
    expect(refsByCode.size).toBe(10);
  });
});

function locatedView(l: { setId: string; files: ReadonlyMap<string, string>; itemIcons: ReadonlyMap<string, string>; otherSets: readonly string[] }): unknown {
  return { setId: l.setId, files: [...l.files], itemIcons: [...l.itemIcons], otherSets: [...l.otherSets] };
}

describe('finding the set in dropped paths = ArmorSet.locate', () => {
  it('spec cases', () => {
    const cases: [string[], string][] = [
      [['adamant/layer_1.png', 'adamant/helmet.png'], ''],
      [['layer.png'], 'mon_set'],
      [['pack-src/armor/adamant/layer_1.png', 'pack-src/armor/adamant/layer_2.png', 'pack-src/armor/adamant/helmet.png', 'pack-src/armor/adamant/boots.png',
        'pack-src/armor/zeus/layer.png', 'pack-src/items/adamant_leggings/texture.png'], ''],
    ];
    for (const [paths, fb] of cases) expect(locatedView(locateArmorSet(paths, fb))).toEqual(locatedView(ArmorSet.locate(paths, fb)));
  });

  it('generated path lists', async () => {
    const seg = fc.constantFrom('armor', 'items', 'pack-src', 'adamant', 'zeus', 'adamant_helmet', 'adamant_boots', 'zeus_leggings',
      'layer_1.png', 'layer.png', 'helmet.png', 'texture.png', '', '..', 'x');
    const path = fc.array(seg, { minLength: 1, maxLength: 5 }).chain((parts) => fc.constantFrom('/', '\\').map((sep) => parts.join(sep)));
    await fc.assert(
      fc.property(fc.array(path, { maxLength: 8 }), fc.constantFrom('', 'mon_set', 'zeus'), (paths, fb) => {
        expect(locatedView(locateArmorSet(paths, fb))).toEqual(locatedView(ArmorSet.locate(paths, fb)));
      }),
      RUNS,
    );
  });
});

describe('set zip = ArmorZip (clock frozen)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('export entries and archive bytes match the page export', () => {
    const when = new Date(2026, 11, 19, 13, 37, 42);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(when);
    const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
    const files = new Map([['layer_2.png', bytes('L2')], ['helmet.png', bytes('H')], ['layer_1.png', bytes('L1')], ['boots.png', bytes('B')], ['notes.txt', bytes('N')], ['layer_1.png.mcmeta', bytes('{}')]]);
    const icons = new Map([['leggings', bytes('LEG')]]);
    const report = validateArmorSet({ setId: 'adamant', files: [...files.keys()], itemIcons: [...icons.keys()], sizes: new Map() });
    const entries = armorExportEntries('adamant', files, icons, report);
    expect(entries.map((e) => e.name)).toEqual([
      'armor/adamant/boots.png', 'armor/adamant/helmet.png', 'armor/adamant/layer_1.png', 'armor/adamant/layer_1.png.mcmeta', 'armor/adamant/layer_2.png',
      'items/adamant_leggings/texture.png',
    ]);
    expect(pageZip(entries, dosTimestampFromDate(when))).toEqual(ArmorZip.make(entries));
  });

  it('generated entries: bytes or message', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const name = fc.oneof(fc.constantFrom('armor/a/layer.png', 'a', '/a', 'a\\b', 'a/../b', '', '..'), fc.string({ unit: fc.constantFrom(...'ab/.\\'.split('')), maxLength: 5 }));
    await fc.assert(
      fc.property(fc.array(fc.record({ name, data: fc.uint8Array({ maxLength: 30 }) }), { maxLength: 4 }), fc.date({ min: new Date(1980, 0, 1), max: new Date(2107, 11, 31), noInvalidDate: true }), (entries, when) => {
        vi.setSystemTime(when);
        const run = (fn: () => Uint8Array): unknown => { try { return fn(); } catch (e) { return (e as Error).message; } };
        expect(run(() => pageZip(entries, dosTimestampFromDate(when)))).toEqual(run(() => ArmorZip.make(entries)));
      }),
      RUNS,
    );
  });

  it('archives read back the same way on both sides (core reader vs page reader)', async () => {
    const entries = [{ name: 'armor/a/layer.png', data: new Uint8Array([1, 2, 3]) }, { name: 'armor/a/', data: new Uint8Array() }, { name: 'é.png', data: new Uint8Array([9]) }];
    const zip = pageZip(entries);
    const port = zipFileEntries(indexZip(zip).values());
    const old = ArmorZip.index(zip).filter((e: any) => !e.name.endsWith('/'));
    expect(port.map((e) => [e.name, e.crc, e.size, e.localHeaderOffset])).toEqual(old.map((e: any) => [e.name, e.crc, e.size, e.offset]));
    for (const [i, e] of port.entries()) expect(await extractZipEntry(zip, e)).toEqual(await ArmorZip.extract(zip, old[i]));
  });
});
