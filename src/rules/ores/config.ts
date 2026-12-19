// What the server accepts in ores.yml: the first defect stops the load, with a message that
// names the YAML path. Messages are the server's own (French, without accents).
import { HOST_NAMES, PICKAXE_NAMES, PICKAXE_TIERS, hostById, matchMaterial, type Host, type Material } from './catalog';
import {
  Section, contains, emptySection, getBoolean, getDouble, getInt, getString, getStringList, intValue, isNum, javaDouble, javaTrim, jstr, sget,
} from './values';

/**
 * The rule a refusal comes from, so a screen can link the documentation. One key per check of
 * the server; `toolUnknown` is an unknown material given as a pickaxe tier.
 */
export type ConfigRule =
  | 'id' | 'dupHost' | 'block' | 'hostMissing' | 'hostUnknown' | 'toolList' | 'toolEmpty' | 'toolTier' | 'toolUnknown' | 'material'
  | 'dropItem' | 'dropData' | 'amount' | 'experience' | 'range' | 'veins' | 'size' | 'minY' | 'maxY' | 'order'
  | 'replaceEmpty' | 'replaceBlock' | 'worldsList' | 'worldsMap' | 'worldsEmpty';

/** A refused configuration: `message` is "path : problem", exactly as the server prints it. */
export class ConfigError extends Error {
  constructor(readonly path: string, readonly problem: string, readonly rule: ConfigRule) {
    super(path + ' : ' + problem);
    this.name = 'ConfigError';
  }
}

const P = (parent: string, key: string): string => (parent === '' ? key : parent + '.' + key);

export interface Veins {
  readonly veinsPerChunk: number;
  readonly veinSize: number;
  readonly minY: number;
  readonly maxY: number;
  /** Replaced block materials, in enum order. */
  readonly replace: readonly string[];
}
export const DEFAULTS: Veins = Object.freeze({ veinsPerChunk: 8, veinSize: 8, minY: 5, maxY: 40, replace: Object.freeze(['STONE']) });
export const MAX_VEINS = 64;
export const MAX_SIZE = 64;
export const MAX_HEIGHT = 255;

export interface Drop {
  /** Item id (items file entry or material name); null: the ore drops itself. */
  readonly item: string | null;
  readonly data: number;
  readonly amount: readonly [number, number];
  readonly fortune: boolean;
  readonly silkTouch: boolean;
  readonly experience: readonly [number, number];
}
/** The ore drops itself. */
export const SELF: Drop = Object.freeze({ item: null, data: 0, amount: Object.freeze([1, 1] as const), fortune: false, silkTouch: true, experience: Object.freeze([0, 0] as const) });

export type Tool =
  | { readonly kind: 'tier'; readonly tier: string; readonly items: readonly string[] }
  | { readonly kind: 'list'; readonly tier: null; readonly items: readonly string[] }
  | { readonly kind: 'any'; readonly tier: null; readonly items: readonly string[] };

export interface Ore {
  readonly id: string;
  readonly host: Host;
  /** Display name with "&" codes turned into "§"; null: the id is shown. */
  readonly name: string | null;
  readonly rawName: string | null;
  readonly tool: Tool;
  readonly drop: Drop;
  readonly common: Veins;
  /** World name -> vein settings, in file order. */
  readonly worlds: ReadonlyMap<string, Veins>;
  /** Log host with a pickaxe tier: the server digs it with stone rules. */
  readonly standIn: boolean;
  /** Value of the item marker: the host id. */
  readonly markerValue: string;
}

function block(parent: Section, key: string, path: string): Section {
  const raw = sget(parent, key);
  if (raw == null) return emptySection(parent, key);
  if (raw instanceof Section) return raw;
  throw new ConfigError(path, 'bloc attendu (cle: valeur), recu : ' + jstr(raw), 'block');
}

function material(raw: string | null, path: string): Material {
  if (raw == null) throw new ConfigError(path, 'matiere absente', 'material');
  const m = matchMaterial(raw);
  if (!m) throw new ConfigError(path, 'matiere inconnue : ' + raw, 'material');
  return m;
}

function veinsFrom(section: Section, path: string, inh: Veins): Veins {
  const veins = getDouble(section, 'veins-per-chunk', inh.veinsPerChunk);
  if (!(veins >= 0 && veins <= MAX_VEINS)) {
    throw new ConfigError(P(path, 'veins-per-chunk'), `nombre de veines entre 0 et ${String(MAX_VEINS)} attendu, recu ${javaDouble(veins)}`, 'veins');
  }
  const size = getInt(section, 'vein-size', inh.veinSize);
  if (size < 1 || size > MAX_SIZE) throw new ConfigError(P(path, 'vein-size'), `taille de veine entre 1 et ${String(MAX_SIZE)} attendue, recu ${String(size)}`, 'size');
  const minY = getInt(section, 'min-y', inh.minY);
  const maxY = getInt(section, 'max-y', inh.maxY);
  if (minY < 0 || minY > MAX_HEIGHT) throw new ConfigError(P(path, 'min-y'), `altitude entre 0 et ${String(MAX_HEIGHT)} attendue, recu ${String(minY)}`, 'minY');
  if (maxY < 0 || maxY > MAX_HEIGHT) throw new ConfigError(P(path, 'max-y'), `altitude entre 0 et ${String(MAX_HEIGHT)} attendue, recu ${String(maxY)}`, 'maxY');
  if (maxY < minY) throw new ConfigError(P(path, 'max-y'), `altitude maximale sous la minimale : ${String(maxY)} < ${String(minY)}`, 'order');
  let replace = inh.replace;
  if (contains(section, 'replace')) {
    const rp = P(path, 'replace');
    const named = getStringList(section, 'replace');
    if (!named.length) throw new ConfigError(rp, 'liste vide : un minerai qui ne remplace rien ne se genere jamais', 'replaceEmpty');
    const set = new Map<string, Material>();
    for (const n of named) {
      const m = material(n, rp);
      if (!m.block) throw new ConfigError(rp, m.name + ' n\'est pas un bloc, donc rien a remplacer', 'replaceBlock');
      set.set(m.name, m);
    }
    replace = Object.freeze([...set.values()].sort((a, b) => a.ordinal - b.ordinal).map((m) => m.name));
  }
  return Object.freeze({ veinsPerChunk: veins, veinSize: size, minY, maxY, replace });
}

function range(section: Section, key: string, path: string, fmin: number, fmax: number): readonly [number, number] {
  const where = P(path, key);
  const raw = sget(section, key);
  if (raw == null) return Object.freeze([fmin, fmax] as const);
  if (isNum(raw)) {
    const v = intValue(raw);
    return Object.freeze([v, v] as const);
  }
  if (Array.isArray(raw)) {
    const [a, b] = raw as unknown[];
    if (raw.length !== 2 || !isNum(a) || !isNum(b)) throw new ConfigError(where, 'fourchette [min, max] de deux nombres attendue, recu : ' + jstr(raw), 'range');
    const min = intValue(a);
    const max = intValue(b);
    if (max < min) throw new ConfigError(where, `maximum sous le minimum : ${String(max)} < ${String(min)}`, 'range');
    return Object.freeze([min, max] as const);
  }
  throw new ConfigError(where, 'nombre ou fourchette [min, max] attendu, recu : ' + jstr(raw), 'range');
}

function dropFrom(section: Section, path: string): Drop {
  let item = getString(section, 'item');
  if (item != null) {
    item = javaTrim(item);
    if (!item) throw new ConfigError(P(path, 'item'), 'identifiant vide : retirer la cle rend le minerai lui-meme', 'dropItem');
  }
  const data = getInt(section, 'data', 0);
  if (data < 0 || data > 32767) throw new ConfigError(P(path, 'data'), 'variante entre 0 et 32767 attendue, recu ' + String(data), 'dropData');
  const amount = range(section, 'amount', path, 1, 1);
  if (amount[0] < 0) throw new ConfigError(P(path, 'amount'), 'quantite negative : ' + String(amount[0]), 'amount');
  const experience = range(section, 'experience', path, 0, 0);
  if (experience[0] < 0) throw new ConfigError(P(path, 'experience'), 'experience negative : ' + String(experience[0]), 'experience');
  return Object.freeze({ item, data, amount, fortune: getBoolean(section, 'fortune', false), silkTouch: getBoolean(section, 'silk-touch', true), experience });
}

const isPickaxe = (name: string): boolean => Object.prototype.hasOwnProperty.call(PICKAXE_TIERS, name);

function harvest(entry: Section, toolPath: string): Tool {
  const raw = sget(entry, 'tool');
  if (Array.isArray(raw)) {
    const items: string[] = [];
    for (const named of raw as unknown[]) {
      const item = named == null ? '' : javaTrim(jstr(named));
      if (!item) throw new ConfigError(toolPath, 'nom d\'item vide dans la liste : ' + jstr(raw), 'toolList');
      items.push(material(item, toolPath).name);
    }
    if (!items.length) {
      throw new ConfigError(toolPath, 'liste d\'outils vide : aucun item ne recolterait ce bloc. Pour n\'exiger aucun outil, ecrire NONE', 'toolEmpty');
    }
    return Object.freeze({ kind: 'list', tier: null, items: Object.freeze([...new Set(items)]) });
  }
  const toolName = getString(entry, 'tool');
  if (toolName == null || !javaTrim(toolName) || javaTrim(toolName).toUpperCase() === 'NONE') return Object.freeze({ kind: 'any', tier: null, items: Object.freeze([]) });
  // The server catches the unknown-material error in the same handler and prefixes the path again.
  let m: Material;
  try {
    m = material(toolName, toolPath);
  } catch (e) {
    throw new ConfigError(toolPath, (e as Error).message + ', ou NONE, ou une liste d\'items', 'toolUnknown');
  }
  if (!isPickaxe(m.name)) throw new ConfigError(toolPath, m.name + ' n\'est pas une pioche. Paliers possibles : ' + PICKAXE_NAMES + ', ou NONE, ou une liste d\'items', 'toolTier');
  return Object.freeze({ kind: 'tier', tier: m.name, items: Object.freeze([]) });
}

/** "&" followed by a color or format code becomes "§" (lower-cased code), as ChatColor does. */
export function translateColors(s: string): string {
  const chars = s.split('');
  for (let i = 0; i < chars.length - 1; i++) {
    const next = chars[i + 1] ?? '';
    if (chars[i] === '&' && next !== '' && '0123456789AaBbCcDdEeFfKkLlMmNnOoRr'.includes(next)) {
      chars[i] = '§';
      chars[i + 1] = next.toLowerCase();
    }
  }
  return chars.join('');
}

function worldsOf(entry: Section, path: string, common: Veins): Map<string, Veins> {
  const wp = P(path, 'worlds');
  const worlds = new Map<string, Veins>();
  const raw = sget(entry, 'worlds');
  if (Array.isArray(raw)) {
    for (const named of raw as unknown[]) {
      const w = named == null ? '' : javaTrim(jstr(named));
      if (!w) throw new ConfigError(wp, 'nom de monde vide dans la liste : ' + jstr(raw), 'worldsList');
      worlds.set(w, common);
    }
  } else {
    const declared = block(entry, 'worlds', wp);
    for (const w of declared.map.keys()) {
      const p = P(wp, w);
      worlds.set(w, veinsFrom(block(declared, w, p), p, common));
    }
  }
  if (!worlds.size && contains(entry, 'worlds')) {
    throw new ConfigError(wp, 'aucun monde lu. Un monde sans reglage propre s\'ecrit "world: {}" ou dans une liste "worlds: [world]" : une cle YAML sans valeur est effacee avant d\'arriver ici, et le minerai ne se generait alors nulle part.', 'worldsEmpty');
  }
  return worlds;
}

function parseOre(id: string, entry: Section, path: string): Ore {
  const hostPath = P(path, 'host');
  const hostId = getString(entry, 'host');
  if (hostId == null) throw new ConfigError(hostPath, 'hote absent : un minerai occupe un bloc vanilla, que le pack rhabille. Hotes possibles : ' + HOST_NAMES, 'hostMissing');
  const host = hostById(hostId);
  if (!host) throw new ConfigError(hostPath, 'hote inconnu : ' + hostId + '. Hotes possibles : ' + HOST_NAMES, 'hostUnknown');
  const rawName = getString(entry, 'name');
  const name = rawName == null ? null : translateColors(rawName);
  const tool = harvest(entry, P(path, 'tool'));
  const drop = contains(entry, 'drop') ? dropFrom(block(entry, 'drop', P(path, 'drop')), P(path, 'drop')) : SELF;
  const common = veinsFrom(entry, path, DEFAULTS);
  const worlds = worldsOf(entry, path, common);
  return Object.freeze({ id, host, name, rawName, tool, drop, common, worlds, standIn: host.wooden && tool.kind === 'tier', markerValue: host.id });
}

/** Reads every ore of a loaded root, in file order. Throws ConfigError at the first defect. */
export function fromRoot(root: Section): ReadonlyMap<string, Ore> {
  const parsed = new Map<string, Ore>();
  const claimed = new Map<string, string>();
  for (const id of root.map.keys()) {
    const entryPath = P('', id);
    if (!/^[a-z0-9_-]+$/.test(id)) throw new ConfigError(entryPath, 'identifiant attendu en minuscules, chiffres, _ ou -', 'id');
    const ore = parseOre(id, block(root, id, entryPath), entryPath);
    const owner = claimed.get(ore.host.id);
    if (owner !== undefined) throw new ConfigError(P(entryPath, 'host'), dupHostProblem(ore.host.id, owner), 'dupHost');
    claimed.set(ore.host.id, id);
    parsed.set(id, ore);
  }
  return parsed;
}

export const dupHostProblem = (hostId: string, owner: string): string =>
  'l\'hote ' + hostId + ' est deja pris par ' + owner + ' : deux minerais sur le meme bloc seraient le meme bloc';

export { P as joinPath };
