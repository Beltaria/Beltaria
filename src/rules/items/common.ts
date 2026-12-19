// Shared helpers of the item rules: the error type, plain-object guards and the French number format
// used in every message.

/** A rule refused the input. `message` is the French text a screen shows as is. */
export class ItemRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ItemRuleError';
  }
}

/** One problem found while assembling an entry: the French text shown to the user. */
export interface Problem {
  readonly text: string;
}

export type JsonObject = Readonly<Record<string, unknown>>;

/** A three-number vector (x, y, z). */
export type Vec3 = readonly [number, number, number];
/** A 3x3 matrix, row-major: m[row][column]. */
export type Mat3 = readonly [Vec3, Vec3, Vec3];
/** A 4x4 matrix, column-major (16 numbers, OpenGL order). */
export type Mat4 = readonly number[];

export type Axis3 = 0 | 1 | 2;
export const AXES: readonly Axis3[] = [0, 1, 2];

/** Builds a vector from one function of the axis. */
export function vec3(fn: (i: Axis3) => number): Vec3 {
  return [fn(0), fn(1), fn(2)];
}

export function fail(message: string): never {
  throw new ItemRuleError(message);
}

export function isObj(v: unknown): v is JsonObject {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function has(o: object, k: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, k);
}

/** Element `k` of a number array whose length the caller has already established. */
export function at(a: readonly number[], k: number): number {
  const v = a[k];
  if (v === undefined) throw new ItemRuleError(`index ${String(k)} hors du tableau (${String(a.length)} valeurs)`);
  return v;
}

// The lib typing says `string`, but undefined, functions and symbols give undefined.
const stringify = JSON.stringify as (v: unknown) => string | undefined;

/** `String(JSON.stringify(v))`: "undefined" for undefined and functions, as the legacy page writes them. */
export function jsonText(v: unknown): string {
  return stringify(v) ?? 'undefined';
}

/** A number written the French way, without rounding noise: 6 decimals at most, -0 as 0, comma separator. */
export function fr(v: unknown): string {
  // JSON.stringify returns undefined for undefined and functions: written as "undefined".
  if (typeof v !== 'number') return jsonText(v);
  const r = Math.round(v * 1e6) / 1e6;
  return String(Object.is(r, -0) ? 0 : r).replace('.', ',');
}

export function frVec(a: readonly unknown[]): string {
  return '[' + a.map(fr).join(' ; ') + ']';
}

/** Deep copy through JSON, the way every legacy edit copies an entry (drops undefined and functions). */
export function jsonClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
