// Unit tests of the ore rules on their own: happy path, edges, errors and hostile input. Every
// text, file name and value here is treated as untrusted. Fixtures are synthetic.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { HOSTS, matchMaterial } from './catalog';
import { ConfigError, fromRoot } from './config';
import { EditError, appendOre, changedLines, renameOre, setOre } from './edit';
import {
  checkRename, cloneRaw, flagSelectValue, hostClashes, hostSelectValue, newOre, newWorldName, oreState, renameWorld,
  setKey, toolMode, toolModeValue, toolSummary, worldsModeValue, PICKAXES_BY_TIER,
} from './form';
import { formatNumber } from './generation';
import { lineOf } from './lines';
import { animation, discoverPack, normPath, packNoteText, packNotes, skippedZipEntry, textureFolders, textureNotes } from './pack';
import { adviceText, validate } from './validate';
import { JDouble, javaDate, sectionWith } from './values';
import { load } from './yaml';

const ORE = 'ruby_ore:\n  host: smooth_stone\n  name: "&cRubis"\n  tool: IRON_PICKAXE\n  worlds: [world]\n';

describe('validation', () => {
  it('accepte un minerai simple et le décrit', () => {
    const v = validate(ORE);
    expect(v.status).toBe('ok');
    expect(v.ores).toHaveLength(1);
    const o = v.ores[0];
    expect(o?.name).toBe('§cRubis');
    expect(o && toolSummary(o)).toBe('IRON_PICKAXE minimum');
    expect(o?.worlds.get('world')?.veinsPerChunk).toBe(8);
    expect(v.hostsUsed).toEqual({ smooth_stone: 'ruby_ore' });
    expect(oreState(v, 'ruby_ore')).toBe('ok');
  });

  it('texte vide ou absent : configuration vide, acceptée', () => {
    for (const t of ['', null, undefined, '# rien\n']) expect(validate(t).status).toBe('ok');
  });

  it('YAML illisible : statut empty avec la ligne', () => {
    const v = validate('a:\n  b: [1\n');
    expect(v.status).toBe('empty');
    expect(v.syntax?.line).toBeGreaterThan(0);
    expect(oreState(v, 'a')).toBe('error');
    expect(load('- a\n- b\n')).toEqual({ kind: 'empty', message: 'Top level is not a Map.', line: 1 });
  });

  it('le premier défaut du fichier, et le défaut de chaque entrée', () => {
    const v = validate('a_ore:\n  host: oak_wood\nb_ore:\n  host: oak_wood\nc_ore:\n  host: nope\n');
    expect(v.status).toBe('error');
    expect(v.error?.rule).toBe('dupHost');
    expect(v.error?.line).toBe(4);
    expect(Object.keys(v.perOre)).toEqual(['b_ore', 'c_ore']);
    expect(v.perOre.c_ore?.rule).toBe('hostUnknown');
  });

  it('identifiant hostile « __proto__ » : clé propre, aucun prototype touché (écart voulu avec la page)', () => {
    const v = validate('__proto__:\n  host: nope\n');
    expect(Object.keys(v.perOre)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(v.perOre)).toBeNull();
    expect(({} as Record<string, unknown>).host).toBeUndefined();
    const ok = validate('__proto__:\n  host: oak_wood\nconstructor:\n  host: oak_wood\n');
    expect(ok.error?.message).toContain('deja pris par __proto__');
  });

  it('nombres extrêmes, binaire, imbrication profonde : refus propre, jamais d\'exception', () => {
    const texts = [
      'x:\n  host: smooth_stone\n  vein-size: 99999999999999999999999\n',
      'x:\n  host: smooth_stone\n  min-y: -1e400\n',
      'x:\n  host: smooth_stone\n  drop: !!binary aGk=\n',
      'x:\n' + '  a:\n'.repeat(1) + Array.from({ length: 200 }, (_, i) => ' '.repeat(4 + 2 * i) + 'k:').join('\n') + '\n',
      'x:\n  host: smooth_stone\n  name: ' + 'é'.repeat(10000) + '\n',
    ];
    for (const t of texts) expect(() => validate(t)).not.toThrow();
    expect(validate(texts[0] ?? '').error?.rule).toBe('size');
  });

  it('règle de la page gardée telle quelle : une valeur !!binary compte comme un bloc', () => {
    expect(validate('x:\n  host: smooth_stone\n  drop: !!binary aGk=\n').status).toBe('ok');
  });

  it('règle de la page gardée telle quelle : un alias qui se contient lui-même fait déborder la pile', () => {
    // The legacy page throws the same RangeError; the screen must catch it.
    expect(() => validate('x: &a [*a]\n')).toThrow(RangeError);
  });

  it('toute entrée de texte : validate ne lève jamais d\'exception', async () => {
    await fc.assert(fc.property(fc.string({ maxLength: 200 }), (t) => { expect(() => validate(t)).not.toThrow(); }), { numRuns: 300 });
  });

  it('ConfigError porte le chemin, le problème et la règle', () => {
    const e = new ConfigError('a.b', 'problème', 'range');
    expect(e.message).toBe('a.b : problème');
    expect([e.path, e.problem, e.rule, e.name]).toEqual(['a.b', 'problème', 'range', 'ConfigError']);
    expect(() => fromRoot(sectionWith('Bad', {}))).toThrow(ConfigError);
  });

  it('conseils reformulés pour le site public : aucun nom de commande ni de méthode privée', () => {
    const v = validate('w_ore:\n  host: oak_wood\n  tool: IRON_PICKAXE\n');
    const texts = v.warnings.map(adviceText);
    expect(texts).toContain('aucun monde : ne se génère nulle part (se pose seulement à la main).');
    expect(texts.some((t) => t.startsWith('hôte en bûche + palier de pioche'))).toBe(true);
    for (const t of texts) expect(t).not.toMatch(/\/content|Bukkit#|\.java/);
  });

  it('règle de la page gardée telle quelle : un hôte en double se repère au texte « deja pris par »', () => {
    const t = 'a_ore:\n  host: oak_wood\nb_ore:\n  host: Oak_Wood\n';
    const v = validate(t);
    const raw: Record<string, unknown> = { a_ore: { host: 'oak_wood' }, b_ore: { host: 'Oak_Wood' } };
    expect([...hostClashes(v, (id) => raw[id])]).toEqual(['oak_wood']);
    expect(hostClashes(null, () => null).size).toBe(0);
  });
});

describe('lignes et éditions', () => {
  it('lineOf : clé la plus précise présente, null si rien', () => {
    expect(lineOf(ORE, 'ruby_ore.tool')).toBe(4);
    expect(lineOf(ORE, 'ruby_ore.drop.item')).toBe(1);
    expect(lineOf(ORE, 'autre')).toBeNull();
    expect(lineOf(ORE, null)).toBeNull();
  });

  it('setOre ne touche que la ligne changée', () => {
    const out = setOre(ORE, 'ruby_ore', { host: 'smooth_stone', name: '&cRubis', tool: 'DIAMOND_PICKAXE', worlds: ['world'] });
    expect(out).toBe(ORE.replace('IRON_PICKAXE', 'DIAMOND_PICKAXE'));
    expect(changedLines(ORE, out)).toEqual({ removed: 1, added: 1 });
  });

  it('valeurs hostiles écrites entre guillemets : le texte relu redonne la même valeur', () => {
    const name = 'a: b # c\n- [x] {y} &z *w !t "q" \'r\' yes';
    const out = setOre(ORE, 'ruby_ore', { host: 'smooth_stone', name, tool: 'IRON_PICKAXE', worlds: ['world'] });
    const l = load(out);
    expect(l.kind === 'ok' && (l.data.ruby_ore as Record<string, unknown>).name).toBe(name);
  });

  it('erreurs d\'édition : entrée absente, alias YAML', () => {
    expect(() => renameOre(ORE, 'absent', 'x')).toThrow(EditError);
    expect(() => renameOre(ORE, 'absent', 'x')).toThrow('minerai introuvable : absent');
    // An entry written as an alias is replaced by a block of its own; the anchor stays untouched.
    const alias = 'base: &b\n  host: smooth_stone\nx_ore: *b\n';
    expect(setOre(alias, 'x_ore', { host: 'oak_wood' })).toBe('base: &b\n  host: smooth_stone\nx_ore:\n  host: oak_wood\n');
    // A key inside an aliased block cannot be reached in the text.
    expect(() => setOre('base: &b\n  host: smooth_stone\nx_ore:\n  <<: *b\n', 'x_ore', { host: 'oak_wood', '<<': 1 })).toThrow(EditError);
  });

  it('listes au ras de la clé ou indentées : même édition, même relecture', () => {
    const flat = 'ruby_ore:\n  host: smooth_stone\n  worlds:\n  - world\n  - nether\n  tool: IRON_PICKAXE\nopal_ore:\n  host: oak_wood\n  worlds:\n  - world\n';
    const indented = flat.replace(/\n {2}- /g, '\n    - ');
    for (const text of [flat, indented]) {
      const out = setOre(text, 'ruby_ore', { host: 'smooth_stone', worlds: ['world'], tool: 'GOLDEN_PICKAXE' });
      const l = load(out);
      expect(l.kind === 'ok' && l.data).toEqual({ ruby_ore: { host: 'smooth_stone', worlds: ['world'], tool: 'GOLDEN_PICKAXE' }, opal_ore: { host: 'oak_wood', worlds: ['world'] } });
      expect(lineOf(out, 'ruby_ore.tool')).toBe(4);
      // An unchanged list keeps its lines and its style.
      expect(setOre(text, 'ruby_ore', { host: 'stone', worlds: ['world', 'nether'], tool: 'IRON_PICKAXE' })).toBe(text.replace('host: smooth_stone', 'host: stone'));
    }
    expect(lineOf(flat, 'ruby_ore.tool')).toBe(6);
    expect(lineOf(flat, 'opal_ore.worlds')).toBe(9);
  });

  it('appendOre sur un fichier absent, et fin de ligne CRLF conservée', () => {
    expect(appendOre(null, 'a', { host: 'oak_wood' })).toBe('a:\n  host: oak_wood\n');
    expect(appendOre('x:\r\n  host: smooth_stone\r\n', 'a', { host: 'oak_wood' })).toBe('x:\r\n  host: smooth_stone\r\n\r\na:\r\n  host: oak_wood\r\n');
  });

  it('changedLines : textes énormes plafonnés sans tout comparer', () => {
    const big = 'a\n'.repeat(3000);
    expect(changedLines(big, big + 'b')).toEqual({ removed: 3001, added: 3001 });
  });
});

describe('formulaire', () => {
  it('setKey rend un nouvel objet et place une clé nouvelle dans l\'ordre donné', () => {
    const o = Object.freeze({ host: 'a', worlds: [] as unknown[] });
    const r = setKey(o, 'tool', 'X', ['host', 'name', 'tool', 'worlds']);
    expect(Object.keys(r)).toEqual(['host', 'tool', 'worlds']);
    expect(Object.keys(setKey(o, 'host', undefined))).toEqual(['worlds']);
    expect(Object.keys(o)).toEqual(['host', 'worlds']);
    const hostile = setKey({}, '__proto__', { polluted: true });
    expect(Object.keys(hostile)).toEqual(['__proto__']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('cloneRaw copie en profondeur, décimaux compris', () => {
    const d = new JDouble(2);
    const src = { a: [d, { b: 1 }] };
    const c = cloneRaw(src) as { a: [JDouble, { b: number }] };
    expect(c).not.toBe(src);
    expect(c.a[0]).not.toBe(d);
    expect(c.a[0].v).toBe(2);
  });

  it('modes d\'outil et de mondes, valeurs écrites', () => {
    expect(toolMode('IRON_PICKAXE')).toBe('tier');
    expect(toolMode(257)).toBe('raw');
    expect(toolMode(' none ')).toBe('none');
    expect(toolModeValue('list', 'x')).toEqual(['DIAMOND_PICKAXE']);
    expect(toolModeValue('raw', 5)).toBe(5);
    expect(PICKAXES_BY_TIER[0]).toBe('WOOD_PICKAXE');
    expect(PICKAXES_BY_TIER.at(-1)).toBe('DIAMOND_PICKAXE');
    expect(worldsModeValue('map', ['world', 'w2'])).toEqual({ world: {}, w2: {} });
    expect(worldsModeValue('list', { a: {}, b: {} })).toEqual(['a', 'b']);
    expect(worldsModeValue('list', 5)).toEqual(['world']);
    expect(worldsModeValue('none', ['x'])).toBeUndefined();
  });

  it('mondes : renommage en place, refus si vide ou pris, nom libre suivant', () => {
    const w = { world: { a: 1 }, nether: {} };
    expect(Object.keys(renameWorld(w, 'world', ' end '))).toEqual(['end', 'nether']);
    expect(renameWorld(w, 'world', 'nether')).toBe(w);
    expect(renameWorld(w, 'world', '  ')).toBe(w);
    expect(newWorldName({ world: {}, world_2: {} })).toBe('world_3');
    expect(newWorldName(null)).toBe('world');
  });

  it('sélecteurs : hôte, drapeaux', () => {
    expect(hostSelectValue({ host: 'oak_wood' })).toBe('oak_wood');
    expect(hostSelectValue({ host: 'Oak_Wood' })).toBe('*raw');
    expect(hostSelectValue({})).toBe('');
    expect(hostSelectValue('x')).toBe('');
    expect([undefined, true, false, 'yes'].map(flagSelectValue)).toEqual(['', 'true', 'false', '*raw']);
  });

  it('nouveau minerai : premier hôte libre, renommage vérifié', () => {
    expect(newOre({}).freeHost).toBe('smooth_stone');
    expect(newOre({ smooth_stone: 'a' }).raw.host).toBe('smooth_sandstone');
    const all = Object.fromEntries(HOSTS.map((h) => [h.id, 'x']));
    expect(newOre(all)).toMatchObject({ freeHost: null, raw: { host: 'smooth_stone' } });
    expect(checkRename(['a', 'b'], 'a', ' b ')).toEqual({ result: 'exists', id: 'b' });
    expect(checkRename(['a'], 'a', ' a ')).toEqual({ result: 'unchanged', id: 'a' });
    expect(checkRename(['a'], null, 'c')).toEqual({ result: 'unchanged', id: 'c' });
    expect(checkRename(['a'], 'a', 'c')).toEqual({ result: 'ok', id: 'c' });
  });

  it('formatNumber : virgule décimale, 3 chiffres par défaut', () => {
    expect(formatNumber(1 / 3)).toBe('0,333');
    expect(formatNumber(2.5, 0)).toBe('3');
    expect(formatNumber(4)).toBe('4');
  });
});

describe('pack : dossiers, notes, textures', () => {
  const paths = [
    'root/ores.yml', 'root/pack/pack.json', 'root/pack/ores/smooth_stone/texture.png', 'root/pack/ores/smooth_stone/texture.png.mcmeta',
    'root/pack/ores/Oak_Wood/texture.png', 'root/pack/ores/mithril/texture.png', 'root/pack/ores/birch_wood/readme.txt',
    'root/pack/items/pack.json', 'deep/x/ores.yml',
  ];
  it('discoverPack : le ores.yml et le pack.json les moins profonds, les dossiers de textures', () => {
    const l = discoverPack(paths);
    expect(l.oresYml).toBe('root/ores.yml');
    expect(l.packJson).toBe('root/pack/pack.json');
    expect([...l.oreFolders.keys()]).toEqual(['smooth_stone', 'Oak_Wood', 'mithril', 'birch_wood']);
    expect(discoverPack([])).toEqual({ oresYml: null, packJson: null, oreFolders: new Map() });
    const tf = textureFolders(l);
    expect([...tf.keys()]).toEqual(['smooth_stone', 'oak_wood']);
    expect(tf.get('smooth_stone')?.mcmeta).toBe('root/pack/ores/smooth_stone/texture.png.mcmeta');
  });

  it('packNotes : dossier inconnu, sans texture, casse, minerai sans texture, texture sans minerai', () => {
    const l = discoverPack(paths);
    const v = validate('a_ore:\n  host: jungle_wood\nb_ore:\n  host: smooth_stone\n');
    const notes = packNotes(l, new Set(['smooth_stone', 'oak_wood']), v.ores);
    expect(notes.map((n) => n.code)).toEqual(['folderCase', 'unknownFolder', 'missingTexture', 'oreWithoutTexture', 'textureWithoutOre']);
    expect(packNoteText(notes[1] ?? { code: 'textureWithoutOre', host: '' })).toMatch(/^ores\/mithril : aucun bloc hote de ce nom, dossier saute\./);
    expect(packNotes(discoverPack(['ores.yml']), new Set(), v.ores)).toEqual([]);
    expect(packNotes(l, new Set(), null).every((n) => n.code !== 'oreWithoutTexture')).toBe(true);
  });

  it('chemins hostiles : normalisés, entrées de zip ignorées', () => {
    expect(normPath('.\\a\\b')).toBe('a/b');
    expect(normPath('///x')).toBe('x');
    expect(skippedZipEntry('__MACOSX/a')).toBe(true);
    expect(skippedZipEntry('dir/')).toBe(true);
    expect(skippedZipEntry('a/ores.yml')).toBe(false);
    expect(discoverPack(['../../ores/__proto__/texture.png']).oreFolders.get('__proto__')?.names.has('texture.png')).toBe(true);
  });

  it('textureNotes : .mcmeta illisible, non carrée, animée', () => {
    expect(textureNotes({ w: 16, h: 32, anim: animation(16, 32, null), metaError: 'x' }).map((n) => n.code)).toEqual(['metaUnreadable', 'notSquare']);
    expect(textureNotes({ w: 16, h: 32, anim: animation(16, 32, { animation: {} }), metaError: null }).map((n) => n.code)).toEqual(['animatedItem']);
    expect(textureNotes({ w: 16, h: 16, anim: animation(16, 16, null), metaError: null })).toEqual([]);
  });
});

describe('valeurs', () => {
  it('matchMaterial : nom, id numérique, espaces ; inconnu', () => {
    expect(matchMaterial('iron pickaxe')?.name).toBe('IRON_PICKAXE');
    expect(matchMaterial('1')?.name).toBe('STONE');
    expect(matchMaterial('nope')).toBeNull();
    expect(matchMaterial(null)).toBeNull();
  });
  it('javaDate : forme de Date.toString de Java', () => {
    expect(javaDate(new Date(Date.UTC(2024, 0, 2)))).toMatch(/^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{2} \d{2}:\d{2}:\d{2} \S+ \d{4}$/);
  });
});
