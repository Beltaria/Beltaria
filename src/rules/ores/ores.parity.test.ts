/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- the oracle is untyped legacy JavaScript */
// Differential tests: every ported rule against the legacy page's own script (the oracle), on the
// legacy spec's inputs case for case, then on generated inputs. The spec's recorded server
// verdicts are checked too. Decimals are compared through plain views: each side has its own
// decimal class.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { legacyOres, legacyOresUi, legacySpecConst } from '../testing/legacy-ores';
import { HOSTS, HOST_NAMES, MATERIALS, PICKAXES, PICKAXE_NAMES, PICKAXE_TIERS, hostById, matchMaterial } from './catalog';
import { DEFAULTS, SELF, translateColors } from './config';
import { appendOre, blockLines, changedLines, deepEq, entryText, flowText, rawIds, rawOre, removeOre, renameOre, scalarText, setOre } from './edit';
import { formatNumber, generationStats } from './generation';
import { duplicateKeys, indexLines, lineOf } from './lines';
import { colorSegments } from './names';
import { animation, currentFrame, frameRect, normPath, packOresProblems } from './pack';
import { cloneRaw, listOf, numberOrText, rangeOf, setKey, showVal, toolMode, uniqueId, worldsMode } from './form';
import { DROP_KEYS, ORE_KEYS, VEIN_KEYS, adviceText, validate, type Validation } from './validate';
import { intValue, javaDouble, JDouble, jstr } from './values';
import { load } from './yaml';

const L = legacyOres();
const UI = legacyOresUi();
const CASES = legacySpecConst('BC_ORES_PARITY', '\n];') as [string, string, unknown][];
const COMMENTED = legacySpecConst('COMMENTED', '\n`;') as string;
const RUNS = { numRuns: 300 };

// ---------- Plain views ----------

/** Plain data of a parsed value: decimals of either side become { d }, maps become objects. */
function plain(v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof JDouble || v.constructor.name === 'JDouble') return { d: (v as { v: number }).v };
  if (Array.isArray(v)) return v.map(plain);
  if (v instanceof Map) return [...v.entries()].map(([k, x]) => [k, plain(x)]);
  if (v instanceof Date) return { date: v.getTime() };
  if (v instanceof Uint8Array) return { bytes: [...v] };
  if (v.constructor.name === 'Section') return { section: (v as { path: string }).path, map: plain((v as { map: Map<string, unknown> }).map) };
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(v)) Object.defineProperty(o, k, { value: plain((v as Record<string, unknown>)[k]), enumerable: true });
  return o;
}

const veinsView = (x: any) => [x.veinsPerChunk, x.veinSize, x.minY, x.maxY, [...x.replace]];
function oreView(o: any): unknown {
  return {
    id: o.id, host: o.host.id, name: o.name, rawName: o.rawName,
    tool: { kind: o.tool.kind, tier: o.tool.tier, items: [...o.tool.items] },
    drop: plain(o.drop), common: veinsView(o.common),
    worlds: [...o.worlds.entries()].map(([w, x]: [string, any]) => [w, veinsView(x)]),
    standIn: o.standIn, markerValue: o.markerValue,
  };
}

/** The spec's one-line summary of an accepted ore, as the server's verdicts were recorded. */
function summary(o: any): string {
  const tool = o.tool.kind === 'tier' ? `${String(o.tool.tier)} minimum` : o.tool.kind === 'any' ? 'sans palier d\'outil' : o.tool.items.join(', ');
  return [o.id, o.host.id, o.name, tool, o.standIn ? 'standIn' : '',
    JSON.stringify([o.drop.item, o.drop.data, o.drop.amount, o.drop.experience, o.drop.fortune, o.drop.silkTouch]),
    [...o.worlds.keys()].sort().map((w: string) => { const x = o.worlds.get(w); return w + '=' + [x.veinsPerChunk, x.veinSize, x.minY, x.maxY, [...x.replace].sort().join('+')].join('/'); }).join(';')].join('|');
}
const verdict = (v: any): unknown => (v.status === 'empty' ? 'EMPTY' : v.status === 'error' ? v.error.message : v.ores.map(summary));

/** Legacy reference -> port rule: must be a function both ways (one rule per reference). */
const refToRule = new Map<string, string>();
const ruleToRef = new Map<string, string>();
function mapRule(ref: string, rule: string): void {
  expect(refToRule.get(ref) ?? rule, 'une référence, une règle').toBe(rule);
  expect(ruleToRef.get(rule) ?? ref, 'une règle, une référence').toBe(ref);
  refToRule.set(ref, rule);
  ruleToRef.set(rule, ref);
}

/** Legacy advice text with the two phrasings the public port changes put back in. */
function legacyAdviceText(code: string, text: string): string {
  if (code === 'woodStandIn') return text.replace(' (Bukkit#getBlockDigRules)', '');
  if (code === 'noWorld') return 'aucun monde : ne se génère nulle part (se pose seulement à la main).';
  return text;
}

function sameValidation(text: string): void {
  const a: Validation = validate(text);
  const b = L.validate(text);
  expect(a.status).toBe(b.status);
  expect(a.syntax).toEqual(b.syntax);
  if (b.error) {
    expect(a.error).toMatchObject({ message: b.error.message, path: b.error.path, line: b.error.line });
    mapRule(b.error.ref, a.error?.rule ?? '');
  } else expect(a.error).toBeNull();
  expect(a.ores.map(oreView)).toEqual(b.ores.map(oreView));
  expect(Object.keys(a.perOre)).toEqual(Object.keys(b.perOre));
  for (const id of Object.keys(b.perOre)) {
    const p = a.perOre[id];
    expect(p).toMatchObject({ message: b.perOre[id].message, path: b.perOre[id].path, line: b.perOre[id].line });
    mapRule(b.perOre[id].ref, p?.rule ?? '');
  }
  expect({ ...a.hostsUsed }).toEqual({ ...b.hostsUsed });
  expect(a.warnings.length).toBe(b.warnings.length);
  a.warnings.forEach((w, i) => {
    const lw = b.warnings[i];
    expect({ id: w.id, path: w.path, line: w.line, kind: w.kind }).toEqual({ id: lw.id, path: lw.path, line: lw.line, kind: lw.kind });
    expect(adviceText(w)).toBe(legacyAdviceText(w.code, lw.text));
  });
}

// ---------- Generated ores.yml texts ----------

const SCALARS = ['8', '2.5', '-3', '0', '1', '64', '65', '255', '256', '-1', 'yes', 'no', 'on', 'True', '~', 'null', '"8"', '\'x\'',
  'abc', 'STONE', 'stone', 'Stone', '1e3', '0x10', '07', '.5', '1_000', '2147483648', '-2147483649', '1.0', '.NaN', '.inf', '[1, 2]',
  '[3, 1]', '[2.5, 4]', '[]', '{}', '{a: 1}', '[STONE, DIRT]', '[STONE, nope]', '[1, 2, 3]', 'IRON_PICKAXE', 'iron pickaxe', 'Diamond_Pickaxe',
  '[DIAMOND_PICKAXE]', '[IRON_PICKAXE, nope]', 'NONE', '"&cRubis &lfin"', '&6or', 'COAL', '263', '"  oak_wood "', '!!binary aGk=', '!!str 5',
  '2024-01-02', '[]', '- a', '"a: b"', '|', '>-', '{world: {}}', '[world]', '[world, world_nether]', 'world'];
const scalar = fc.constantFrom(...SCALARS);
const hostValue = fc.oneof(fc.constantFrom(...HOSTS.map((h) => h.id), 'Oak_Wood', 'SMOOTH_STONE', 'nope', 'wood'), scalar);
type Field = readonly [string, string | readonly Field[]];
const pair = (keys: readonly string[], value: fc.Arbitrary<string>) => fc.tuple(fc.constantFrom(...keys), value);
const dropBlock: fc.Arbitrary<Field[]> = fc.array(pair([...DROP_KEYS, 'items', 'fortune'], scalar), { maxLength: 5 });
const veinBlock: fc.Arbitrary<Field[]> = fc.array(pair([...VEIN_KEYS, 'max_y'], scalar), { maxLength: 4 });
const worldsBlock: fc.Arbitrary<Field[]> = fc.array(fc.tuple(fc.constantFrom('world', 'world_nether', 'w'), fc.oneof(veinBlock, fc.constantFrom('{}', '~', '5'))), { maxLength: 3 });
const field: fc.Arbitrary<Field> = fc.oneof(
  { weight: 3, arbitrary: fc.tuple(fc.constant('host'), hostValue) },
  { weight: 4, arbitrary: pair([...ORE_KEYS, 'vein_size'], scalar) },
  { weight: 2, arbitrary: fc.tuple(fc.constant('drop'), fc.oneof(dropBlock, scalar)) },
  { weight: 2, arbitrary: fc.tuple(fc.constant('worlds'), fc.oneof(worldsBlock, scalar)) },
);
const entry = fc.tuple(fc.constantFrom('a_ore', 'b_ore', 'c-1', 'Bad', '1', 'é', '"q_ore"', 'a_ore'), fc.array(field, { maxLength: 7 }));
const oresFile = fc.record({ entries: fc.array(entry, { maxLength: 4 }), crlf: fc.boolean(), comment: fc.boolean() });

function render(fields: readonly Field[], indent: number, comment: boolean): string[] {
  const pad = ' '.repeat(indent);
  const out: string[] = [];
  for (const [k, v] of fields) {
    if (typeof v === 'string') out.push(pad + k + ': ' + v + (comment ? '  # c' : ''));
    else if (v.length === 0) out.push(pad + k + ': {}');
    else out.push(pad + k + ':', ...render(v, indent + 2, comment));
  }
  return out;
}
function oresText(f: { entries: readonly (readonly [string, readonly Field[]])[]; crlf: boolean; comment: boolean }): string {
  const lines = f.comment ? ['# en-tete'] : [];
  for (const [id, fields] of f.entries) lines.push(id + ':', ...(fields.length ? render(fields, 2, f.comment) : ['  host: smooth_stone']));
  return lines.join(f.crlf ? '\r\n' : '\n') + (f.crlf ? '\r\n' : '\n');
}
const yamlish = fc.string({ unit: fc.constantFrom('a', 'b', '_', '1', '.', ':', ' ', '  ', '\n', '-', '#', '[', ']', '{', '}', ',', '"', '\'', '&', '*', '!', '|', '\r\n', 'host', 'smooth_stone', 'oak_wood', 'worlds', 'drop'), maxLength: 80 });

// ---------- Validation ----------

describe('validation : même verdict que la page', () => {
  it(`les ${String(CASES.length)} fichiers de la spec : verdict enregistré du serveur, et tout le détail identique à la page`, () => {
    expect(CASES.length).toBeGreaterThan(90);
    for (const [name, yaml, expected] of CASES) {
      expect(verdict(validate(yaml)), name).toEqual(expected);
      sameValidation(yaml);
    }
  });

  it('erreurs de la spec : chemin, ligne, règle et entrées fautives', () => {
    const text = 'a_ore:\n  host: oak_wood\n\nb_ore:\n  host: smooth_stone\n  drop:\n    amount: [3, 1]\nc_ore:\n  host: nope\n';
    const r = validate(text);
    expect(r.error).toEqual({ message: 'b_ore.drop.amount : maximum sous le minimum : 1 < 3', path: 'b_ore.drop.amount', line: 7, rule: 'range' });
    expect(Object.keys(r.perOre)).toEqual(['b_ore', 'c_ore']);
    expect(r.perOre.c_ore?.line).toBe(9);
    expect(r.perOre.c_ore?.rule).toBe('hostUnknown');
    expect(validate('x_ore:\n  name: y\n').error?.line).toBe(1);
    sameValidation(text);
  });

  it('conseils de la spec : mêmes textes', () => {
    const text = 'g:\n  host: oak_wood\n  vein_size: 4\n  vein-size: "8"\n  drop:\n    fortune: yes\n    silk-touch: 1\n  worlds:\n    world: {max_y: 3}\n  max-y: 10\n  max-y: 20\n';
    const all = validate(text).warnings.map(adviceText).join('\n');
    for (const part of ['« vein_size » n\'est pas une clé lue par BC', 'vein-size: 8 n\'est pas un nombre : MemorySection.getInt le remplace en silence',
      'drop.silk-touch: 1 n\'est pas true / false', '« max_y » n\'est pas une clé lue par BC dans un monde', 'clé « g.max-y » écrite deux fois (lignes 10 et 11)',
      'drop.fortune sans drop.item : sans effet']) expect(all).toContain(part);
    sameValidation(text);
  });

  it('fichiers générés (clés, types, mondes, doublons, CRLF)', async () => {
    const seen = new Set<string>();
    await fc.assert(fc.property(oresFile, (f) => {
      const t = oresText(f);
      sameValidation(t);
      const v = validate(t);
      seen.add(v.status);
      if (v.ores.length) seen.add('ores');
      if (v.warnings.length) seen.add('warnings');
    }), RUNS);
    expect([...seen].sort()).toEqual(['empty', 'error', 'ok', 'ores', 'warnings']);
  });

  it('texte quelconque proche du YAML', async () => {
    await fc.assert(fc.property(yamlish, (t) => { sameValidation(t); }), RUNS);
  });

  it('chaque référence de la page correspond à une seule règle du port', () => {
    expect(refToRule.size).toBeGreaterThan(15);
  });
});

describe('lecture YAML et index des lignes', () => {
  const sameLoad = (t: string) => {
    const a = load(t);
    const b = L.load(t);
    expect(a.kind).toBe(b.kind);
    if (a.kind === 'empty') expect({ message: a.message, line: a.line }).toEqual({ message: b.message, line: b.line });
    else { expect(plain(a.data)).toEqual(plain(b.data)); expect(plain(a.root)).toEqual(plain(b.root)); }
  };
  const nodeView = (n: any) => ({ path: n.path.map(String), line: n.line, indent: n.indent, seqItem: n.seqItem === true, colon: n.colon, vs: n.vs, ve: n.ve, inline: n.inline, end: n.end });
  /**
   * Intended divergence from the oracle: a `-` item written at its parent key's own indent
   * ("a:" then "- x") stays under that key, as YAML reads it; the legacy page made it a root item.
   * True when some item line has, above it, a key at the same indent whose value is not on its
   * line, with only deeper lines or same-indent items in between. Found from the text and the
   * oracle's nodes, never from the port's own index.
   */
  const flatItem = (t: string): boolean => {
    const lines = t.split(/\r?\n/);
    const keyLines = new Map<number, any>((L.indexLines(t).nodes as any[]).filter((n) => n.seqItem !== true).map((n) => [n.line, n]));
    const significant = (raw: string) => !/^\s*(#.*)?$/.test(raw) && !/^(---|\.\.\.)\s*$/.test(raw);
    const indentOf = (raw: string) => (/^ */.exec(raw)?.[0] ?? '').length;
    const isItem = (raw: string) => /^-(\s|$)/.test(raw.slice(indentOf(raw)));
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i] ?? '';
      if (!significant(raw) || !isItem(raw)) continue;
      const d = indentOf(raw);
      for (let j = i - 1; j >= 0; j--) {
        const above = lines[j] ?? '';
        if (!significant(above)) continue;
        const e = indentOf(above);
        if (e > d || (e === d && isItem(above))) continue;
        if (e === d) {
          const key = keyLines.get(j);
          if (key && !key.inline) return true;
        }
        break;
      }
    }
    return false;
  };
  const sameIndex = (t: string) => {
    const a = indexLines(t);
    const b = L.indexLines(t);
    expect(a.nl).toBe(b.nl);
    expect(a.lines).toEqual(b.lines);
    if (flatItem(t)) return;
    expect(a.nodes.map(nodeView)).toEqual(b.nodes.map(nodeView));
    expect(duplicateKeys(a)).toEqual(L.duplicateKeys(b));
    for (const n of b.nodes) {
      const p: string = n.path.join('.');
      expect(lineOf(t, p)).toBe(L.lineOf(t, p));
      expect(lineOf(t, p + '.zz')).toBe(L.lineOf(t, p + '.zz'));
    }
  };
  it('cas de la spec', () => {
    for (const [, yaml] of CASES) { sameLoad(yaml); sameIndex(yaml); }
    sameIndex(COMMENTED);
  });
  it('liste au ras de sa clé : écart voulu avec la page historique, la liste reste sous sa clé', () => {
    const paths = (t: string) => indexLines(t).nodes.map((n) => n.path.map(String));
    for (const t of ['a:\n- x\n', 'a:\r\n-', 'a:\n- x\n- y\nb: 1\n', 'r:\n  w:\n  - x\n  t: 1\n']) {
      expect(flatItem(t)).toBe(true);
      sameIndex(t);
    }
    expect(paths('a:\n- x\n')).toEqual([['a'], ['a', '0']]);
    expect(L.indexLines('a:\n- x\n').nodes.map((n: any) => n.path.map(String))).toEqual([['a'], ['0']]);
    expect(paths('a:\r\n-')).toEqual([['a'], ['a', '0']]);
    expect(paths('a:\n- x\n- y\nb: 1\n')).toEqual([['a'], ['a', '0'], ['a', '1'], ['b']]);
    expect(paths('r:\n  w:\n  - x\n  t: 1\n')).toEqual([['r'], ['r', 'w'], ['r', 'w', '0'], ['r', 't']]);
    expect(indexLines('a:\n- x\n- y\nb: 1\n').nodes[0]?.end).toBe(2);
    expect(lineOf('r:\n  w:\n  - x\n  t: 1\n', 'r.t')).toBe(4);
    expect(lineOf('a:\r\n-', 'a.0')).toBe(1);
    // Not the divergent shape: an inline value, a deeper list, a root list, a line in between.
    for (const t of ['a: 1\n- x\n', 'a:\n  - x\n', '- x\n- y\n', 'a:\nb\n- x\n']) {
      expect(flatItem(t)).toBe(false);
      sameIndex(t);
    }
  });
  it('textes générés', async () => {
    await fc.assert(fc.property(fc.oneof(oresFile.map(oresText), yamlish), (t) => { sameLoad(t); sameIndex(t); }), RUNS);
  });
});

// ---------- Values, catalog, names ----------

describe('valeurs Java, tables et noms', () => {
  it('tables : hôtes, matières, pioches, clés, valeurs par défaut', () => {
    expect(HOSTS.map((h) => ({ ...h }))).toEqual(L.HOSTS.map((h: any) => ({ ...h })));
    expect(HOST_NAMES).toBe(L.HOST_NAMES);
    expect([...MATERIALS.entries()].map(([k, m]) => [k, m.name, m.id])).toEqual([...L.MATERIALS.entries()].map(([k, m]: [string, any]) => [k, m.name, m.id]));
    expect([...PICKAXES]).toEqual([...L.PICKAXES]);
    expect({ ...PICKAXE_TIERS }).toEqual({ ...L.PICKAXE_TIERS });
    expect(PICKAXE_NAMES).toBe(L.PICKAXE_NAMES);
    expect([ORE_KEYS, DROP_KEYS, VEIN_KEYS].map((k) => [...k])).toEqual([L.ORE_KEYS, L.DROP_KEYS, L.VEIN_KEYS].map((k: string[]) => [...k]));
    expect(plain(DEFAULTS)).toEqual(plain(L.DEFAULTS));
    expect(plain(SELF)).toEqual(plain(L.SELF));
  });

  it('javaDouble, intValue, jstr, translateColors, matchMaterial, hostById, colorSegments', async () => {
    const num = fc.oneof(fc.double(), fc.integer(), fc.constantFrom(0, -0, 1e7, 9999999.5, 1e-3, 0.001, 1e-4, 2 ** 31, -(2 ** 31) - 1, 1e21, NaN, Infinity));
    await fc.assert(fc.property(num, (d) => {
      expect(javaDouble(d)).toBe(L.javaDouble(d));
      expect(intValue(d)).toBe(L.intValue(d));
      expect(intValue(new JDouble(d))).toBe(L.intValue(new L.JDouble(d)));
      expect(jstr(new JDouble(d))).toBe(L.jstr(new L.JDouble(d)));
    }), RUNS);
    const value = fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null), fc.array(fc.oneof(fc.string(), fc.integer())), fc.dictionary(fc.string(), fc.integer()));
    await fc.assert(fc.property(value, (v) => { expect(jstr(v)).toBe(L.jstr(v)); }), RUNS);
    const name = fc.oneof(fc.string(), fc.constantFrom(...[...MATERIALS.keys()].slice(0, 50)), fc.integer({ min: -5, max: 500 }).map(String),
      fc.constantFrom('iron pickaxe', ' diamond-ore ', 'Stone\t', '2147483648', 'wood', 'Oak_Wood', ' smooth_stone '));
    const codes = fc.string({ unit: fc.constantFrom('&', '§', 'a', 'L', 'k', 'r', 'x', '0', ' ', 'é') });
    await fc.assert(fc.property(name, codes, fc.option(fc.constantFrom('#123456', '')), (n, c, base) => {
      expect(matchMaterial(n)?.name ?? null).toBe(L.matchMaterial(n)?.name ?? null);
      expect(hostById(n)?.id ?? null).toBe(L.hostById(n)?.id ?? null);
      expect(translateColors(c)).toBe(L.translateColors(c));
      expect(colorSegments(c, base ?? undefined)).toEqual(L.colorSegments(c, base ?? undefined));
      expect(colorSegments(translateColors(c))).toEqual(L.colorSegments(L.translateColors(c)));
    }), RUNS);
  });
});

// ---------- Generation, pack, animation ----------

describe('génération, pack.json et animation', () => {
  it('generationStats : valeurs de la spec et valeurs générées', async () => {
    const v1 = { veinsPerChunk: 0.25, veinSize: 4, minY: 0, maxY: 12 };
    expect(generationStats(v1)).toEqual(L.generationStats(v1));
    expect(generationStats(v1)).toMatchObject({ expected: 0.25, whole: 0, frac: 0.25, chunksWithVein: 0.25, oneIn: 4, layers: 13, blocksY: [0, 12] });
    expect(generationStats({ veinsPerChunk: 6, veinSize: 64, minY: 5, maxY: 250 })).toMatchObject({ chunksWithVein: 1, oneIn: null, layers: 246, blocksY: [0, 253] });
    await fc.assert(fc.property(fc.double({ min: 0, max: 64, noNaN: true }), fc.integer({ min: 1, max: 64 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), (vpc, size, a, b) => {
      const v = { veinsPerChunk: vpc, veinSize: size, minY: Math.min(a, b), maxY: Math.max(a, b) };
      expect(generationStats(v)).toEqual(L.generationStats(v));
    }), RUNS);
  });

  it('packOresProblems : cas de la spec et objets générés', async () => {
    const spec = [{ ores: { mithril_ore: {} } }, { ores: { smooth_stone: 5, Oak_Wood: {} } }, { folders: { ores: '' }, ores: [] }];
    const same = (p: unknown) => {
      const a = packOresProblems(p);
      const b = L.packOresProblems(p);
      expect(a.map((x) => x.text)).toEqual(b.map((x: any) => x.text));
      a.forEach((x, i) => { mapRule('pack ' + String(b[i].ref), x.rule); });
    };
    spec.forEach(same);
    expect(packOresProblems(spec[2]).map((x) => x.text)).toEqual(['pack.json : ores : chaine non vide attendue', 'pack.json : ores doit etre un objet identifiant -> reglages']);
    const key = fc.constantFrom(...HOSTS.map((h) => h.id), 'Oak_Wood', 'nope', '__proto__', 'constructor');
    const val = fc.oneof(fc.constant({}), fc.integer(), fc.string(), fc.constant(null), fc.constant([]));
    const pack = fc.record({ folders: fc.oneof(fc.constant(undefined), fc.record({ ores: fc.oneof(fc.string(), fc.integer(), fc.constant(null)) }), fc.constant({})),
      ores: fc.oneof(fc.constant(undefined), fc.dictionary(key, val), val) }, { requiredKeys: [] });
    await fc.assert(fc.property(fc.oneof(pack, val), same), RUNS);
  });

  it('animation, image affichée et rectangle de l\'image', async () => {
    const frame = fc.oneof(fc.integer({ min: -2, max: 12 }), fc.record({ index: fc.oneof(fc.integer({ min: -1, max: 12 }), fc.string()), time: fc.oneof(fc.integer({ min: -2, max: 30 }), fc.constant('x')) }, { requiredKeys: [] }), fc.constant(null));
    const meta = fc.oneof(fc.constant(null), fc.constant({}), fc.record({ animation: fc.oneof(fc.constant(5), fc.record({
      width: fc.integer({ min: 1, max: 64 }), height: fc.integer({ min: 1, max: 64 }), frametime: fc.oneof(fc.integer({ min: -1, max: 20 }), fc.constant('2')),
      frames: fc.oneof(fc.array(frame, { maxLength: 6 }), fc.constant('x')),
    }, { requiredKeys: [] })) }));
    await fc.assert(fc.property(fc.integer({ min: 1, max: 128 }), fc.integer({ min: 1, max: 256 }), meta, fc.nat(1000), fc.nat(20), (w, h, m, tick, fi) => {
      const a = animation(w, h, m);
      const b = L.animation(w, h, m);
      expect(plain(a)).toEqual(plain(b));
      UI.st.tick = tick;
      expect(currentFrame(a, tick)).toBe(UI.currentFrame({ anim: b }));
      expect(frameRect(a, fi)).toEqual(UI.frameRect({ anim: b }, fi));
    }), RUNS);
  });
});

// ---------- Targeted edits ----------

const jsonValue: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
  v: fc.oneof({ depthSize: 'small' },
    fc.constantFrom('yes', 'No', 'null', '~', '', ' a', 'a: b', '# c', '- x', '[x]', '{x}', '&a', '*a', '!t', '%', '@', '`', 'x #y', '\'q\'', '"q"', 'a\nb', 'é', 'STONE', '8', '2.5', '1e3', '0x1'),
    fc.integer(), fc.double({ noNaN: true, noDefaultInfinity: true }), fc.boolean(), fc.constant(null), fc.string({ maxLength: 6 }),
    fc.array(tie('v'), { maxLength: 3 }), fc.dictionary(fc.constantFrom('host', 'name', 'drop', 'item', 'worlds', 'world', 'replace', 'a b', 'yes', '1', 'k:'), tie('v'), { maxKeys: 3 })),
})).v;
const oreRaw = fc.dictionary(fc.constantFrom(...ORE_KEYS, 'extra'), jsonValue, { maxKeys: 5 });

function outcome(f: () => unknown): unknown {
  try { return { ok: plain(f()) }; } catch (e) { return { error: (e as Error).message }; }
}
const copy = <T>(v: T): T => structuredClone(v);

describe('éditions ciblées : même texte, à l\'octet', () => {
  it('spec : setOre sur le fichier commenté, en LF et en CRLF', () => {
    const run = (t: string, port: boolean) => {
      const raw: any = port ? cloneRaw(rawOre(t, 'ruby_like')) : UI.cloneRaw(L.rawOre(t, 'ruby_like'));
      raw['vein-size'] = 6;
      delete raw.tool;
      raw.drop.fortune = true;
      raw.worlds = { world: {}, world_nether: { replace: ['NETHERRACK'] } };
      return port ? setOre(t, 'ruby_like', raw) : L.setOre(t, 'ruby_like', raw);
    };
    const crlf = COMMENTED.replace(/\n/g, '\r\n');
    const expected = COMMENTED.replace('  tool: DIAMOND_PICKAXE\n', '').replace('    experience: [3, 7]\n', '    experience: [3, 7]\n    fortune: true\n')
      .replace('  vein-size: 4\n', '  vein-size: 6\n').replace('  worlds: [world]\n', '  worlds:\n    world: {}\n    world_nether:\n      replace: [NETHERRACK]\n');
    expect(run(COMMENTED, true)).toBe(expected);
    expect(run(crlf, true)).toBe(expected.replace(/\n/g, '\r\n'));
    expect(run(COMMENTED, true)).toBe(run(COMMENTED, false));
    expect(run(crlf, true)).toBe(run(crlf, false));
    expect(setOre(COMMENTED, 'ruby_like', rawOre(COMMENTED, 'ruby_like'))).toBe(COMMENTED);
    expect(validate(expected).status).toBe('ok');
  });

  it('spec : ajout, renommage, retrait, texte d\'une entrée', () => {
    const steps = (M: { appendOre: typeof appendOre; renameOre: typeof renameOre; removeOre: typeof removeOre; entryText: typeof entryText }) => {
      const added = M.appendOre(COMMENTED, 'new_ore', { host: 'jungle_wood', worlds: { world: {} } });
      const renamed = M.renameOre(added, 'block_like', 'storage_like');
      return { added, renamed, removed: M.removeOre(renamed, 'new_ore'), entry: M.entryText(renamed, 'ruby_like') };
    };
    const a = steps({ appendOre, renameOre, removeOre, entryText });
    expect(a).toEqual(steps(L as any));
    expect(a.added.startsWith(COMMENTED)).toBe(true);
    expect(a.added.endsWith('\nnew_ore:\n  host: jungle_wood\n  worlds:\n    world: {}\n')).toBe(true);
    expect(a.removed).toBe(COMMENTED.replace('\nblock_like:', '\nstorage_like:') + '\n');
    expect(a.entry.split('\n')[0]).toBe('ruby_like:            # premier minerai');
  });

  it('fichiers générés : rawIds, rawOre, entryText, setOre, appendOre, renameOre, removeOre, changedLines', async () => {
    const texts = fc.oneof(oresFile.map(oresText), fc.constant(COMMENTED), fc.constant(COMMENTED.replace(/\n/g, '\r\n')));
    await fc.assert(fc.property(texts, oreRaw, fc.constantFrom('a_ore', 'new_ore', 'ruby_like', 'x', 'é'), (t, raw, other) => {
      expect(outcome(() => rawIds(t))).toEqual(outcome(() => L.rawIds(t)));
      const ids: string[] = (() => { try { return L.rawIds(t); } catch { return []; } })();
      for (const id of [...ids, other]) {
        expect(outcome(() => rawOre(t, id))).toEqual(outcome(() => L.rawOre(t, id)));
        expect(outcome(() => entryText(t, id))).toEqual(outcome(() => L.entryText(t, id)));
        expect(outcome(() => setOre(t, id, copy(raw)))).toEqual(outcome(() => L.setOre(t, id, copy(raw))));
        expect(outcome(() => renameOre(t, id, other))).toEqual(outcome(() => L.renameOre(t, id, other)));
        expect(outcome(() => removeOre(t, id))).toEqual(outcome(() => L.removeOre(t, id)));
        const set = outcome(() => setOre(t, id, copy(raw))) as { ok?: string };
        if (typeof set.ok === 'string') expect(changedLines(t, set.ok)).toEqual(L.changedLines(t, set.ok));
      }
      expect(outcome(() => appendOre(t, other, copy(raw)))).toEqual(outcome(() => L.appendOre(t, other, copy(raw))));
    }), RUNS);
  });

  it('scalarText, flowText, blockLines, deepEq', async () => {
    await fc.assert(fc.property(jsonValue, jsonValue, fc.integer({ min: 0, max: 6 }), (v, w, indent) => {
      expect(outcome(() => scalarText(v))).toEqual(outcome(() => L.scalarText(v)));
      expect(outcome(() => flowText(v))).toEqual(outcome(() => L.flowText(v)));
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) expect(outcome(() => blockLines(v as Record<string, unknown>, indent))).toEqual(outcome(() => L.blockLines(v, indent)));
      expect(deepEq(v, w)).toBe(L.deepEq(v, w));
      expect(deepEq(v, copy(v))).toBe(L.deepEq(v, copy(v)));
    }), RUNS);
    expect(scalarText(new JDouble(2))).toBe(L.scalarText(new L.JDouble(2)));
    expect(deepEq(new JDouble(2), 2)).toBe(L.deepEq(new L.JDouble(2), 2));
  });
});

// ---------- Form helpers of the screen script ----------

describe('aides du formulaire : même résultat que le script de l\'écran', () => {
  const field = fc.oneof(fc.string({ maxLength: 12 }), fc.constantFrom(' 8 ', '2,5', '1e3', '-0', '+4', '.5', ',5', '[3, 7]', '3 - 7', '3;7', '1 2 3', 'a, b c', '0012', 'NaN', 'Infinity', ''), fc.constant(null), fc.constant(undefined));
  it('numberOrText, listOf, rangeOf, showVal, fmt, norm', async () => {
    await fc.assert(fc.property(field, (s) => {
      expect(numberOrText(s)).toEqual(UI.numberOrText(s));
      expect(listOf(s)).toEqual(UI.listOf(s));
      expect(rangeOf(s)).toEqual(UI.rangeOf(s));
      if (typeof s === 'string') expect(normPath(s)).toBe(UI.norm(s));
    }), RUNS);
    await fc.assert(fc.property(jsonValue, (v) => { expect(showVal(v)).toBe(UI.showVal(v)); expect(showVal(v)).toBe(UI.rangeText(v)); }), RUNS);
    await fc.assert(fc.property(fc.double({ min: -1e6, max: 1e6, noNaN: true }), fc.option(fc.integer({ min: 0, max: 6 })), (v, d) => {
      expect(formatNumber(v, d ?? undefined)).toBe(UI.fmt(v, d ?? undefined));
    }), RUNS);
  });

  it('toolMode, worldsMode, cloneRaw, setKey, uniqueId', async () => {
    const tool = fc.oneof(jsonValue, fc.constantFrom(...PICKAXES, 'iron pickaxe', 'NONE', ' none ', 'STONE', '270', 270));
    await fc.assert(fc.property(tool, (v) => {
      expect(toolMode(v)).toBe(UI.toolMode(v));
      expect(worldsMode(v)).toBe(UI.worldsMode(v));
      expect(plain(cloneRaw(v))).toEqual(plain(UI.cloneRaw(v)));
    }), RUNS);
    const obj = fc.dictionary(fc.constantFrom(...ORE_KEYS, 'x', 'y'), fc.integer(), { maxKeys: 6 });
    await fc.assert(fc.property(obj, fc.constantFrom(...ORE_KEYS, 'x', 'z'), fc.option(fc.integer()), fc.option(fc.constant(ORE_KEYS)), (o, k, v, order) => {
      const a = setKey(o, k, v ?? undefined, order ?? undefined);
      const b = UI.setKey(copy(o), k, v ?? undefined, order ?? undefined);
      expect(Object.entries(a)).toEqual(Object.entries(b));
    }), RUNS);
    await fc.assert(fc.property(oresFile.map(oresText), fc.constantFrom('a_ore', 'nouveau_minerai', 'b_ore'), (t, base) => {
      UI.st.text = t;
      expect(uniqueId(rawIds(t), base)).toBe(UI.uniqueId(base));
    }), RUNS);
  });
});
