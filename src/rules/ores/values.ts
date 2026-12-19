// Java value semantics the ore loader relies on: integer vs decimal numbers, Double.toString,
// Number.intValue, String.valueOf of lists and maps, and the configuration sections of the
// server's YAML loader (dotted paths, null removes a key). Pure: no DOM, no globals.

/** A YAML decimal (java.lang.Double), kept apart from integers so it prints the Java way ("2.0"). */
export class JDouble {
  constructor(readonly v: number) {
    Object.freeze(this);
  }
  valueOf(): number { return this.v; }
  toJSON(): number { return this.v; }
}

/** A configuration section: entries in file order, path from the root joined with dots. */
export class Section {
  readonly map: ReadonlyMap<string, unknown> = new Map<string, unknown>();
  constructor(readonly path: string) {}
  toString(): string {
    return `MemorySection[path='${this.path}', root='YamlConfiguration']`;
  }
}

/** Write access to a section while it is being built; sections are read-only once returned. */
const entries = (s: Section): Map<string, unknown> => s.map as Map<string, unknown>;

export const isNum = (v: unknown): v is number | JDouble => typeof v === 'number' || v instanceof JDouble;
export const numOf = (v: number | JDouble): number => (v instanceof JDouble ? v.v : v);

/**
 * A YAML mapping as the loader hands it over: any object that is not a list, a decimal, a date
 * or a section. Typed arrays (a `!!binary` value) count as mappings, as in the legacy page.
 */
export function isMap(v: unknown): v is Readonly<Record<string, unknown>> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof JDouble) && !(v instanceof Date) && !(v instanceof Section);
}

export const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** String.trim of Java: strips every char <= U+0020 at both ends. */
export function javaTrim(s: string): string {
  // eslint-disable-next-line no-control-regex -- Java's trim strips exactly the control chars and the space
  return s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '');
}

/** Double.toString: "65.0", "0.25", "1.0E10", "NaN", "Infinity". */
export function javaDouble(d: number): string {
  if (Number.isNaN(d)) return 'NaN';
  if (d === Infinity) return 'Infinity';
  if (d === -Infinity) return '-Infinity';
  if (d === 0) return Object.is(d, -0) ? '-0.0' : '0.0';
  const a = Math.abs(d);
  if (a >= 1e-3 && a < 1e7) {
    const s = String(d);
    return s.includes('.') ? s : s + '.0';
  }
  const [m = '', e = ''] = d.toExponential().split('e');
  return (m.includes('.') ? m : m + '.0') + 'E' + String(Number(e));
}

/** Number.intValue: Integer / Long wrap to 32 bits; Double uses Java's saturating conversion. */
export function intValue(v: number | JDouble): number {
  if (v instanceof JDouble) {
    const d = v.v;
    if (Number.isNaN(d)) return 0;
    if (d >= 2147483647) return 2147483647;
    if (d <= -2147483648) return -2147483648;
    return Math.trunc(d);
  }
  if (Number.isSafeInteger(v)) return v | 0;
  return Number.isFinite(v) ? Number(BigInt.asIntN(32, BigInt(Math.trunc(v)))) : 0;
}

const p2 = (n: number): string => String(n).padStart(2, '0');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** Date.toString of Java ("Tue Jan 02 01:00:00 CET 2024"), in the local time zone of the runtime. */
export function javaDate(d: Date): string {
  let zone: string;
  try {
    zone = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(d).find((x) => x.type === 'timeZoneName')?.value ?? '';
  } catch {
    zone = '';
  }
  if (!/^[A-Z]{2,5}$/.test(zone)) {
    const o = -d.getTimezoneOffset();
    zone = 'GMT' + (o >= 0 ? '+' : '-') + p2(Math.floor(Math.abs(o) / 60)) + ':' + p2(Math.abs(o) % 60);
  }
  return `${DAYS[d.getDay()] ?? ''} ${MONTHS[d.getMonth()] ?? ''} ${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())} ${zone} ${String(d.getFullYear())}`;
}

/** String.valueOf of Java: List "[a, b]", Map "{a=b}", Double "2.0", Integer "2", null "null". */
export function jstr(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (v instanceof Section) return v.toString();
  if (v instanceof JDouble) return javaDouble(v.v);
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return '[' + v.map(jstr).join(', ') + ']';
  if (v instanceof Date) return javaDate(v);
  if (isMap(v)) return '{' + Object.keys(v).map((k) => k + '=' + jstr(v[k])).join(', ') + '}';
  return toText(v);
}

/** String(v) of any value (strings, numbers, bigints and the rest). */
export function toText(v: unknown): string {
  return typeof v === 'string' ? v : String(v);
}

// ---------- Sections: what the server's YAML loader builds from the parsed mapping ----------

const childPath = (sec: Section, key: string): string => (sec.path ? sec.path + '.' + key : key);

/** A dotted path creates the intermediate sections. */
function walk(sec: Section, parts: readonly string[]): Section {
  let s = sec;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i] ?? '';
    let c = s.map.get(key);
    if (!(c instanceof Section)) {
      c = new Section(childPath(s, key));
      entries(s).set(key, c);
    }
    s = c as Section;
  }
  return s;
}

/** Section.set: a null value removes the key (this is what erases "world:" with no value). */
function sectionSet(sec: Section, path: string, value: unknown): void {
  const parts = path.split('.');
  const s = walk(sec, parts);
  const last = parts[parts.length - 1] ?? '';
  if (value === null || value === undefined) entries(s).delete(last);
  else entries(s).set(last, value);
}

function createSection(sec: Section, path: string): Section {
  const parts = path.split('.');
  const s = walk(sec, parts);
  const last = parts[parts.length - 1] ?? '';
  const n = new Section(childPath(s, last));
  entries(s).set(last, n);
  return n;
}

/** The loader's convertMapsToSections: nested mappings become sections, keys may be dotted paths. */
export function sectionsOf(input: Readonly<Record<string, unknown>>): Section {
  const root = new Section('');
  const convert = (obj: Readonly<Record<string, unknown>>, sec: Section): void => {
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (isMap(v)) convert(v, createSection(sec, k));
      else sectionSet(sec, k, v);
    }
  };
  convert(input, root);
  return root;
}

/** A detached section holding one entry, for checking an entry as if it were alone in the file. */
export function sectionWith(key: string, value: unknown): Section {
  const s = new Section('');
  entries(s).set(key, value);
  return s;
}

/** An empty section at `path`, what the loader returns for an absent block. */
export const emptySection = (parent: Section, key: string): Section => new Section(childPath(parent, key));

/** Section.get with a dotted path; null when absent. */
export function sget(sec: Section, key: string): unknown {
  const parts = key.split('.');
  let s: unknown = sec;
  for (let i = 0; i < parts.length - 1; i++) {
    s = (s as Section).map.get(parts[i] ?? '');
    if (!(s instanceof Section)) return null;
  }
  const v = (s as Section).map.get(parts[parts.length - 1] ?? '');
  return v === undefined ? null : v;
}

export const contains = (sec: Section, key: string): boolean => sget(sec, key) != null;
export function getString(sec: Section, key: string): string | null {
  const v = sget(sec, key);
  return v != null ? jstr(v) : null;
}
export function getInt(sec: Section, key: string, def: number): number {
  const v = sget(sec, key);
  return isNum(v) ? intValue(v) : def;
}
export function getDouble(sec: Section, key: string, def: number): number {
  const v = sget(sec, key);
  return isNum(v) ? numOf(v) : def;
}
export function getBoolean(sec: Section, key: string, def: boolean): boolean {
  const v = sget(sec, key);
  return typeof v === 'boolean' ? v : def;
}
/** Section.getStringList: strings and primitives only, everything else dropped. */
export function getStringList(sec: Section, key: string): string[] {
  const v = sget(sec, key);
  if (!Array.isArray(v)) return [];
  return v.filter((x) => typeof x === 'string' || typeof x === 'boolean' || isNum(x)).map(jstr);
}
