// Full check of an ores.yml text: the server's verdict (first defect), the first defect of each
// entry on its own, and the silent pitfalls the server accepts without a word.
import { matchMaterial } from './catalog';
import { ConfigError, dupHostProblem, fromRoot, joinPath as P, type ConfigRule, type Ore } from './config';
import { duplicateKeys, indexLines, lineOf, type LineIndex } from './lines';
import { load } from './yaml';
import { Section, isNum, jstr, sectionWith, sget } from './values';

export const ORE_KEYS: readonly string[] = Object.freeze(['host', 'name', 'tool', 'drop', 'veins-per-chunk', 'vein-size', 'min-y', 'max-y', 'replace', 'worlds']);
export const DROP_KEYS: readonly string[] = Object.freeze(['item', 'data', 'amount', 'fortune', 'silk-touch', 'experience']);
export const VEIN_KEYS: readonly string[] = Object.freeze(['veins-per-chunk', 'vein-size', 'min-y', 'max-y', 'replace']);
/** Numeric keys and the getter the server reads them with. */
const NUMERIC: readonly (readonly [string, 'getDouble' | 'getInt'])[] = [['veins-per-chunk', 'getDouble'], ['vein-size', 'getInt'], ['min-y', 'getInt'], ['max-y', 'getInt']];

export interface Refusal {
  readonly message: string;
  readonly path: string;
  /** 1-based line of the most precise key of `path` present in the text. */
  readonly line: number | null;
  readonly rule: ConfigRule;
}

export type Warning =
  | { readonly code: 'duplicateKey'; readonly first: number; readonly second: number }
  | { readonly code: 'unknownKey'; readonly key: string; readonly where: 'ore' | 'drop' | 'world'; readonly allowed: readonly string[] }
  | { readonly code: 'notNumber'; readonly key: string; readonly value: string; readonly getter: 'getDouble' | 'getInt'; readonly fallback: 'default' | 'ore' }
  | { readonly code: 'dropDataNotNumber'; readonly value: string }
  | { readonly code: 'dropFlagNotBoolean'; readonly key: 'fortune' | 'silk-touch'; readonly value: string }
  | { readonly code: 'dropItemNotMaterial'; readonly item: string }
  | { readonly code: 'dropItemMaterial'; readonly item: string; readonly material: string }
  | { readonly code: 'fortuneWithoutItem' }
  | { readonly code: 'woodStandIn' }
  | { readonly code: 'woodHost'; readonly toolList: boolean }
  | { readonly code: 'noWorld' }
  | { readonly code: 'worldNoVeins'; readonly world: string }
  | { readonly code: 'decimalVeins' };

export type Advice = Warning & {
  /** Ore id the pitfall belongs to; null for file-wide ones. */
  readonly id: string | null;
  readonly path: string;
  readonly line: number | null;
  /** 'warn': probably a mistake; 'note': worth knowing. */
  readonly kind: 'warn' | 'note';
};

export interface Validation {
  readonly status: 'ok' | 'error' | 'empty';
  /** The server's refusal (its first defect), when status is 'error'. */
  readonly error: Refusal | null;
  /** Syntax error, when status is 'empty'. */
  readonly syntax: { readonly message: string; readonly line: number | null } | null;
  /** Entries accepted on their own, in file order. */
  readonly ores: readonly Ore[];
  /** First defect of each entry taken alone (a host already used by an earlier entry counts). */
  readonly perOre: Readonly<Record<string, Refusal>>;
  readonly warnings: readonly Advice[];
  /** Host id -> first ore id using it. */
  readonly hostsUsed: Readonly<Record<string, string>>;
}

export function validate(text: string | null | undefined): Validation {
  const src = text ?? '';
  const idx = indexLines(src);
  const loaded = load(text);
  if (loaded.kind === 'empty') {
    return { status: 'empty', error: null, syntax: { message: loaded.message, line: loaded.line }, ores: [], perOre: {}, warnings: [], hostsUsed: {} };
  }
  const root = loaded.root;
  const lineFor = (path: string): number | null => lineOf(src, path, idx);
  let status: Validation['status'] = 'ok';
  let error: Refusal | null = null;
  try {
    fromRoot(root);
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    status = 'error';
    error = { message: e.message, path: e.path, line: lineFor(e.path), rule: e.rule };
  }
  const ores: Ore[] = [];
  // Null prototype: an entry named "__proto__" is a valid id and must stay an own key.
  const perOre = Object.create(null) as Record<string, Refusal>;
  const claimed = Object.create(null) as Record<string, string>;
  for (const id of root.map.keys()) {
    try {
      const ore = fromRoot(sectionWith(id, root.map.get(id))).get(id);
      if (!ore) continue;
      const owner = claimed[ore.host.id];
      if (owner !== undefined) {
        const p = P(id, 'host');
        perOre[id] = { message: p + ' : ' + dupHostProblem(ore.host.id, owner), path: p, line: lineFor(p), rule: 'dupHost' };
      } else claimed[ore.host.id] = id;
      ores.push(ore);
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      perOre[id] = { message: e.message, path: e.path, line: lineFor(e.path), rule: e.rule };
    }
  }
  return { status, error, syntax: null, ores, perOre, warnings: advice(root, ores, src, idx), hostsUsed: claimed };
}

function advice(root: Section, ores: readonly Ore[], text: string, idx: LineIndex): Advice[] {
  const w: Advice[] = [];
  const add = (id: string | null, path: string, kind: 'warn' | 'note', what: Warning): void => {
    w.push({ ...what, id, path, line: path ? lineOf(text, path, idx) : null, kind });
  };
  for (const d of duplicateKeys(idx)) add(null, d.path, 'warn', { code: 'duplicateKey', first: d.first, second: d.line });
  const unknownKeys = (sec: unknown, allowed: readonly string[], path: string, id: string, where: 'ore' | 'drop' | 'world'): void => {
    if (!(sec instanceof Section)) return;
    for (const k of sec.map.keys()) if (!allowed.includes(k)) add(id, P(path, k), 'warn', { code: 'unknownKey', key: k, where, allowed });
  };
  const typed = (sec: unknown, path: string, id: string, fallback: 'default' | 'ore'): void => {
    if (!(sec instanceof Section)) return;
    for (const [k, getter] of NUMERIC) {
      const v = sget(sec, k);
      if (v != null && !isNum(v)) add(id, P(path, k), 'warn', { code: 'notNumber', key: k, value: jstr(v), getter, fallback });
    }
  };
  const byId = new Map(ores.map((o) => [o.id, o]));
  for (const id of root.map.keys()) {
    const sec = root.map.get(id);
    if (!(sec instanceof Section)) continue;
    unknownKeys(sec, ORE_KEYS, id, id, 'ore');
    typed(sec, id, id, 'default');
    const ore = byId.get(id);
    const drop = sget(sec, 'drop');
    if (drop instanceof Section) {
      unknownKeys(drop, DROP_KEYS, P(id, 'drop'), id, 'drop');
      const d = sget(drop, 'data');
      if (d != null && !isNum(d)) add(id, P(id, 'drop.data'), 'warn', { code: 'dropDataNotNumber', value: jstr(d) });
      for (const k of ['fortune', 'silk-touch'] as const) {
        const b = sget(drop, k);
        if (b != null && typeof b !== 'boolean') add(id, P(id, 'drop.' + k), 'warn', { code: 'dropFlagNotBoolean', key: k, value: jstr(b) });
      }
    }
    const worlds = sget(sec, 'worlds');
    if (worlds instanceof Section) {
      for (const wn of worlds.map.keys()) {
        unknownKeys(worlds.map.get(wn), VEIN_KEYS, P(id, 'worlds.' + wn), id, 'world');
        typed(worlds.map.get(wn), P(id, 'worlds.' + wn), id, 'ore');
      }
    }
    if (!ore) continue;
    if (ore.drop.item) {
      const m = matchMaterial(ore.drop.item);
      if (!m) add(id, P(id, 'drop.item'), 'note', { code: 'dropItemNotMaterial', item: ore.drop.item });
      else add(id, P(id, 'drop.item'), 'note', { code: 'dropItemMaterial', item: ore.drop.item, material: m.name });
    } else if (ore.drop.fortune) {
      add(id, P(id, 'drop.fortune'), 'warn', { code: 'fortuneWithoutItem' });
    }
    if (ore.host.wooden) {
      if (ore.standIn) add(id, P(id, 'tool'), 'note', { code: 'woodStandIn' });
      else add(id, P(id, 'host'), 'note', { code: 'woodHost', toolList: ore.tool.kind === 'list' });
    }
    if (!ore.worlds.size) add(id, P(id, 'worlds'), 'note', { code: 'noWorld' });
    for (const [wn, v] of ore.worlds) {
      if (!(v.veinsPerChunk > 0)) add(id, P(id, 'worlds.' + wn), 'note', { code: 'worldNoVeins', world: wn });
    }
    const vpcs = [ore.common, ...ore.worlds.values()].map((v) => v.veinsPerChunk);
    if (vpcs.some((v) => v !== Math.floor(v))) add(id, P(id, 'veins-per-chunk'), 'note', { code: 'decimalVeins' });
  }
  return w;
}

const WHERE = { ore: 'pour un minerai', drop: 'dans drop', world: 'dans un monde' } as const;

/** French text of a pitfall, for a screen. `path` is the advice path (used by duplicate keys). */
export function adviceText(a: Advice): string {
  switch (a.code) {
    case 'duplicateKey':
      return `clé « ${a.path} » écrite deux fois (lignes ${String(a.first)} et ${String(a.second)}) : SnakeYAML garde la dernière sans prévenir.`;
    case 'unknownKey':
      return `« ${a.key} » n'est pas une clé lue par BC ${WHERE[a.where]} : ignorée sans message (faute de frappe ?). Clés lues : ${a.allowed.join(', ')}.`;
    case 'notNumber':
      return `${a.key}: ${a.value} n'est pas un nombre : MemorySection.${a.getter} le remplace en silence par ${a.fallback === 'default' ? 'la valeur par défaut' : 'la valeur du minerai'}.`;
    case 'dropDataNotNumber':
      return `drop.data: ${a.value} n'est pas un nombre : remplacé en silence par 0.`;
    case 'dropFlagNotBoolean':
      return `drop.${a.key}: ${a.value} n'est pas true / false : remplacé en silence par ${a.key === 'fortune' ? 'false' : 'true'}.`;
    case 'dropItemNotMaterial':
      return `drop.item « ${a.item} » n'est pas une matière Bukkit : ce doit être un identifiant d'items.yml, sinon BC journalise au démarrage « Butin introuvable, ce minerai ne rendra rien : ${a.id ?? ''} -> ${a.item} - ni entree d'items.yml, ni matiere Bukkit. » (vérifié au chargement du serveur ; items.yml n'est pas lu ici).`;
    case 'dropItemMaterial':
      return `drop.item « ${a.item} » : matière Bukkit ${a.material}, sauf si items.yml déclare un item de ce nom (essayé en premier).`;
    case 'fortuneWithoutItem':
      return 'drop.fortune sans drop.item : sans effet, un minerai qui se rend lui-même ne profite pas de la Fortune (comme le minerai de fer vanilla).';
    case 'woodStandIn':
      return 'hôte en bûche + palier de pioche : BC fait creuser cet état comme de la pierre, la pioche y met le temps de la hache ; la craquelure du client ne se remplit pas jusqu\'au bout.';
    case 'woodHost':
      return `hôte en bûche : se casse vite à la hache (outil du bloc, côté client) ; ${a.toolList ? 'une liste d\'outils ne déclenche pas l\'emprunt des règles de la pierre' : 'sans palier de pioche, aucun emprunt des règles de la pierre'}. Le feu est refusé par BC.`;
    case 'noWorld':
      return 'aucun monde : ne se génère nulle part (se pose seulement à la main).';
    case 'worldNoVeins':
      return `monde ${a.world} : veins-per-chunk 0, aucune veine (pas de populateur pour ce minerai).`;
    case 'decimalVeins':
      return 'veins-per-chunk décimal : un tirage de plus par tronçon, qui décale le hasard des minerais déclarés APRÈS celui-ci dans ores.yml (jamais ceux d\'avant). Les tronçons déjà générés ne changent pas.';
  }
}
