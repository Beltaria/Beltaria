// A minimal PNG writer for the example set painted in code: 8-bit RGBA, filter 0, and the zlib stream
// made of stored (uncompressed) deflate blocks. Pure and synchronous on purpose: the browser's
// OffscreenCanvas.convertToBlob left its promise pending after a few calls in headless Chromium, which
// froze the "Charger un exemple" button. The icons are tiny, so no compression is needed.
import { crc32 } from '../../src/core/crc32';
import type { RgbaImage } from '../../src/rules/glyphs/atlas';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const STORED_MAX = 65535;

function u32(out: number[], v: number): void {
  out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
}

function chunk(out: number[], type: string, data: ArrayLike<number>): void {
  u32(out, data.length);
  const body = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) body[i] = type.charCodeAt(i);
  body.set(data, 4);
  for (const b of body) out.push(b);
  u32(out, crc32(body));
}

function adler32(bytes: Uint8Array): number {
  let a = 1, b = 0;
  for (const x of bytes) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** A zlib stream holding `raw` in stored deflate blocks. */
function zlibStored(raw: Uint8Array): number[] {
  const out = [0x78, 0x01];
  let pos = 0;
  do {
    const len = Math.min(STORED_MAX, raw.length - pos);
    const last = pos + len >= raw.length ? 1 : 0;
    out.push(last, len & 255, len >>> 8, ~len & 255, (~len >>> 8) & 255);
    for (let i = 0; i < len; i++) out.push(raw[pos + i] ?? 0);
    pos += len;
  } while (pos < raw.length);
  u32(out, adler32(raw));
  return out;
}

export function encodePng(image: RgbaImage): Uint8Array {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error('Image PNG vide ou de taille invalide : ' + String(width) + '×' + String(height));
  if (data.length !== width * height * 4) throw new Error('Pixels incohérents avec la taille ' + String(width) + '×' + String(height));
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    for (let i = 0; i < width * 4; i++) raw[y * stride + 1 + i] = data[y * width * 4 + i] ?? 0;
  }
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width);
  new DataView(ihdr.buffer).setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const out = [...SIGNATURE];
  chunk(out, 'IHDR', ihdr);
  chunk(out, 'IDAT', zlibStored(raw));
  chunk(out, 'IEND', []);
  return Uint8Array.from(out);
}
