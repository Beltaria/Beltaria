// Test-only GIF writer with real LZW compression (dictionary codes, growing code size, clear codes),
// so the decoder is exercised on the same paths as files made by real editors. Invented images only.

export interface TestGifFrame {
  readonly left?: number;
  readonly top?: number;
  readonly width: number;
  readonly height: number;
  /** Colour indices, row by row (in display order; the writer interlaces when asked). */
  readonly indices: readonly number[];
  readonly lct?: readonly (readonly [number, number, number])[];
  readonly interlaced?: boolean;
  readonly gce?: { readonly delayCs: number; readonly disposal?: number; readonly transparent?: number };
  readonly minCodeSize?: number;
  /** Raw blocks written before this frame (after its control block when `between` is set). */
  readonly before?: readonly number[];
  readonly between?: readonly number[];
}

export interface TestGif {
  readonly width: number;
  readonly height: number;
  readonly gct?: readonly (readonly [number, number, number])[];
  readonly frames: readonly TestGifFrame[];
  /** Raw blocks written right after the global colour table. */
  readonly head?: readonly number[];
}

function tableBits(n: number): number {
  let bits = 1;
  while (1 << bits < n) bits++;
  return bits;
}

function table(out: number[], t: readonly (readonly [number, number, number])[]): void {
  const size = 1 << tableBits(t.length);
  for (let i = 0; i < size; i++) out.push(...(t[i] ?? [0, 0, 0]));
}

export function lzwEncode(minCodeSize: number, indices: readonly number[]): number[] {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const bytes: number[] = [];
  let acc = 0, nbits = 0;
  let codeSize = minCodeSize + 1;
  const write = (code: number): void => {
    acc |= code << nbits;
    nbits += codeSize;
    while (nbits >= 8) { bytes.push(acc & 255); acc >>>= 8; nbits -= 8; }
  };
  let dict = new Map<number, number>();
  let next = eoi + 1;
  write(clear);
  let w = indices[0];
  if (w === undefined) { write(eoi); if (nbits) bytes.push(acc & 255); return bytes; }
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i] as number;
    const key = w * 4096 + k;
    const known = dict.get(key);
    if (known !== undefined) { w = known; continue; }
    write(w);
    if (next >= 4000) {
      write(clear);
      dict = new Map();
      next = eoi + 1;
      codeSize = minCodeSize + 1;
    } else {
      dict.set(key, next++);
      if (next - 1 === 1 << codeSize) codeSize++;
    }
    w = k;
  }
  write(w);
  write(eoi);
  if (nbits) bytes.push(acc & 255);
  return bytes;
}

function interlace(indices: readonly number[], width: number, height: number): number[] {
  const out: number[] = [];
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]] as const) {
    for (let y = start; y < height; y += step) out.push(...indices.slice(y * width, (y + 1) * width));
  }
  return out;
}

export function encodeTestGif(g: TestGif): Uint8Array {
  const out: number[] = [];
  const u16 = (v: number): void => { out.push(v & 255, (v >> 8) & 255); };
  out.push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61); // "GIF89a"
  u16(g.width); u16(g.height);
  out.push(g.gct ? 0x80 | (tableBits(g.gct.length) - 1) : 0, 0, 0);
  if (g.gct) table(out, g.gct);
  out.push(...(g.head ?? []));
  for (const f of g.frames) {
    out.push(...(f.before ?? []));
    if (f.gce) {
      const t = f.gce.transparent;
      out.push(0x21, 0xf9, 4, ((f.gce.disposal ?? 0) << 2) | (t === undefined ? 0 : 1));
      u16(f.gce.delayCs);
      out.push(t ?? 0, 0);
    }
    out.push(...(f.between ?? []));
    out.push(0x2c); u16(f.left ?? 0); u16(f.top ?? 0); u16(f.width); u16(f.height);
    out.push((f.lct ? 0x80 | (tableBits(f.lct.length) - 1) : 0) | (f.interlaced ? 0x40 : 0));
    if (f.lct) table(out, f.lct);
    const colours = (f.lct ?? g.gct ?? []).length;
    const min = f.minCodeSize ?? Math.max(2, tableBits(colours));
    out.push(min);
    const data = lzwEncode(min, f.interlaced ? interlace(f.indices, f.width, f.height) : f.indices);
    for (let i = 0; i < data.length; i += 255) {
      const blk = data.slice(i, i + 255);
      out.push(blk.length, ...blk);
    }
    out.push(0);
  }
  out.push(0x3b);
  return Uint8Array.from(out);
}
