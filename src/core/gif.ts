// GIF decoder for UNTRUSTED input, in two steps so a screen can bound the work before doing it:
// `parseGif` walks the block structure only (no decompression) and checks the declared sizes against
// limits; `decodeGifFrame` then decompresses one frame at a time, so a caller can yield and cancel
// between frames.
//
// It reproduces, case for case, what the old GIF page got from its decoding library (frames grouped
// with the extension blocks that precede them, LZW quirks, missing table entries read as black, pixels
// past the end of the data read as index 0, the 0 cs delay read as 10 cs, an unknown extension label
// ending the file with the frames read before it, a plain-text extension refused as unreadable), so
// the same file gives the same strip. Where that library would read garbage (a minimum code size
// above 11, a colour table or header cut by the end of the file), this decoder refuses the file with a
// GifError instead.

export class GifError extends Error {
  override readonly name = 'GifError';

  constructor(
    message: string,
    /** 'unreadable': not a GIF this decoder can read; 'too-large': over the limits. */
    readonly kind: 'unreadable' | 'too-large',
  ) {
    super(message);
  }
}

export interface GifLimits {
  /** Largest logical screen side and frame side, in pixels. */
  readonly maxSide: number;
  /** Largest number of frames. */
  readonly maxFrames: number;
  /** Largest frames x screen width x screen height: what compositing the frames costs in pixels. */
  readonly maxPixels: number;
}

/** Colour table: 3 bytes per entry. */
type ColourTable = Uint8Array;

interface FrameBlock {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly interlaced: boolean;
  /** The frame's own table, or null to use the global one. */
  readonly lct: ColourTable | null;
  readonly minCodeSize: number;
  /** [start, end) byte ranges of the image data sub-blocks. */
  readonly data: readonly (readonly [number, number])[];
  /** Graphic control extension grouped with this frame, or null. */
  readonly gce: { readonly delayCs: number; readonly disposal: number; readonly transparent: number | null } | null;
}

export interface ParsedGif {
  readonly width: number;
  readonly height: number;
  readonly gct: ColourTable | null;
  readonly frames: readonly FrameBlock[];
  readonly bytes: Uint8Array;
}

/** One decoded frame: an RGBA patch placed at (left, top). */
export interface DecodedGifFrame {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly patch: Uint8ClampedArray;
  /** Disposal method of the frame's control block; 0 without one. */
  readonly disposalType: number;
  /** Delay in ms, (cs || 10) x 10; NaN when the frame has no control block (the old page's undefined). */
  readonly delay: number;
}

const unreadable = (why: string): GifError => new GifError('GIF illisible : ' + why + '.', 'unreadable');

class Reader {
  pos = 0;
  constructor(readonly bytes: Uint8Array) {}

  get atEnd(): boolean {
    return this.pos >= this.bytes.length;
  }

  peek(offset = 0): number | undefined {
    return this.bytes[this.pos + offset];
  }

  byte(what: string): number {
    const b = this.bytes[this.pos];
    if (b === undefined) throw unreadable(what + ' coupé par la fin du fichier');
    this.pos++;
    return b;
  }

  u16(what: string): number {
    const lo = this.byte(what);
    return lo | (this.byte(what) << 8);
  }

  table(entries: number, what: string): ColourTable {
    const end = this.pos + entries * 3;
    if (end > this.bytes.length) throw unreadable(what + ' coupée par la fin du fichier');
    const t = this.bytes.subarray(this.pos, end);
    this.pos = end;
    return t;
  }

  /**
   * Data sub-blocks up to the 0 terminator. Like the library, a block running past the end keeps what
   * is there and stops; the end of the file also ends the list.
   */
  subBlocks(): [number, number][] {
    const out: [number, number][] = [];
    for (;;) {
      const size = this.peek();
      if (size === undefined) return out;
      this.pos++;
      if (size === 0) return out;
      if (this.pos + size >= this.bytes.length) {
        out.push([this.pos, this.bytes.length]);
        this.pos = this.bytes.length;
        return out;
      }
      out.push([this.pos, this.pos + size]);
      this.pos += size;
    }
  }
}

const EXT = 0x21;
const IMAGE = 0x2c;
const GCE = 0xf9;
const APPLICATION = 0xff;
const COMMENT = 0xfe;
const TEXT = 0x01;

/**
 * Walks the file's blocks. Each round groups, in this order and each at most once, a graphic control
 * extension, an application extension, a comment and an image (a plain-text extension in its slot
 * refuses the file): a control block counts for the image only when both fall in the same round, as
 * with the old page's library. Rounds go on while the next byte starts an extension or an image and
 * the previous round read something. Sizes are checked against `limits`
 * as soon as they are read, before anything is decompressed.
 */
export function parseGif(bytes: Uint8Array, limits: GifLimits): ParsedGif {
  const r = new Reader(bytes);
  const sig = String.fromCharCode(r.byte('en-tête'), r.byte('en-tête'), r.byte('en-tête'));
  if (sig !== 'GIF') throw unreadable('signature GIF absente');
  r.pos += 3; // version, not checked (the library did not check it either)
  const width = r.u16('écran logique');
  const height = r.u16('écran logique');
  const packed = r.byte('écran logique');
  r.byte('écran logique'); // background colour index
  r.byte('écran logique'); // pixel aspect ratio
  if (width === 0 || height === 0) throw unreadable(`écran logique vide (${String(width)}×${String(height)})`);
  if (width > limits.maxSide || height > limits.maxSide) {
    throw new GifError(`GIF trop grand : ${String(width)}×${String(height)} px, au plus ${String(limits.maxSide)} px de côté.`, 'too-large');
  }
  const gct = packed & 0x80 ? r.table(1 << ((packed & 7) + 1), 'table de couleurs globale') : null;

  const frames: FrameBlock[] = [];
  let patchPixels = 0;
  const isExt = (label: number): boolean => r.peek() === EXT && r.peek(1) === label;
  while (r.peek() === EXT || r.peek() === IMAGE) {
    const roundStart = r.pos;
    let gce: FrameBlock['gce'] = null;
    if (isExt(GCE)) {
      r.pos += 2;
      r.byte('extension de contrôle'); // declared block size: the library reads a fixed 4 bytes
      const p = r.byte('extension de contrôle');
      const delayCs = r.u16('extension de contrôle');
      const transparentIndex = r.byte('extension de contrôle');
      r.byte('extension de contrôle'); // terminator, read as is
      gce = { delayCs, disposal: (p >> 2) & 7, transparent: p & 1 ? transparentIndex : null };
    }
    if (isExt(APPLICATION)) {
      r.pos += 2;
      const size = r.byte('extension application');
      r.pos += size;
      r.subBlocks();
    }
    if (isExt(COMMENT)) {
      r.pos += 2;
      r.subBlocks();
    }
    let image: Omit<FrameBlock, 'gce'> | null = null;
    if (r.peek() === IMAGE) {
      r.pos++;
      const left = r.u16('descripteur d’image');
      const top = r.u16('descripteur d’image');
      const w = r.u16('descripteur d’image');
      const h = r.u16('descripteur d’image');
      const p = r.byte('descripteur d’image');
      if (w > limits.maxSide || h > limits.maxSide) {
        throw new GifError(`GIF : frame ${String(frames.length + 1)} de ${String(w)}×${String(h)} px, au plus ${String(limits.maxSide)} px de côté.`, 'too-large');
      }
      const lct = p & 0x80 ? r.table(1 << ((p & 7) + 1), 'table de couleurs locale') : null;
      const minCodeSize = r.byte('données d’image');
      if (minCodeSize > 11) throw unreadable(`taille de code LZW ${String(minCodeSize)} (au plus 11)`);
      image = { left, top, width: w, height: h, interlaced: (p & 0x40) !== 0, lct, minCodeSize, data: r.subBlocks() };
    }
    if (isExt(TEXT)) {
      // The library's text schema reads `parent.text.blockSize` with parent already the text block, so
      // it threw and the old page reported the file unreadable.
      throw unreadable('extension texte non prise en charge');
    }
    // A round that read nothing (an extension label none of the groups above reads): the library's
    // loop stopped here and kept the frames read so far.
    if (r.pos === roundStart) break;
    if (image) {
      if (frames.length + 1 > limits.maxFrames) {
        throw new GifError(`GIF trop long : plus de ${String(limits.maxFrames)} frames.`, 'too-large');
      }
      patchPixels += image.width * image.height;
      if ((frames.length + 1) * width * height > limits.maxPixels || patchPixels > limits.maxPixels) {
        throw new GifError(
          `GIF trop lourd : ${String(frames.length + 1)} frames de ${String(width)}×${String(height)} px dépassent ${String(limits.maxPixels)} pixels à composer.`,
          'too-large',
        );
      }
      frames.push({ ...image, gce });
    }
  }
  if (frames.length === 0) throw unreadable('aucune frame');
  return { width, height, gct, frames, bytes };
}

const MAX_STACK = 4096;

/**
 * LZW decompression as the library does it: codes read LSB first, bytes past the data read as 0, a
 * code above the next free slot or the end code stops, missing pixels are index 0. -1 stands for the
 * library's undefined entries (a code read before its slot exists).
 */
function lzw(minCodeSize: number, data: Uint8Array, pixelCount: number): Int16Array {
  const out = new Int16Array(pixelCount);
  const prefix = new Int16Array(MAX_STACK);
  const suffix = new Int16Array(MAX_STACK).fill(-1);
  const stack = new Int16Array(MAX_STACK + 1);
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let available = clear + 2;
  let oldCode = -1;
  let codeSize = minCodeSize + 1;
  let codeMask = (1 << codeSize) - 1;
  for (let c = 0; c < clear; c++) { prefix[c] = 0; suffix[c] = c; }
  let datum = 0, bits = 0, first = 0, top = 0, pi = 0, bi = 0;
  for (let i = 0; i < pixelCount;) {
    if (top === 0) {
      if (bits < codeSize) {
        datum += (data[bi] ?? 0) << bits;
        bits += 8;
        bi++;
        continue;
      }
      let code = datum & codeMask;
      datum >>= codeSize;
      bits -= codeSize;
      if (code > available || code === eoi) break;
      if (code === clear) {
        codeSize = minCodeSize + 1;
        codeMask = (1 << codeSize) - 1;
        available = clear + 2;
        oldCode = -1;
        continue;
      }
      if (oldCode === -1) {
        // The library accepts any first code up to `available` (clear + 2, a slot never filled, whose
        // pixel is undefined): kept as is, for parity.
        stack[top++] = suffix[code] as number;
        oldCode = code;
        first = code;
        continue;
      }
      const inCode = code;
      if (code === available) {
        stack[top++] = first;
        code = oldCode;
      }
      while (code > clear) {
        stack[top++] = suffix[code] as number;
        code = prefix[code] as number;
      }
      first = (suffix[code] as number) & 0xff;
      stack[top++] = first;
      if (available < MAX_STACK) {
        // oldCode equals `available` only when the first code after a clear was `available`: the entry
        // would point at itself and the chain walk above would never end. Point it at literal 0 instead.
        // Finiteness: every other entry gets prefix = oldCode < available (a literal or an older entry),
        // so prefixes strictly decrease along a chain down to a literal. A walk is thus at most
        // `available` < MAX_STACK steps, and with the 2 extra pushes the stack (MAX_STACK + 1) never
        // overflows.
        prefix[available] = oldCode === available ? 0 : oldCode;
        suffix[available] = first;
        available++;
        if ((available & codeMask) === 0 && available < MAX_STACK) {
          codeSize++;
          codeMask += available;
        }
      }
      oldCode = inCode;
    }
    top--;
    out[pi++] = stack[top] as number;
    i++;
  }
  return out;
}

/** Interlaced rows (passes 0/8, 4/8, 2/4, 1/2) back in order. */
function deinterlace(pixels: Int16Array, width: number): Int16Array {
  const out = new Int16Array(pixels.length);
  const rows = pixels.length / width;
  const offsets = [0, 4, 2, 1];
  const steps = [8, 8, 4, 2];
  let from = 0;
  for (let pass = 0; pass < 4; pass++) {
    for (let to = offsets[pass] as number; to < rows; to += steps[pass] as number) {
      out.set(pixels.subarray(from * width, (from + 1) * width), to * width);
      from++;
    }
  }
  return out;
}

/** Decompresses frame `i` into an RGBA patch. */
export function decodeGifFrame(gif: ParsedGif, i: number): DecodedGifFrame {
  const f = gif.frames[i];
  if (!f) throw new RangeError(`frame ${String(i)} absente (${String(gif.frames.length)} frames)`);
  let length = 0;
  for (const [s, e] of f.data) length += e - s;
  const data = new Uint8Array(length);
  let o = 0;
  for (const [s, e] of f.data) { data.set(gif.bytes.subarray(s, e), o); o += e - s; }
  const total = f.width * f.height;
  let pixels = lzw(f.minCodeSize, data, total);
  if (f.interlaced && total > 0) pixels = deinterlace(pixels, f.width);
  const table = f.lct ?? gif.gct;
  if (!table && total > 0) throw unreadable(`frame ${String(i + 1)} sans table de couleurs`);
  const entries = table ? table.length / 3 : 0;
  // null: no transparent index (the library's undefined). The library wrote alpha
  // `colorIndex !== transparentIndex ? 255 : 0` and black RGB for a missing entry, so an undefined (-1)
  // pixel is transparent black without a transparent index (undefined !== undefined is false) and
  // opaque black with one.
  const transparent = f.gce?.transparent ?? null;
  const patch = new Uint8ClampedArray(total * 4);
  for (let p = 0; p < total; p++) {
    const idx = pixels[p] as number;
    const q = p * 4;
    if (table && idx >= 0 && idx < entries) {
      patch[q] = table[idx * 3] as number;
      patch[q + 1] = table[idx * 3 + 1] as number;
      patch[q + 2] = table[idx * 3 + 2] as number;
    }
    patch[q + 3] = idx === -1 ? (transparent === null ? 0 : 255) : idx !== transparent ? 255 : 0;
  }
  return {
    left: f.left,
    top: f.top,
    width: f.width,
    height: f.height,
    patch,
    disposalType: f.gce?.disposal ?? 0,
    delay: f.gce ? (f.gce.delayCs || 10) * 10 : NaN,
  };
}
