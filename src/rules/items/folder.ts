// Finding entries in a loaded folder tree: pack.json, <category>/<id>/ entries, ores/<host>/,
// armor/<set>/ layers, loose files, and which image each texture reference uses. Paths and file
// contents come from the user's folder and are untrusted: they are matched, never executed.
import { isObj } from './common';
import { CATEGORIES, CONTEXTS, ID_PATTERN, type Context, type Model, type Transform } from './constants';
import type { BuildResult } from './build-entry';
import { identityT, vanillaDisplay, type VanillaDisplay } from './vanilla';

export interface EntryPath {
  readonly category: string;
  readonly id: string;
  readonly file: string;
  readonly root: string;
}

/** { category, id, file, root } when the path is <...>/<category>/<id>/<file>, else null. */
export function entryPath(path: unknown): EntryPath | null {
  const parts = String(path).replace(/\\/g, '/').split('/').filter(Boolean);
  for (let i = parts.length - 3; i >= 0; i--) {
    const c = parts[i] as string;
    if ((CATEGORIES as readonly string[]).includes(c) && i + 3 === parts.length) {
      return { category: c, id: parts[i + 1] as string, file: parts[i + 2] as string, root: parts.slice(0, i).join('/') };
    }
  }
  return null;
}

export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** First frame of an animated texture (.png.mcmeta): square by default, frames[0] when given. */
export function firstFrame(w: number, h: number, mcmeta: unknown): Frame {
  const anim = isObj(mcmeta) && isObj(mcmeta.animation) ? mcmeta.animation : null;
  if (!anim) return { x: 0, y: 0, w, h };
  const fw = typeof anim.width === 'number' ? anim.width : w;
  const fh = typeof anim.height === 'number' ? anim.height : fw;
  const perRow = Math.max(1, Math.floor(w / fw));
  let index = 0;
  const frames = anim.frames;
  if (Array.isArray(frames) && frames.length) {
    const fr0: unknown = frames[0];
    index = typeof fr0 === 'number' ? fr0 : isObj(fr0) && typeof fr0.index === 'number' ? fr0.index : 0;
  }
  return { x: (index % perRow) * fw, y: Math.floor(index / perRow) * fh, w: Math.min(fw, w), h: Math.min(fh, h) };
}

/** A loaded path: forward slashes, no leading "./" or "/". */
export function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

/** The pack.json to use: outside any entry folder, the shallowest, then the shortest; null if none. */
export function findPackPath(paths: readonly string[]): string | null {
  const packs = paths
    .filter((p) => p === 'pack.json' || p.endsWith('/pack.json'))
    .filter((p) => !entryPath(p))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
  return packs[0] ?? null;
}

export type PackRead = { readonly ok: true; readonly pack: Readonly<Record<string, unknown>> } | { readonly ok: false; readonly detail: string };

/** pack.json's text read as the plugin would: a JSON object at the root, else the whole pack is refused. */
export function readPackText(text: string): PackRead {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
  if (!isObj(v)) return { ok: false, detail: 'objet attendu à la racine' };
  return { ok: true, pack: v };
}

export interface FolderEntry {
  readonly key: string;
  readonly category: string;
  readonly id: string;
  /** Folder prefix of the entry's files (ending with "/" or empty), null when pack.json declares it without a folder. */
  readonly dir: string | null;
  readonly names: readonly string[];
  readonly loose: boolean;
  readonly hasModel: boolean;
  readonly declared: boolean;
}

export interface FolderIndex {
  readonly entries: readonly FolderEntry[];
  /** Loose files were loaded without their folder and pack.json does not declare the guessed id. */
  readonly looseUndeclared: boolean;
}

/** Folders of the pack tree this tool does not handle: their textures are not loose files of an entry. */
const OTHER_DIRS = /(^|\/)(ores|armor|entities|glyphs|assets)\//;
const LOOSE_FILE = /(^|\/)(model\.json|texture(_\d+)?\.png(\.mcmeta)?|texture[^/]*\.png(\.mcmeta)?|bow_[^/]*\.png|icon\.png)$/;

function section(pack: Readonly<Record<string, unknown>> | null, c: string): Readonly<Record<string, unknown>> | null {
  if (!pack) return null;
  const sec = pack[c];
  return isObj(sec) ? sec : null;
}

function ownKey(o: object | null, k: string): boolean {
  return o !== null && Object.prototype.hasOwnProperty.call(o, k);
}

interface Building {
  key: string;
  category: string;
  id: string;
  dir: string | null;
  names: string[];
  loose: boolean;
}

/**
 * Entries of a loaded tree: <category>/<id>/ folders, ores/<host>/ folders, entries pack.json
 * declares without a folder, or loose files of a single entry. Sorted by category (ores last) then id.
 */
export function indexEntries(paths: readonly string[], pack: Readonly<Record<string, unknown>> | null): FolderIndex {
  const byKey = new Map<string, Building>();
  let loose: string[] = [];
  const add = (key: string, b: () => Building): Building => {
    let e = byKey.get(key);
    if (!e) {
      e = b();
      byKey.set(key, e);
    }
    return e;
  };
  paths.forEach((p) => {
    const e = entryPath(p);
    if (e) {
      const key = `${e.category}/${e.id}`;
      add(key, () => ({ key, category: e.category, id: e.id, dir: p.slice(0, p.length - e.file.length), names: [], loose: false })).names.push(e.file);
    } else if (!OTHER_DIRS.test(p) && LOOSE_FILE.test(p)) {
      loose.push(p);
    }
  });
  paths.forEach((p) => {
    const m = /(?:^|\/)ores\/([^/]+)\/([^/]+)$/.exec(p);
    if (!m) return;
    const host = m[1] as string;
    const file = m[2] as string;
    const key = `ores/${host}`;
    add(key, () => ({ key, category: 'ores', id: host, dir: p.slice(0, p.length - file.length), names: [], loose: false })).names.push(file);
  });
  // Loose files only make sense without a <category>/<id>/ tree loaded beside them.
  if (byKey.size) loose = [];
  if (pack) {
    CATEGORIES.forEach((c) => {
      const sec = section(pack, c);
      if (sec) {
        Object.keys(sec).forEach((id) => {
          const key = `${c}/${id}`;
          add(key, () => ({ key, category: c, id, dir: null, names: [], loose: false }));
        });
      }
    });
    const ores = section(pack, 'ores');
    if (ores) {
      Object.keys(ores).forEach((id) => {
        add(`ores/${id}`, () => ({ key: `ores/${id}`, category: 'ores', id, dir: null, names: [], loose: false }));
      });
    }
  }
  const catOrder = (c: string): number => (c === 'ores' ? CATEGORIES.length : (CATEGORIES as readonly string[]).indexOf(c));
  const list: Building[] = [...byKey.values()].sort((a, b) => catOrder(a.category) - catOrder(b.category) || a.id.localeCompare(b.id));
  let looseUndeclared = false;
  if (loose.length) {
    const dirOf = (p: string): string => p.slice(0, p.lastIndexOf('/') + 1);
    const dirs = [...new Set(loose.map(dirOf))];
    const dir = dirs.sort((a, b) => a.length - b.length)[0] ?? '';
    const names = loose.filter((p) => dirOf(p) === dir).map((p) => p.slice(dir.length));
    const guessId = dir ? (dir.split('/').filter(Boolean).pop() ?? '') : '';
    let category = 'wings';
    const id = ID_PATTERN.test(guessId) ? guessId : 'mon_entree';
    if (pack) {
      // A truthy value under the id (property lookup, prototype chain included), as the legacy page tests it.
      const found = CATEGORIES.find((c) => {
        const sec = truthyObject(pack[c]);
        return sec !== null && Boolean((sec as Record<string, unknown>)[id]);
      });
      if (found) category = found;
    }
    list.unshift({ key: '*loose', category, id, dir, names, loose: true });
    const declaredHere = pack !== null && CATEGORIES.some((c) => ownKey(truthyObject(pack[c]), id));
    looseUndeclared = pack !== null && !declaredHere;
  }
  const entries = list.map(
    (e): FolderEntry => ({
      ...e,
      hasModel: e.names.includes('model.json'),
      declared: pack !== null && ownKey(truthyObject(pack[e.category]), e.id),
    }),
  );
  return { entries, looseUndeclared };
}

/** A truthy section value as an object for hasOwnProperty (strings and arrays included, as the legacy page). */
function truthyObject(v: unknown): object | null {
  if (!v) return null;
  return Object(v) as object;
}

export interface ArmorSet {
  readonly name: string;
  /** Path of the layer-1 image (layer_1.png, else layer.png), null when missing. */
  readonly l1: string | null;
  readonly l2: string | null;
  /** French reason the set cannot be shown, '' when complete. */
  readonly problem: string;
}

/** Armor sets of the tree: armor/<set>/layer_1.png + layer_2.png, or layer.png for both. Sorted by name. */
export function indexArmor(paths: readonly string[]): ArmorSet[] {
  const found = new Map<string, Map<string, string>>();
  paths.forEach((p) => {
    const m = /(?:^|\/)armor\/([^/]+)\/(layer(?:_[12])?\.png)$/.exec(p);
    if (!m) return;
    const name = m[1] as string;
    let f = found.get(name);
    if (!f) {
      f = new Map();
      found.set(name, f);
    }
    f.set(m[2] as string, p);
  });
  return [...found.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const f = found.get(name) ?? new Map<string, string>();
      const l1 = f.get('layer_1.png') || f.get('layer.png') || null;
      const l2 = f.get('layer_2.png') || f.get('layer.png') || null;
      const problem = !l1 ? 'layer_1.png absente (ni layer.png)' : !l2 ? 'layer_2.png absente (ni layer.png)' : '';
      return { name, l1, l2, problem };
    });
}

/** The texture slot a file feeds: '' for texture.png, '_<n>' for texture_<n>.png, null otherwise. */
export function textureSlot(name: string): string | null {
  const m = /^texture(_\d+)?\.png$/.exec(name);
  return m ? (m[1] ?? '') : null;
}

/** The image shown for an entry without model.json: texture.png, else bow_standby.png, else the first bow_*.png. */
export function flatImageName(names: readonly string[]): string | null {
  if (names.includes('texture.png')) return 'texture.png';
  return names.find((n) => /^bow_.*\.png$/.test(n) && n === 'bow_standby.png') || names.find((n) => /^bow_.*\.png$/.test(n)) || null;
}

/**
 * The texture slot a face reference uses: '#0' -> textures['0'] = './texture[_n]' -> slot '' or '_n'.
 * References are followed at most 8 times. An ore's item reads './<host>', the host's texture.png
 * (slot ''). null: the client shows its missing-texture checkerboard.
 */
export function textureSlotFor(ref: string, model: Pick<Model, 'textures'>, oreHost?: string | null): string | null {
  let v: string | undefined = ref;
  for (let i = 0; i < 8 && v && v.startsWith('#'); i++) {
    const k = v.slice(1);
    v = Object.prototype.hasOwnProperty.call(model.textures, k) ? model.textures[k] : undefined;
  }
  const m = /^\.\/texture(_\d+)?$/.exec(v ?? '');
  if (m) return m[1] ?? '';
  if (oreHost && v === './' + oreHost) return '';
  return null;
}

export interface CurrentDisplay {
  readonly gui3d: boolean;
  readonly display: Readonly<Record<Context, Transform>>;
  readonly vanilla?: VanillaDisplay;
}

/**
 * What the preview draws: the merged display (identity where nothing is written), or the vanilla
 * placements of a flat item when an image is loaded; null otherwise.
 */
export function currentDisplay(r: BuildResult | null, hasFlatImage: boolean): CurrentDisplay | null {
  if (!r) return null;
  if (r.merged) {
    const merged = r.merged;
    const d = {} as Record<Context, Transform>;
    CONTEXTS.forEach((ctx) => {
      d[ctx] = merged.display[ctx] ?? identityT();
    });
    return { gui3d: true, display: d };
  }
  if (r.flat && hasFlatImage) {
    const v = vanillaDisplay(r.entry ? r.entry.material : null);
    return { gui3d: false, display: v.display, vanilla: v };
  }
  return null;
}
