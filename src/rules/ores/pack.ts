// The pack side of ores: pack.json's ores section, the ores/<host>/texture.png folders, and
// texture animation (.mcmeta of the 1.8.9 client). Pure: file lists and decoded sizes in, data out.
import { HOST_NAMES, hostById } from './catalog';
import type { Ore } from './config';
import { hasOwn, isMap } from './values';

export type PackProblemRule = 'foldersOres' | 'oresNotObject' | 'unknownHost' | 'entryNotObject';
export interface PackProblem {
  /** The pack builder's message (French, without accents). */
  readonly text: string;
  readonly rule: PackProblemRule;
}

/** Defects of pack.json that refuse the WHOLE pack build. */
export function packOresProblems(pack: unknown): PackProblem[] {
  const out: PackProblem[] = [];
  if (!isMap(pack)) return out;
  const folders = pack.folders;
  if (isMap(folders) && hasOwn(folders, 'ores') && (typeof folders.ores !== 'string' || folders.ores === '')) {
    out.push({ text: 'pack.json : ores : chaine non vide attendue', rule: 'foldersOres' });
  }
  if (hasOwn(pack, 'ores')) {
    const ores = pack.ores;
    if (!isMap(ores)) out.push({ text: 'pack.json : ores doit etre un objet identifiant -> reglages', rule: 'oresNotObject' });
    else {
      for (const k of Object.keys(ores)) {
        const what = 'pack.json : ores.' + k;
        if (!hostById(k)) out.push({ text: what + ' : aucun bloc hote de ce nom. Hotes possibles : ' + HOST_NAMES, rule: 'unknownHost' });
        else if (!isMap(ores[k])) out.push({ text: what + ' : objet attendu', rule: 'entryNotObject' });
      }
    }
  }
  return out;
}

// ---------- Files ----------

/** Path as a key: forward slashes, no leading "./" or "/". */
export const normPath = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');

/** Zip entries the loader ignores: directories and macOS resource forks. */
export const skippedZipEntry = (name: string): boolean => name.endsWith('/') || name.startsWith('__MACOSX/');

const depth = (p: string): number => p.split('/').length;
const shallowest = (paths: readonly string[]): string | null => paths.slice().sort((a, b) => depth(a) - depth(b))[0] ?? null;

export interface OreFolder {
  /** File names directly inside ores/<folder>/. */
  readonly names: ReadonlySet<string>;
  /** Path prefix of the folder, ending with "/". */
  readonly base: string;
}

export interface PackLayout {
  /** The shallowest ores.yml / ores.yaml. */
  readonly oresYml: string | null;
  /** The pack's own pack.json: the shallowest one outside the category folders. */
  readonly packJson: string | null;
  /** ores/<folder>/<file>, by folder name as written (first seen base wins). */
  readonly oreFolders: ReadonlyMap<string, OreFolder>;
}

/** Finds ores.yml, pack.json and the ore texture folders among normalised paths (in load order). */
export function discoverPack(paths: readonly string[]): PackLayout {
  const oresYml = shallowest(paths.filter((p) => /(^|\/)ores\.ya?ml$/.test(p)));
  const packJson = shallowest(paths.filter((p) => /(^|\/)pack\.json$/.test(p) && !/(^|\/)(wings|auras|motes|blocks|items|armor|entities|ores|glyphs|assets)\//.test(p)));
  const folders = new Map<string, { names: Set<string>; base: string }>();
  for (const p of paths) {
    const m = /(?:^|\/)ores\/([^/]+)\/([^/]+)$/.exec(p);
    if (!m) continue;
    const folder = m[1] ?? '';
    const file = m[2] ?? '';
    let f = folders.get(folder);
    if (!f) {
      f = { names: new Set(), base: p.slice(0, p.length - file.length) };
      folders.set(folder, f);
    }
    f.names.add(file);
  }
  return { oresYml, packJson, oreFolders: folders };
}

/** Folders whose texture is loaded: a known host and a texture.png. Host id -> folder. */
export function textureFolders(layout: PackLayout): Map<string, { folder: string; texture: string; mcmeta: string | null }> {
  const out = new Map<string, { folder: string; texture: string; mcmeta: string | null }>();
  for (const [folder, d] of layout.oreFolders) {
    const host = hostById(folder);
    if (!host || !d.names.has('texture.png')) continue;
    out.set(host.id, { folder, texture: d.base + 'texture.png', mcmeta: d.names.has('texture.png.mcmeta') ? d.base + 'texture.png.mcmeta' : null });
  }
  return out;
}

export type PackNote =
  /** ores/<folder>: no host of that name, folder skipped. */
  | { readonly code: 'unknownFolder'; readonly folder: string }
  /** ores/<folder>: no texture.png, folder skipped. */
  | { readonly code: 'missingTexture'; readonly folder: string }
  /** Accepted case-insensitively, but read at ores/<host>/: found on Windows, missing on Linux. */
  | { readonly code: 'folderCase'; readonly folder: string; readonly host: string }
  /** An ore whose host has no texture: the block keeps its vanilla look. */
  | { readonly code: 'oreWithoutTexture'; readonly id: string; readonly host: string; readonly hostLabel: string }
  /** A texture for a host no ore uses. */
  | { readonly code: 'textureWithoutOre'; readonly host: string };

/**
 * Notes about the ore folders, in the order the legacy page lists them. `textures` holds the host
 * ids whose texture was decoded; `ores` is null when ores.yml did not load. Nothing is listed when
 * the pack has no ore folder.
 */
export function packNotes(layout: PackLayout, textures: ReadonlySet<string>, ores: readonly Ore[] | null): PackNote[] {
  const out: PackNote[] = [];
  if (!layout.oreFolders.size) return out;
  for (const [folder, d] of layout.oreFolders) {
    const host = hostById(folder);
    if (!host) out.push({ code: 'unknownFolder', folder });
    else if (!d.names.has('texture.png')) out.push({ code: 'missingTexture', folder });
    else if (folder !== host.id) out.push({ code: 'folderCase', folder, host: host.id });
  }
  if (ores) {
    for (const o of ores) if (!textures.has(o.host.id)) out.push({ code: 'oreWithoutTexture', id: o.id, host: o.host.id, hostLabel: o.host.label });
    for (const hid of textures) if (!ores.some((o) => o.host.id === hid)) out.push({ code: 'textureWithoutOre', host: hid });
  }
  return out;
}

/** French text of a pack note. */
export function packNoteText(n: PackNote): string {
  switch (n.code) {
    case 'unknownFolder':
      return `ores/${n.folder} : aucun bloc hote de ce nom, dossier saute. Hotes possibles : ${HOST_NAMES}`;
    case 'missingTexture':
      return `ores/${n.folder} : texture.png absente, dossier saute.`;
    case 'folderCase':
      return `ores/${n.folder} : nom accepté sans égard à la casse, mais la texture est lue à ores/${n.host}/texture.png : trouvée sous Windows, absente sous Linux.`;
    case 'oreWithoutTexture':
      return `${n.id} : aucun ores/${n.host}/texture.png dans le pack chargé : le bloc garderait l'apparence vanilla de ${n.hostLabel} et l'item resterait le support nu.`;
    case 'textureWithoutOre':
      return `ores/${n.host}/ habille un bloc que plus rien ne pose : aucun minerai de ores.yml sur cet hôte.`;
  }
}

// ---------- Animation ----------

export interface Frame { readonly index: number; readonly time: number }
export interface Animation {
  readonly animated: boolean;
  readonly frameW: number;
  readonly frameH: number;
  readonly frames: readonly Frame[];
  /** Frames the image holds. */
  readonly count: number;
  readonly perRow: number;
}

/** Frames of a w x h texture with its parsed .mcmeta (or null). Times are in ticks (default frametime, 1). */
export function animation(w: number, h: number, mcmeta: unknown): Animation {
  const anim = isMap(mcmeta) && isMap(mcmeta.animation) ? mcmeta.animation : null;
  if (!anim) return { animated: false, frameW: w, frameH: h, frames: [{ index: 0, time: 1 }], count: 1, perRow: 1 };
  const fw = typeof anim.width === 'number' ? anim.width : Math.min(w, h);
  const fh = typeof anim.height === 'number' ? anim.height : fw;
  const perRow = Math.max(1, Math.floor(w / fw));
  const total = perRow * Math.max(1, Math.floor(h / fh));
  const ft = typeof anim.frametime === 'number' && anim.frametime > 0 ? anim.frametime : 1;
  let frames: Frame[];
  if (Array.isArray(anim.frames) && anim.frames.length) {
    frames = (anim.frames as unknown[]).map((f) =>
      typeof f === 'number' ? { index: f, time: ft } : { index: isMap(f) && typeof f.index === 'number' ? f.index : 0, time: isMap(f) && typeof f.time === 'number' ? f.time : ft });
  } else frames = Array.from({ length: total }, (_, i) => ({ index: i, time: ft }));
  return { animated: true, frameW: fw, frameH: fh, perRow, frames, count: total };
}

/** Source rectangle of the `frameIdx`-th frame of the animation (wraps around). */
export function frameRect(a: Animation, frameIdx: number): { x: number; y: number; w: number; h: number } {
  const f = a.frames[frameIdx % a.frames.length] ?? { index: 0, time: 1 };
  const idx = Math.max(0, f.index);
  return { x: (idx % a.perRow) * a.frameW, y: Math.floor(idx / a.perRow) * a.frameH, w: a.frameW, h: a.frameH };
}

/** Frame shown at game tick `tick` (each frame lasts at least one tick). */
export function currentFrame(a: Animation, tick: number): number {
  if (!a.animated) return 0;
  const total = a.frames.reduce((s, f) => s + Math.max(1, f.time), 0);
  let k = tick % total;
  for (let i = 0; i < a.frames.length; i++) {
    k -= Math.max(1, a.frames[i]?.time ?? 1);
    if (k < 0) return i;
  }
  return 0;
}

export type TextureNote =
  /** The .mcmeta did not parse: the client ignores it. */
  | { readonly code: 'metaUnreadable'; readonly kind: 'warn'; readonly error: string }
  /** Not square and not animated: the 1.8.9 client shows the missing texture. */
  | { readonly code: 'notSquare'; readonly kind: 'error'; readonly w: number; readonly h: number }
  /** Animated: the ore item gets the texture without its .mcmeta, likely the missing texture in hand. */
  | { readonly code: 'animatedItem'; readonly kind: 'warn' };

/** Checks of a decoded texture. */
export function textureNotes(t: { readonly w: number; readonly h: number; readonly anim: Animation; readonly metaError: string | null }): TextureNote[] {
  const out: TextureNote[] = [];
  if (t.metaError) out.push({ code: 'metaUnreadable', kind: 'warn', error: t.metaError });
  if (!t.anim.animated && t.w !== t.h) out.push({ code: 'notSquare', kind: 'error', w: t.w, h: t.h });
  if (t.anim.animated && t.h !== t.w) out.push({ code: 'animatedItem', kind: 'warn' });
  return out;
}
