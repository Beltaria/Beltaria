// What each dropped file is (icon, memory file, descriptor, client font...), decided from its path alone.
// Every path and byte here comes from the user and is untrusted: nothing is read, only classified.
import { SIZES_LENGTH } from './atlas';

/** Image formats the pack builder's image reader decodes out of the box; anything else is null. */
export type ImageFormat = 'png' | 'jpeg' | 'gif' | 'bmp';

/** The format announced by the first bytes, or null. */
export function imageIoFormat(b: ArrayLike<number>): ImageFormat | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'gif';
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  return null;
}

/** A folder-safe id from a bare file name: directories and last extension dropped, accents removed, lower case, other runs as '_'. */
export function idFromFileName(name: string): string {
  const base = name.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');
  return base.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9_.-]+/g, '_');
}

const RE_GLYPH_TEXTURE = /(?:^|\/)glyphs\/([^/]+)\/texture\.png$/;
const RE_GLYPH_FOLDER = /(?:^|\/)glyphs\/([^/]+)\/(?:.+)?$/;
const RE_ASCII = /(?:^|\/)assets\/minecraft\/textures\/font\/ascii\.png$/i;
const RE_SIZES = /(?:^|\/)assets\/minecraft\/font\/glyph_sizes\.bin$/i;
const RE_BARE_TEXTURE = /(?:^|\/)([^/]+)\/texture\.png$/;

/** What one path of a batch is. `path` is the normalised path (forward slashes, no leading slash). */
export type DroppedFile =
  /** An icon texture; `id` is its folder name (or derived from a bare file name). */
  | { readonly kind: 'icon'; readonly path: string; readonly id: string; readonly bareName: boolean }
  /** Something inside an icon folder that is not its texture: the folder exists. */
  | { readonly kind: 'folder'; readonly path: string; readonly id: string }
  | { readonly kind: 'chars'; readonly path: string }
  | { readonly kind: 'pack'; readonly path: string }
  /** The client's ascii.png font. */
  | { readonly kind: 'ascii'; readonly path: string }
  /** The client's width table (from the client jar only). */
  | { readonly kind: 'sizes'; readonly path: string }
  | { readonly kind: 'ignored'; readonly path: string }
  /** A directory entry, or a client-jar file of no use: not counted. */
  | { readonly kind: 'skipped'; readonly path: string };

export interface ClassifiedBatch {
  /** Folder of the shallowest pack.json ('' at the root), or null when the batch has none. */
  readonly packRoot: string | null;
  readonly files: readonly DroppedFile[];
  /** Paths under the pack's assets/ folder, relative to the pack root, in batch order. */
  readonly assetPaths: readonly string[];
}

/** Backslashes to slashes, leading slashes dropped. */
export function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '');
}

/**
 * Classifies one batch (an archive, or the loose files of one drop). glyphs/<id>/texture.png anywhere
 * is an icon; with no glyphs/ folder and no pack.json, <id>/texture.png is one too (a level zip);
 * a bare .png file is an icon named after the file. From the client jar, only ascii.png and the
 * width table count. The first matching rule wins, in that order.
 */
export function classifyBatch(rawPaths: readonly string[], isJar: boolean): ClassifiedBatch {
  const paths = rawPaths.map(normalizePath);
  const hasGlyphsDir = paths.some((p) => /(^|\/)glyphs\//.test(p));
  const packJsons = paths.filter((p) => /(^|\/)pack\.json$/.test(p)).sort((a, b) => a.length - b.length);
  const shallowest = packJsons[0];
  const packRoot = shallowest === undefined ? null : shallowest.slice(0, shallowest.length - 'pack.json'.length);
  const files: DroppedFile[] = [];
  const assetPaths: string[] = [];
  for (const p of paths) {
    const base = p.slice(p.lastIndexOf('/') + 1);
    if (isJar) {
      if (RE_ASCII.test(p)) files.push({ kind: 'ascii', path: p });
      else if (RE_SIZES.test(p)) files.push({ kind: 'sizes', path: p });
      else files.push({ kind: 'skipped', path: p });
      continue;
    }
    if (packRoot !== null && p.startsWith(packRoot + 'assets/') && !p.endsWith('/')) assetPaths.push(p.slice(packRoot.length));
    let m: RegExpExecArray | null;
    if ((m = RE_GLYPH_TEXTURE.exec(p))) {
      files.push({ kind: 'icon', path: p, id: m[1] ?? '', bareName: false });
    } else if ((m = RE_GLYPH_FOLDER.exec(p)) && base !== 'chars.json') {
      files.push({ kind: 'folder', path: p, id: m[1] ?? '' });
    } else if (base === 'chars.json') {
      files.push({ kind: 'chars', path: p });
    } else if (base === 'pack.json' && (packRoot === null || p === packRoot + 'pack.json')) {
      files.push({ kind: 'pack', path: p });
    } else if (RE_ASCII.test(p) || (!p.includes('/') && base.toLowerCase() === 'ascii.png')) {
      files.push({ kind: 'ascii', path: p });
    } else if (!hasGlyphsDir && packRoot === null && (m = RE_BARE_TEXTURE.exec(p))) {
      files.push({ kind: 'icon', path: p, id: m[1] ?? '', bareName: false });
    } else if (!p.includes('/') && /\.png$/i.test(base)) {
      files.push({ kind: 'icon', path: p, id: idFromFileName(base), bareName: true });
    } else if (!p.endsWith('/')) {
      files.push({ kind: 'ignored', path: p });
    } else {
      files.push({ kind: 'skipped', path: p });
    }
  }
  return { packRoot, files, assetPaths };
}

/** Refuses a client font image that is not square, a power of two, at least 128 px. Returns null when accepted. */
export function asciiSizeProblem(width: number, height: number): string | null {
  if (width !== height || width < 128 || (width & (width - 1)) !== 0) {
    return 'ascii.png doit être carré, puissance de deux, au moins 128 px (reçu ' + String(width) + '×' + String(height) + ').';
  }
  return null;
}

/** Refuses a client width table of the wrong length. Returns null when accepted. */
export function vanillaSizesProblem(length: number): string | null {
  if (length !== SIZES_LENGTH) return 'glyph_sizes.bin du client : ' + String(length) + ' octets au lieu de 65 536.';
  return null;
}
