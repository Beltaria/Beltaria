// Editing a pack.json entry with the plugin's exclusions applied: every edit returns a new object,
// unknown keys and key order kept.
import { has, isObj, jsonClone, type JsonObject } from './common';
import { CONTEXTS, isContext, LIMITS } from './constants';

export const SLOT_KEYS = Object.freeze(['rotation', 'front', 'translation', 'scale', 'fit', 'turn'] as const);
export type SlotKey = (typeof SLOT_KEYS)[number];

export type EditResult =
  | { readonly ok: true; readonly entry: JsonObject }
  | { readonly ok: false; readonly entry: unknown; readonly error: string };

/** Three finite numbers. */
export function isVec3(v: unknown): v is readonly [number, number, number] {
  return Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));
}

function isTurn(value: unknown): boolean {
  return isVec3(value) || (Array.isArray(value) && value.length > 0 && value.every(isVec3));
}

/**
 * Sets (or removes, value null) one component of one context. Refuses what the plugin would refuse:
 * front with rotation, fit with translation or scale, fit outside ]0 ; 32], scale <= 0.
 */
export function setSlotComponent(entry: unknown, ctx: string, comp: string, value: unknown): EditResult {
  const no = (error: string): EditResult => ({ ok: false, entry, error });
  if (!isContext(ctx)) return no(`contexte « ${ctx} » inconnu : BC ne lit que ${CONTEXTS.join(', ')}`);
  if (!(SLOT_KEYS as readonly string[]).includes(comp)) return no(`composante « ${comp} » inconnue (${SLOT_KEYS.join(', ')})`);
  const out = jsonClone((entry || {}) as Record<string, unknown>);
  const current = out[ctx];
  const slot: Record<string, unknown> = isObj(current) ? { ...current } : {};
  if (value == null || (comp === 'front' && value === false)) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- comp is one of SLOT_KEYS
    delete slot[comp];
  } else {
    if (comp === 'rotation' && slot.front === true) return no(`${ctx} : « rotation » refusée, « front » l'exclut (front impose -30 / 135 / 0)`);
    if (comp === 'front' && has(slot, 'rotation')) return no(`${ctx} : « front » refusé, une « rotation » est déjà donnée`);
    if (comp === 'fit' && (has(slot, 'translation') || has(slot, 'scale'))) return no(`${ctx} : « fit » refusé, il calcule translation et scale : retirer celles-ci d'abord`);
    if ((comp === 'translation' || comp === 'scale') && has(slot, 'fit')) return no(`${ctx} : « ${comp} » refusée, « fit » la calcule déjà`);
    if (comp === 'front' && value !== true) return no(`${ctx}.front : true ou false attendu`);
    if ((comp === 'rotation' || comp === 'translation' || comp === 'scale') && !isVec3(value)) return no(`${ctx}.${comp} : trois nombres attendus`);
    if (comp === 'scale' && isVec3(value) && value.some((v) => !(v > 0))) return no(`${ctx}.scale : échelle strictement positive attendue (BC refuse 0 et le négatif)`);
    if (comp === 'fit' && !(typeof value === 'number' && value > 0 && value <= LIMITS.MAX_FIT)) return no(`${ctx}.fit : entre 0 (exclu) et 32 pixels`);
    if (comp === 'turn' && !isTurn(value)) return no(`${ctx}.turn : triplet, ou liste de triplets, attendu`);
    slot[comp] = jsonClone(value);
  }
  // A context left empty is removed. The rebuilt slot keeps its key order; `out` keeps the entry's.
  if (Object.keys(slot).length) setOn(out, ctx, slot);
  else {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- ctx is one of CONTEXTS
    delete out[ctx];
  }
  return { ok: true, entry: out };
}

/** shift [x, y, z] in sixteenths of a block, or null to remove it. */
export function setShift(entry: unknown, value: unknown): EditResult {
  const out = jsonClone((entry || {}) as Record<string, unknown>);
  if (value == null) {
    delete out.shift;
    return { ok: true, entry: out };
  }
  if (!isVec3(value)) return { ok: false, entry, error: 'shift : trois nombres attendus' };
  setOn(out, 'shift', [...value]);
  return { ok: true, entry: out };
}

/**
 * A primitive entry (true, 5, "x") cannot take a key: a TypeError, as in the legacy page (strict
 * mode). The caller only passes objects read from pack.json; kept as is.
 */
function setOn(out: unknown, key: string, value: unknown): void {
  if (typeof out !== 'object' || out === null) throw new TypeError(`Cannot create property '${key}' on ${typeof out} '${String(out)}'`);
  (out as Record<string, unknown>)[key] = value;
}

export type TurnParse = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string };

/** "0, 0, -45" ; "0,90,0 ; 0,0,-45" ; or JSON ([0,0,-45] / [[0,90,0],[0,0,-45]]). */
export function parseTurnText(text: unknown): TurnParse {
  // Any value is stringified as the legacy page does (an object reads "[object Object]" and is refused).
  // eslint-disable-next-line @typescript-eslint/no-base-to-string
  const s = String(text || '').trim();
  if (!s) return { ok: true, value: null };
  let v: unknown;
  if (s.startsWith('[')) {
    try {
      v = JSON.parse(s);
    } catch {
      return { ok: false, error: 'turn : JSON illisible' };
    }
  } else {
    const groups = s
      .split(/[;|]/)
      .map((g) => g.trim())
      .filter(Boolean)
      .map((g) =>
        g
          .split(/[\s,]+/)
          .filter(Boolean)
          .map((x) => Number(x.replace(/^\+/, ''))),
      );
    v = groups.length === 1 ? groups[0] : groups;
  }
  if (isTurn(v)) return { ok: true, value: v };
  return { ok: false, error: 'turn : triplet (ex. 0, 0, -45) ou liste de triplets séparés par « ; » attendu' };
}
