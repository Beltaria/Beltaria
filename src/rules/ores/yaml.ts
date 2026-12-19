// YAML as the server reads ores.yml: YAML 1.1 bools, ints and floats (SnakeYAML 1.33 resolvers),
// later duplicate keys win, decimals kept as JDouble. A syntax error or a non-mapping root yields
// an EMPTY configuration, which the server then starts with zero ores.
import { DEFAULT_SCHEMA, Type, load as yamlLoad, type Schema } from 'js-yaml';
import { JDouble, isMap, javaDouble, sectionsOf, toText, type Section } from './values';

const BOOL = /^(?:yes|Yes|YES|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)$/;
const INT = /^(?:[-+]?0b_*[0-1]+[0-1_]*|[-+]?0_*[0-7]+[0-7_]*|[-+]?(?:0|[1-9][0-9_]*)|[-+]?0x_*[0-9a-fA-F]+[0-9a-fA-F_]*|[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+)$/;
const FLOAT = /^(?:(?:[-+]?(?:[0-9][0-9_]*)\.[0-9_]*(?:[eE][-+]?[0-9]+)?)|(?:[-+]?(?:[0-9][0-9_]*)(?:[eE][-+]?[0-9]+))|(?:[-+]?\.[0-9_]+(?:[eE][-+]?[0-9]+)?)|(?:[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*)|(?:[-+]?\.(?:inf|Inf|INF))|(?:\.(?:nan|NaN|NAN)))$/;

const sexa = (s: string): number => s.split(':').reduce((acc, d) => acc * 60 + Number(d), 0);

/** Splits a leading sign off a scalar whose underscores are already removed. */
function signed(d: string): { sign: number; v: string } {
  const v = d.replace(/_/g, '');
  if (v.startsWith('-')) return { sign: -1, v: v.slice(1) };
  if (v.startsWith('+')) return { sign: 1, v: v.slice(1) };
  return { sign: 1, v };
}

const boolType = new Type('tag:yaml.org,2002:bool', {
  kind: 'scalar',
  resolve: (d: unknown) => typeof d === 'string' && BOOL.test(d),
  construct: (d: string) => /^(?:yes|Yes|YES|true|True|TRUE|on|On|ON)$/.test(d),
  predicate: (o: unknown) => typeof o === 'boolean',
  represent: (o: object) => ((o as unknown as boolean) ? 'true' : 'false'),
});

const intType = new Type('tag:yaml.org,2002:int', {
  kind: 'scalar',
  resolve: (d: unknown) => typeof d === 'string' && INT.test(d),
  construct: (d: string) => {
    const { sign, v } = signed(d);
    let n: number;
    if (v === '0') n = 0;
    else if (v.startsWith('0b')) n = parseInt(v.slice(2), 2);
    else if (v.startsWith('0x')) n = parseInt(v.slice(2), 16);
    else if (v.startsWith('0')) n = parseInt(v.slice(1), 8);
    else if (v.includes(':')) n = sexa(v);
    else n = Number(v);
    return sign * n;
  },
  predicate: (o: unknown) => typeof o === 'number' && Number.isInteger(o),
  represent: (o: object) => toText(o),
});

const floatType = new Type('tag:yaml.org,2002:float', {
  kind: 'scalar',
  resolve: (d: unknown) => typeof d === 'string' && FLOAT.test(d),
  construct: (d: string) => {
    const { sign, v } = signed(d);
    const low = v.toLowerCase();
    if (low === '.inf') return new JDouble(sign * Infinity);
    if (low === '.nan') return new JDouble(NaN);
    if (v.includes(':')) {
      const parts = v.split(':');
      const last = Number(parts.pop());
      return new JDouble(sign * (parts.reduce((a, x) => a * 60 + Number(x), 0) * 60 + last));
    }
    return new JDouble(sign * Number(v));
  },
  instanceOf: JDouble,
  represent: (o: object) => javaDouble((o as JDouble).v),
});

/** js-yaml's default schema with the YAML 1.1 implicit resolvers of the server added. */
export const ORES_SCHEMA: Schema = DEFAULT_SCHEMA.extend({ implicit: [boolType, intType, floatType] });

export type Loaded =
  | { readonly kind: 'empty'; readonly message: string; readonly line: number | null }
  | { readonly kind: 'ok'; readonly root: Section; readonly data: Readonly<Record<string, unknown>> };

interface YamlErrorLike { readonly reason?: unknown; readonly message?: unknown; readonly mark?: { readonly line?: unknown } }

/** Parses ores.yml text. Never throws: a syntax error is reported as an empty configuration. */
export function load(text: string | null | undefined): Loaded {
  let data: unknown;
  try {
    // json: duplicate keys do not throw, the last one wins (as the server's parser does).
    data = yamlLoad(text ?? '', { schema: ORES_SCHEMA, json: true });
  } catch (e) {
    const err = (e ?? {}) as YamlErrorLike;
    const line = typeof err.mark?.line === 'number' ? err.mark.line + 1 : null;
    const reason = typeof err.reason === 'string' && err.reason ? err.reason : String(err.message ?? e);
    return { kind: 'empty', message: reason, line };
  }
  if (data === null || data === undefined) data = {};
  if (!isMap(data)) return { kind: 'empty', message: 'Top level is not a Map.', line: 1 };
  return { kind: 'ok', root: sectionsOf(data), data };
}
