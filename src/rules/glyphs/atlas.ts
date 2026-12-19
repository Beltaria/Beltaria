// The font the pack builder generates from the icons: one 16x16-cell page per occupied font page,
// and the client's width table with our pages rewritten. Pure: images come in as RGBA bytes.
import { BACKSPACE, codePoint, GlyphRuleError, type Glyph } from './glyph';

/** Path of the client's per-character width table inside the resource pack. */
export const SIZES_PATH = 'assets/minecraft/font/glyph_sizes.bin';
/** Length of that table: one byte per UTF-16 unit. */
export const SIZES_LENGTH = 65536;
/** A font page is GRID x GRID cells. */
export const GRID = 16;
/** Image heights an icon may have: always drawn one letter high, finer or coarser. */
export const HEIGHTS: readonly number[] = Object.freeze([8, 16, 32, 64]);
/** Widest icon, in cells. */
export const MAX_CELLS = 32;
/** Width byte of the backspace: start 5, end 0, so the client advances -1 GUI pixel. */
export const BACKSPACE_SIZE = 0x50;

/** Decoded pixels: `data` holds width x height RGBA quadruplets, row by row. */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
}

/** Columns kept once the transparent left and right margins are removed. */
export interface Trim {
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly marginLeft: number;
  readonly marginRight: number;
}

/** One icon to draw: its characters, its pixels, and how messages name it. */
export interface AtlasSource {
  readonly glyph: Glyph;
  readonly image: RgbaImage;
  readonly what: string;
}

/** What a page cell holds, for captions and previews. */
export interface PageCell {
  readonly character: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly what: string;
}

/** A generated font page: `dim` x `dim` RGBA pixels, cells of `side` pixels. */
export interface FontPage {
  readonly page: number;
  readonly path: string;
  readonly side: number;
  readonly dim: number;
  readonly data: Uint8ClampedArray;
  readonly cells: readonly PageCell[];
}

/** A file of the generated font, in the order the pack builder writes them. */
export type AtlasFile =
  | { readonly path: string; readonly page: FontPage }
  | { readonly path: string; readonly sizes: Uint8Array };

export interface Atlas {
  readonly files: readonly AtlasFile[];
  /** The full width table, or null when there is no icon. */
  readonly sizes: Uint8Array | null;
  readonly pages: readonly FontPage[];
}

/** Fails fast on pixels that do not describe a width x height RGBA image. */
export function checkImage(image: RgbaImage, what: string): void {
  const { width, height } = image;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`${what} : dimensions d'image invalides (${String(width)}x${String(height)})`);
  }
  if (image.data.length !== width * height * 4) {
    throw new RangeError(
      `${what} : ${String(image.data.length)} octets de pixels pour ${String(width)}x${String(height)}, ${String(width * height * 4)} attendus`,
    );
  }
}

function opaqueColumn(img: RgbaImage, x: number): boolean {
  const w = img.width;
  const d = img.data;
  for (let y = 0; y < img.height; y++) if (d[(y * w + x) * 4 + 3] !== 0) return true;
  return false;
}

function firstOpaqueColumn(img: RgbaImage): number {
  for (let x = 0; x < img.width; x++) if (opaqueColumn(img, x)) return x;
  return -1;
}

function lastOpaqueColumn(img: RgbaImage): number {
  for (let x = img.width - 1; x >= 0; x--) if (opaqueColumn(img, x)) return x;
  return -1;
}

/** The kept columns (any alpha other than 0 counts as drawn), or null for a fully transparent image. */
export function trimOf(img: RgbaImage): Trim | null {
  const left = firstOpaqueColumn(img);
  if (left < 0) return null;
  const right = lastOpaqueColumn(img);
  return { left, right, width: right - left + 1, marginLeft: left, marginRight: img.width - 1 - right };
}

/** Cells the trimmed image takes: one per `height` columns; refuses a bad height, a blank image, or more than MAX_CELLS. */
export function cellsOf(img: RgbaImage, what: string): number {
  const height = img.height;
  if (!HEIGHTS.includes(height)) {
    throw new GlyphRuleError(
      what + ' : image haute de ' + String(height) +
        " pixels, attendu 8, 16, 32 ou 64 - toujours dessinee a la hauteur d'une lettre, en plus ou moins fin",
    );
  }
  const left = firstOpaqueColumn(img);
  if (left < 0) throw new GlyphRuleError(what + ' : image entierement transparente');
  const width = lastOpaqueColumn(img) - left + 1;
  const cells = Math.floor((width + height - 1) / height);
  if (cells > MAX_CELLS) {
    throw new GlyphRuleError(
      what + ' : ' + String(width) + ' pixels de large pour ' + String(height) + ' de haut, soit ' + String(cells) +
        ' cases ; ' + String(MAX_CELLS) + ' au plus',
    );
  }
  return cells;
}

/**
 * Width byte of a cell `width` pixels wide drawn from an image `height` pixels high: start column 0,
 * end in sixteenths of the cell; an end past 7 is written 15 (a full cell); never 0.
 */
export function size(width: number, height: number): number {
  let end = Math.floor((width * GRID - 1) / height);
  if (end > 7) end = 15;
  return Math.max(end, 1);
}

/** Path of the font page that holds character `c`. */
export function pagePath(c: number): string {
  return 'assets/minecraft/textures/font/unicode_page_' + (c >> 8).toString(16).padStart(2, '0') + '.png';
}

interface CellDraw {
  readonly character: number;
  readonly image: RgbaImage;
  readonly from: number;
  readonly width: number;
  readonly what: string;
}

/**
 * The generated font. `vanillaSizes` (65536 bytes, never modified) is the client's own table: every
 * occupied page has its 256 bytes zeroed then rewritten, the backspace page always exists once
 * there is one icon, and the backspace byte is BACKSPACE_SIZE. Without sources nothing is written.
 */
export function buildAtlas(sources: readonly AtlasSource[], vanillaSizes: ArrayLike<number> | null): Atlas {
  if (vanillaSizes?.length !== SIZES_LENGTH) {
    throw new GlyphRuleError('Table des largeurs du client attendue sur ' + String(SIZES_LENGTH) + ' octets');
  }
  if (sources.length === 0) return { files: [], sizes: null, pages: [] };
  const cells = new Map<number, CellDraw>();
  for (const source of sources) {
    checkImage(source.image, source.what);
    const count = cellsOf(source.image, source.what);
    if (count !== source.glyph.cells) {
      throw new GlyphRuleError(
        source.what + " : l'image demande " + String(count) + " cases, l'icone en declare " + String(source.glyph.cells),
      );
    }
    const height = source.image.height;
    const left = firstOpaqueColumn(source.image);
    const width = lastOpaqueColumn(source.image) - left + 1;
    for (let i = 0; i < count; i++) {
      const character = source.glyph.first + i;
      const other = cells.get(character);
      cells.set(character, {
        character,
        image: source.image,
        from: left + i * height,
        width: Math.min(height, width - i * height),
        what: source.what,
      });
      if (other) throw new GlyphRuleError(source.what + ' : ' + codePoint(character) + ' deja pris par ' + other.what);
    }
  }
  const pages = new Map<number, CellDraw[]>();
  const pageOf = (c: number): CellDraw[] => {
    const p = c >> 8;
    let list = pages.get(p);
    if (!list) {
      list = [];
      pages.set(p, list);
    }
    return list;
  };
  for (const c of [...cells.keys()].sort((a, b) => a - b)) {
    const cell = cells.get(c);
    if (cell) pageOf(c).push(cell);
  }
  pageOf(BACKSPACE);
  const sizes = Uint8Array.from(vanillaSizes);
  const files: AtlasFile[] = [];
  const pageList: FontPage[] = [];
  for (const p of [...pages.keys()].sort((a, b) => a - b)) {
    const first = p << 8;
    sizes.fill(0, first, first + 256);
    const page = drawPage(p, pages.get(p) ?? [], sizes);
    files.push({ path: page.path, page });
    pageList.push(page);
  }
  sizes[BACKSPACE] = BACKSPACE_SIZE;
  files.push({ path: SIZES_PATH, sizes });
  return { files, sizes, pages: pageList };
}

/** The tallest image sets the cell side; others are scaled up by an integer, nearest neighbour, left-aligned. */
function drawPage(page: number, cells: readonly CellDraw[], sizes: Uint8Array): FontPage {
  let side = HEIGHTS[0] ?? 8;
  for (const c of cells) side = Math.max(side, c.image.height);
  const dim = GRID * side;
  const data = new Uint8ClampedArray(dim * dim * 4);
  for (const cell of cells) {
    const x0 = (cell.character & 0x0f) * side;
    const y0 = ((cell.character >> 4) & 0x0f) * side;
    const height = cell.image.height;
    const scale = side / height;
    const src = cell.image.data;
    const sw = cell.image.width;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < cell.width; x++) {
        const si = (y * sw + cell.from + x) * 4;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const di = ((y0 + y * scale + dy) * dim + x0 + x * scale + dx) * 4;
            data[di] = src[si] ?? 0;
            data[di + 1] = src[si + 1] ?? 0;
            data[di + 2] = src[si + 2] ?? 0;
            data[di + 3] = src[si + 3] ?? 0;
          }
        }
      }
    }
    sizes[cell.character] = size(cell.width, height);
  }
  return {
    page,
    path: pagePath(page << 8),
    side,
    dim,
    data,
    cells: cells.map((c) => ({
      character: c.character,
      width: c.width,
      height: c.image.height,
      scale: side / c.image.height,
      what: c.what,
    })),
  };
}

/** Signed ARGB of a page pixel. */
export function pageRGB(page: FontPage, x: number, y: number): number {
  const i = (y * page.dim + x) * 4;
  const d = page.data;
  return ((d[i + 3] ?? 0) << 24) | ((d[i] ?? 0) << 16) | ((d[i + 1] ?? 0) << 8) | (d[i + 2] ?? 0) | 0;
}
