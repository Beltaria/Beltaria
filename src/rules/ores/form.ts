// Form logic of the ore editor, without any screen: how a field's text becomes a YAML value, where
// a new key goes, and what each mode switch writes. Every function returns new data.
import { HOSTS, PICKAXE_TIERS, hostById, matchMaterial } from './catalog';
import type { Ore } from './config';
import type { Validation } from './validate';
import { JDouble, hasOwn, isMap, jstr } from './values';

type Raw = Readonly<Record<string, unknown>>;

/** Sets an own key, "__proto__" included, without touching the prototype. */
function put(o: Record<string, unknown>, k: string, v: unknown): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
}

/** Deep copy of parsed YAML data (lists, mappings, decimals). */
export function cloneRaw(v: unknown): unknown {
  if (Array.isArray(v)) return (v as unknown[]).map(cloneRaw);
  if (v instanceof JDouble) return new JDouble(v.v);
  if (isMap(v)) {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v)) put(o, k, cloneRaw(v[k]));
    return o;
  }
  return v;
}

/**
 * Returns `obj` with `key` set (or removed when `value` is undefined). An existing key keeps its
 * place; a new key goes after the last key that precedes it in `order` (keys not in `order` that
 * directly follow are skipped over); without `order`, or for a key not in it, at the end.
 */
export function setKey(obj: Raw, key: string, value: unknown, order?: readonly string[]): Record<string, unknown> {
  const keys = Object.keys(obj);
  const out: Record<string, unknown> = {};
  if (value === undefined) {
    for (const k of keys) if (k !== key) put(out, k, obj[k]);
    return out;
  }
  if (hasOwn(obj, key)) {
    for (const k of keys) put(out, k, k === key ? value : obj[k]);
    return out;
  }
  const pos = order ? order.indexOf(key) : -1;
  let at = keys.length;
  if (pos >= 0 && order) {
    at = 0;
    keys.forEach((k, i) => {
      const p = order.indexOf(k);
      if (p >= 0 && p < pos) at = i + 1;
      else if (p < 0 && at === i) at = i + 1;
    });
  }
  keys.slice(0, at).forEach((k) => { put(out, k, obj[k]); });
  put(out, key, value);
  keys.slice(at).forEach((k) => { put(out, k, obj[k]); });
  return out;
}

/** A number field: '' -> undefined (key removed), a number (comma or dot) -> number, else the trimmed text. */
export function numberOrText(s: string | null | undefined): number | string | undefined {
  const t = (s ?? '').trim();
  if (!t) return undefined;
  const n = Number(t.replace(',', '.'));
  if (Number.isFinite(n) && /^[-+]?(\d+([.,]\d*)?|[.,]\d+)([eE][-+]?\d+)?$/.test(t)) return n;
  return t;
}

/** A list field split on commas, semicolons and blanks; all-digit items become numbers. */
export function listOf(s: string | null | undefined): (string | number)[] | undefined {
  const t = (s ?? '').trim();
  if (!t) return undefined;
  return t.split(/[,;\s]+/).filter(Boolean).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
}

/** A range field: "n" -> n, "a, b" / "[a, b]" / "a - b" -> [a, b]; anything else is kept as text for the loader to refuse. */
export function rangeOf(s: string | null | undefined): number | number[] | string | undefined {
  const t = (s ?? '').trim();
  if (!t) return undefined;
  const parts = t.replace(/^\[|\]$/g, '').split(/[,;]|\s+-\s+|\s+/).map((x) => x.trim()).filter(Boolean);
  const nums = parts.map((x) => Number(x.replace(',', '.')));
  if (parts.length === 1 && Number.isFinite(nums[0])) return nums[0];
  if (parts.length === 2 && nums.every(Number.isFinite)) return nums;
  return t;
}

/** A value as field text: '' when absent, list items joined with ", ". */
export const showVal = (v: unknown): string => (v === undefined || v === null ? '' : Array.isArray(v) ? (v as unknown[]).map((x) => jstr(x)).join(', ') : jstr(v));

/** `base`, or `base_2`, `base_3`... the first one not in `ids`. */
export function uniqueId(ids: readonly string[], base: string): string {
  const set = new Set(ids);
  if (!set.has(base)) return base;
  for (let i = 2; ; i++) if (!set.has(`${base}_${String(i)}`)) return `${base}_${String(i)}`;
}

/** Template of a new ore: on the first free host (or smooth_stone when all are taken). */
export function newOre(hostsUsed: Readonly<Record<string, string>>): { readonly raw: Raw; readonly freeHost: string | null } {
  const free = HOSTS.find((h) => !hasOwn(hostsUsed, h.id));
  return {
    raw: { host: free ? free.id : 'smooth_stone', name: '&fNouveau minerai', tool: 'IRON_PICKAXE', 'veins-per-chunk': 1, 'vein-size': 4, 'min-y': 0, 'max-y': 16, worlds: ['world'] },
    freeHost: free ? free.id : null,
  };
}
export const NEW_ORE_ID = 'nouveau_minerai';
export const MINIMAL_ORE: Raw = Object.freeze({ host: 'smooth_stone' });
/** First line of a new file. */
export const NEW_FILE_TEXT = '# BeltariaContent : minerais personnalises.\n';

export type RenameCheck = 'unchanged' | 'exists' | 'ok';
/** Rename of entry `current` to `wanted` (trimmed): nothing to do, refused (id taken), or allowed. */
export function checkRename(ids: readonly string[], current: string | null, wanted: string | null | undefined): { readonly result: RenameCheck; readonly id: string } {
  const id = (wanted || '').trim();
  if (!current || !id || id === current) return { result: 'unchanged', id };
  if (ids.includes(id)) return { result: 'exists', id };
  return { result: 'ok', id };
}

export type ToolMode = 'absent' | 'none' | 'tier' | 'list' | 'raw';
/** Which tool control fits the raw value. A tier must be written as text naming a pickaxe. */
export function toolMode(v: unknown): ToolMode {
  if (v === undefined || v === null) return 'absent';
  if (Array.isArray(v)) return 'list';
  const s = jstr(v).trim();
  if (!s || s.toUpperCase() === 'NONE') return 'none';
  const m = matchMaterial(s);
  return m && hasOwn(PICKAXE_TIERS, m.name) && typeof v === 'string' ? 'tier' : 'raw';
}
/** The value a tool mode switch writes; 'raw' keeps the current value. */
export function toolModeValue(mode: ToolMode, current: unknown): unknown {
  switch (mode) {
    case 'absent': return undefined;
    case 'none': return 'NONE';
    case 'tier': return 'IRON_PICKAXE';
    case 'list': return ['DIAMOND_PICKAXE'];
    case 'raw': return current;
  }
}
/** Pickaxes from the lowest tier to the highest. */
export const PICKAXES_BY_TIER: readonly string[] = Object.freeze(Object.keys(PICKAXE_TIERS).sort((a, b) => (PICKAXE_TIERS[a] ?? 0) - (PICKAXE_TIERS[b] ?? 0)));

export type WorldsMode = 'none' | 'list' | 'map' | 'raw';
export function worldsMode(v: unknown): WorldsMode {
  if (v === undefined || v === null) return 'none';
  if (Array.isArray(v)) return 'list';
  if (isMap(v)) return 'map';
  return 'raw';
}
/** The value a worlds mode switch writes: list <-> map keep the world names; 'raw' keeps the value. */
export function worldsModeValue(mode: WorldsMode, current: unknown): unknown {
  switch (mode) {
    case 'none': return undefined;
    case 'list': return isMap(current) ? Object.keys(current) : Array.isArray(current) ? current : ['world'];
    case 'map': {
      const val: Record<string, unknown> = {};
      for (const w of Array.isArray(current) ? (current as unknown[]) : ['world']) put(val, jstr(w), {});
      return val;
    }
    case 'raw': return current;
  }
}
/** Renames world `from` to `to` (trimmed), keeping its place; unchanged when `to` is empty, the same or taken. */
export function renameWorld(worlds: Raw, from: string, to: string): Raw {
  const nv = to.trim();
  if (!nv || nv === from || hasOwn(worlds, nv)) return worlds;
  const copy: Record<string, unknown> = {};
  for (const k of Object.keys(worlds)) put(copy, k === from ? nv : k, worlds[k]);
  return copy;
}
/** Name of a world added to a map: `world`, else `world_2`, `world_3`... */
export function newWorldName(worlds: unknown): string {
  const ws = isMap(worlds) ? worlds : {};
  let n = 'world';
  for (let k = 2; hasOwn(ws, n); k++) n = `world_${String(k)}`;
  return n;
}

/** Host select value: the host id when written exactly as one, '*raw' for any other value, '' when absent. */
export function hostSelectValue(raw: unknown): string {
  if (!isMap(raw) || raw.host == null) return '';
  const h = hostById(raw.host);
  return h && typeof raw.host === 'string' && raw.host === h.id ? raw.host : '*raw';
}
/** Boolean select value of a drop flag: '' absent, 'true', 'false', or '*raw' for any other value. */
export function flagSelectValue(v: unknown): '' | 'true' | 'false' | '*raw' {
  return v === undefined ? '' : v === true ? 'true' : v === false ? 'false' : '*raw';
}

/** French summary of an accepted ore's tool. */
export function toolSummary(ore: Ore): string {
  return ore.tool.kind === 'tier' ? ore.tool.tier + ' minimum' : ore.tool.kind === 'list' ? ore.tool.items.join(', ') : 'sans palier d\'outil';
}

/** 'error' when the file is unreadable or the entry is refused on its own. */
export function oreState(res: Validation | null, id: string): 'ok' | 'error' {
  if (!res || res.status === 'empty') return 'error';
  return hasOwn(res.perOre, id) ? 'error' : 'ok';
}

/**
 * Hosts claimed by two entries, as the legacy page finds them: an entry whose refusal message
 * contains "deja pris par" and whose raw host names a known host.
 */
export function hostClashes(res: Validation | null, rawOf: (id: string) => unknown): Set<string> {
  const out = new Set<string>();
  if (!res || res.status === 'empty') return out;
  for (const id of Object.keys(res.perOre)) {
    if (!/deja pris par/.test(res.perOre[id]?.message ?? '')) continue;
    const raw = rawOf(id);
    const h = isMap(raw) ? hostById(raw.host) : null;
    if (h) out.add(h.id);
  }
  return out;
}
