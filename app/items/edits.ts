// Edits of the open entry, pure: each takes the entry and returns a new one or a French refusal. The
// shared rules (setSlotComponent, setShift) apply the plugin's exclusions; this module adds the
// boundary check that no number pack.json cannot hold (Infinity, NaN, beyond a float) ever enters it.
import type { JsonObject } from '../../src/rules/items/common';
import type { Context, Transform } from '../../src/rules/items/constants';
import { parseTurnText, setShift, setSlotComponent } from '../../src/rules/items/edit';
import { round4 } from '../../src/rules/items/editor-state';
import { numberProblem } from './boundary';
import type { SlotComp } from './wording';

export type Edit = { readonly ok: true; readonly entry: JsonObject } | { readonly ok: false; readonly error: string };

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The settings of one context in the entry ({} when none). */
export function slotOf(entry: JsonObject, ctx: Context): Readonly<Record<string, unknown>> {
  const s = entry[ctx];
  return isRecord(s) ? s : {};
}

export const hasOwn = (o: Readonly<Record<string, unknown>>, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** Sets (value null: removes) one component of one context. */
export function editComponent(entry: JsonObject, ctx: Context, comp: SlotComp, value: unknown): Edit {
  const bad = numberProblem(value, `display.${ctx}.${comp}`);
  if (bad !== null) return { ok: false, error: bad };
  const r = setSlotComponent(entry, ctx, comp, value);
  return r.ok ? { ok: true, entry: r.entry } : { ok: false, error: r.error };
}

/** Sets (value null: removes) the entry's shift. */
export function editShift(entry: JsonObject, value: unknown): Edit {
  const bad = numberProblem(value, 'shift');
  if (bad !== null) return { ok: false, error: bad };
  const r = setShift(entry, value);
  return r.ok ? { ok: true, entry: r.entry } : { ok: false, error: r.error };
}

/** The value a component starts from when its box is ticked: the final value drawn now. */
export function initialValue(comp: SlotComp, final: Transform): unknown {
  switch (comp) {
    case 'rotation':
    case 'translation':
    case 'scale':
      return final[comp].map(round4);
    case 'front':
      return true;
    case 'fit':
      return 16;
    case 'turn':
      return [0, 0, 0];
  }
}

/** Ticks (sets from the final value) or unticks (removes) a component. */
export function toggleComponent(entry: JsonObject, ctx: Context, comp: SlotComp, on: boolean, final: Transform): Edit {
  return editComponent(entry, ctx, comp, on ? initialValue(comp, final) : null);
}

/** One axis of a vector component; with `uniform` (scale only) all three axes take the value. */
export function editAxis(entry: JsonObject, ctx: Context, comp: 'rotation' | 'translation' | 'scale' | 'turn', axis: number, value: number, uniform: boolean): Edit {
  const cur = slotOf(entry, ctx)[comp];
  if (!Array.isArray(cur) || cur.length !== 3 || !cur.every((x) => typeof x === 'number')) return { ok: false, error: `${comp} n’est pas réglé dans ce contexte : cocher la case d’abord.` };
  const next: number[] = cur.slice();
  if (comp === 'scale' && uniform) next.fill(value);
  else next[axis] = value;
  return editComponent(entry, ctx, comp, next);
}

/** One axis of the shift ([0, 0, 0] when absent). */
export function editShiftAxis(entry: JsonObject, axis: number, value: number): Edit {
  const cur = entry.shift;
  const next = Array.isArray(cur) && cur.length === 3 ? (cur as number[]).slice() : [0, 0, 0];
  next[axis] = value;
  return editShift(entry, next);
}

/** The turn field: one triple or a list of triples, as text. */
export function editTurnText(entry: JsonObject, ctx: Context, text: string): Edit {
  const p = parseTurnText(text);
  if (!p.ok) return { ok: false, error: p.error };
  return editComponent(entry, ctx, 'turn', p.value);
}
