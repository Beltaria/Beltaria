// Merging pack.json's settings into a model the way the content plugin does: component-wise
// substitution, `turn` pivots composed with the context rotation, `fit` computing translation and
// scale from the turned bounds, then the checks on the merged display. Java float maths is mimicked
// with Math.fround so the values are those the plugin writes.
import { AXES, fail, fr, frVec, ItemRuleError, jsonClone, vec3, type Mat3, type Problem, type Vec3 } from './common';
import { CONTEXTS, LIMITS, type Context, type Display, type Element, type Fits, type Model, type SlotFit, type Transform } from './constants';
import { checkCorner } from './model-reader';

const f = Math.fround;

/** Euler rotations as the plugin composes them: Ry . Rx . Rz, angles in degrees. */
export const Rot = Object.freeze({
  identity(): Mat3 {
    return [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
  },
  matrix(e: Vec3): Mat3 {
    const a = (e[0] * Math.PI) / 180;
    const b = (e[1] * Math.PI) / 180;
    const c = (e[2] * Math.PI) / 180;
    const rz: Mat3 = [
      [Math.cos(c), -Math.sin(c), 0],
      [Math.sin(c), Math.cos(c), 0],
      [0, 0, 1],
    ];
    const rx: Mat3 = [
      [1, 0, 0],
      [0, Math.cos(a), -Math.sin(a)],
      [0, Math.sin(a), Math.cos(a)],
    ];
    const ry: Mat3 = [
      [Math.cos(b), 0, Math.sin(b)],
      [0, 1, 0],
      [-Math.sin(b), 0, Math.cos(b)],
    ];
    return Rot.multiply(ry, Rot.multiply(rx, rz));
  },
  multiply(l: Mat3, r: Mat3): Mat3 {
    const row = (i: 0 | 1 | 2): Vec3 => vec3((j) => l[i][0] * r[0][j] + l[i][1] * r[1][j] + l[i][2] * r[2][j]);
    return [row(0), row(1), row(2)];
  },
  /** Matrix times vector, each result rounded to a float. */
  apply(m: Mat3, v: Vec3): Vec3 {
    return vec3((i) => f(m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]));
  },
  /** Back to Ry . Rx . Rz angles, rounded to a thousandth of a degree as floats (-0 written 0). */
  euler(m: Mat3): Vec3 {
    const x = Math.asin(Math.max(-1, Math.min(1, -m[1][2])));
    let y: number;
    let z: number;
    if (Math.abs(Math.cos(x)) < 1e-6) {
      z = 0;
      y = x > 0 ? Math.atan2(m[0][1], m[0][0]) : Math.atan2(-m[0][1], m[0][0]);
    } else {
      y = Math.atan2(m[0][2], m[2][2]);
      z = Math.atan2(m[1][0], m[1][1]);
    }
    const round = (deg: number): number => {
      const r = f(Math.round(deg * 1000) / 1000);
      return r === 0 ? 0 : r;
    };
    return [round((x * 180) / Math.PI), round((y * 180) / Math.PI), round((z * 180) / Math.PI)];
  },
});

export interface Bounds {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** Box of the elements' corners, element rotations ignored (as the plugin does). */
export function boundsOf(elements: readonly Element[]): Bounds {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  elements.forEach((e) => {
    for (const i of AXES) {
      min[i] = Math.min(min[i] ?? Infinity, e.from[i], e.to[i]);
      max[i] = Math.max(max[i] ?? -Infinity, e.from[i], e.to[i]);
    }
  });
  return { min: vec3((i) => min[i] ?? Infinity), max: vec3((i) => max[i] ?? -Infinity) };
}

/** The box's eight corners, centred on the pivot, turned by `m`, boxed again. */
export function turnedBounds(b: Bounds, m: Mat3): Bounds {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < 8; c++) {
    const p: Vec3 = [
      f(((c & 1) === 0 ? b.min[0] : b.max[0]) - LIMITS.PIVOT),
      f(((c & 2) === 0 ? b.min[1] : b.max[1]) - LIMITS.PIVOT),
      f(((c & 4) === 0 ? b.min[2] : b.max[2]) - LIMITS.PIVOT),
    ];
    const q = Rot.apply(m, p);
    for (const i of AXES) {
      min[i] = Math.min(min[i] ?? Infinity, q[i]);
      max[i] = Math.max(max[i] ?? -Infinity, q[i]);
    }
  }
  return { min: vec3((i) => min[i] ?? Infinity), max: vec3((i) => max[i] ?? -Infinity) };
}

const center = (b: Bounds, i: 0 | 1 | 2): number => f(f(b.min[i] + b.max[i]) / 2);
const extent = (b: Bounds, i: 0 | 1 | 2): number => f(b.max[i] - b.min[i]);

export interface AppliedSlot extends Transform {
  /** Turned bounds used by `fit`, null without `fit`. */
  readonly seen: Bounds | null;
  /** Larger of their width and height, null without `fit`. */
  readonly largest: number | null;
}

/**
 * One context's final transform: components substituted, rotation composed with the pivots,
 * translation and scale computed for `fit`. Does not validate (see mergeEntry).
 */
export function applySlot(slot: SlotFit, base: Transform | null, bounds: Bounds | null): AppliedSlot {
  const ZERO: Vec3 = [0, 0, 0];
  const ONE: Vec3 = [1, 1, 1];
  const contextRotation: Vec3 = slot.rotation ?? (slot.front ? [...LIMITS.GUI_FRONT_ROTATION] : base ? base.rotation : ZERO);
  let translation: Vec3 = slot.translation ?? (base ? base.translation : ZERO);
  let scale: Vec3 = slot.scale ?? (base ? base.scale : ONE);
  let matrix = Rot.matrix(contextRotation);
  let rotation: Vec3 = [...contextRotation];
  if (slot.turns.length) {
    let turned = Rot.identity();
    for (const t of slot.turns) turned = Rot.multiply(Rot.matrix(t), turned); // first pivot rightmost
    matrix = Rot.multiply(matrix, turned);
    rotation = Rot.euler(matrix);
  }
  let seen: Bounds | null = null;
  let largest: number | null = null;
  if (slot.fit > 0) {
    if (!bounds) fail('Ajustement à la case sans géométrie pour le calculer');
    const box = turnedBounds(bounds, matrix);
    seen = box;
    const big = Math.max(extent(box, 0), extent(box, 1));
    largest = big;
    const factor = big > 0 ? f(slot.fit / f(f(LIMITS.GUI_PIXELS_PER_BLOCK * big) / LIMITS.MODEL_UNITS)) : 1;
    scale = [factor, factor, factor];
    translation = vec3((i) => {
      const v = f(0 - f(f(center(box, i) * factor) / 2));
      return Math.abs(v) < 1e-4 ? 0 : v;
    });
  }
  return { rotation: [...rotation], translation: [...translation], scale: [...scale], seen, largest };
}

/** The display components pack.json imposes, "ctx.component", in context order. */
export function overridesOf(fits: Fits): string[] {
  const out: string[] = [];
  CONTEXTS.forEach((ctx) => {
    const s = fits.slots[ctx];
    if (!s) return;
    if (s.rotation || s.front || s.turns.length) out.push(ctx + '.rotation');
    if (s.translation || s.fit > 0) out.push(ctx + '.translation');
    if (s.scale || s.fit > 0) out.push(ctx + '.scale');
  });
  return out;
}

export interface MergeDetail {
  readonly seen: Bounds | null;
  readonly largest: number | null;
}

export interface Merged {
  readonly elements: readonly Element[];
  readonly display: Display;
  readonly bounds: Bounds;
  readonly details: Readonly<Partial<Record<Context, MergeDetail>>>;
  readonly problems: readonly Problem[];
}

/**
 * Shift, substitution and the checks on the result. The plugin stops at the first defect; here all
 * are listed (the first is the one the plugin shows) and the result is computed anyway for a preview.
 */
export function mergeEntry(model: Model, fits: Fits, what: string): Merged {
  const problems: Problem[] = [];
  const sh = fits.shift;
  const moved = (p: Vec3): Vec3 => [f(p[0] + sh[0]), f(p[1] + sh[1]), f(p[2] + sh[2])];
  const elements = model.elements.map((el, i): Element => {
    const out: Element = {
      from: moved(el.from),
      to: moved(el.to),
      faces: el.faces,
      rotation: el.rotation ? { ...el.rotation, origin: moved(el.rotation.origin) } : null,
    };
    try {
      checkCorner(out.from, `${what} : élément ${String(i)} hors bornes après décalage ${frVec(sh)}, coin 'from'`);
      checkCorner(out.to, `${what} : élément ${String(i)} hors bornes après décalage ${frVec(sh)}, coin 'to'`);
    } catch (e) {
      if (!(e instanceof ItemRuleError)) throw e;
      problems.push({ text: e.message });
    }
    return out;
  });
  const bounds = boundsOf(elements);
  const display: Partial<Record<Context, Transform>> = {};
  const details: Partial<Record<Context, MergeDetail>> = {};
  CONTEXTS.forEach((c) => {
    const t = model.display[c];
    // Copied through JSON like the legacy page, so a -0 from model.json becomes 0.
    if (t) display[c] = jsonClone(t);
  });
  CONTEXTS.forEach((c) => {
    const slot = fits.slots[c];
    if (!slot) return;
    const r = applySlot(slot, display[c] ?? null, bounds);
    details[c] = { seen: r.seen, largest: r.largest };
    display[c] = { rotation: r.rotation, translation: r.translation, scale: r.scale };
    r.scale.forEach((v, i) => {
      if (!(v > 0)) problems.push({ text: `${what} : display.${c} : échelle ${fr(v)} à l'indice ${String(i)}, strictement positive attendue` });
    });
  });
  CONTEXTS.forEach((c) => {
    const t = display[c];
    if (!t) return;
    for (const i of AXES) {
      if (Math.abs(t.translation[i]) > LIMITS.MAX_TRANSLATION) {
        problems.push({
          text: `${what} : display.${c}.translation[${String(i)}] = ${fr(t.translation[i])} hors de [-24 ; 24] (le client 1.8 la tronquerait) : décaler la géométrie (shift) à la place`,
        });
      }
      if (t.scale[i] > LIMITS.MAX_SCALE) {
        problems.push({ text: `${what} : display.${c}.scale[${String(i)}] = ${fr(t.scale[i])} au-delà de 4 (le client 1.8 la tronquerait)` });
      }
    }
  });
  return { elements, display, bounds, details, problems };
}
