// The PNG writer of the example set, read back by an independent decoder (node's zlib) and by the
// rules' own format sniffing.
import * as fc from 'fast-check';
import { unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { crc32 } from '../../src/core/crc32';
import { imageIoFormat } from '../../src/rules/glyphs/files';
import { demoImages } from './demo';
import { encodePng } from './png-encode';

/** Splits a PNG into chunks (CRC checked) and inflates its pixels. */
function readPng(bytes: Uint8Array): { width: number; height: number; data: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8;
  let width = 0, height = 0;
  const idat: Uint8Array[] = [];
  const types: string[] = [];
  while (p < bytes.length) {
    const len = view.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    const body = bytes.subarray(p + 8, p + 8 + len);
    expect(view.getUint32(p + 8 + len), 'CRC of ' + type).toBe(crc32(bytes.subarray(p + 4, p + 8 + len)));
    types.push(type);
    if (type === 'IHDR') {
      width = new DataView(body.buffer, body.byteOffset).getUint32(0);
      height = new DataView(body.buffer, body.byteOffset).getUint32(4);
      expect([body[8], body[9], body[10], body[11], body[12]]).toEqual([8, 6, 0, 0, 0]);
    }
    if (type === 'IDAT') idat.push(body);
    p += 12 + len;
  }
  expect(types).toEqual(['IHDR', 'IDAT', 'IEND']);
  const joined = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of idat) { joined.set(c, at); at += c.length; }
  const raw = unzlibSync(joined);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    expect(raw[y * (width * 4 + 1)]).toBe(0);
    data.set(raw.subarray(y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1)), y * width * 4);
  }
  return { width, height, data };
}

describe('encodePng', () => {
  it('writes pixels an independent decoder reads back exactly (property)', async () => {
    const image = fc.record({ width: fc.integer({ min: 1, max: 40 }), height: fc.integer({ min: 1, max: 20 }) }).chain(({ width, height }) =>
      fc.uint8Array({ minLength: width * height * 4, maxLength: width * height * 4 }).map((bytes) => ({ width, height, data: new Uint8ClampedArray(bytes) })));
    await fc.assert(fc.property(image, (img) => {
      const out = encodePng(img);
      expect(imageIoFormat(out)).toBe('png');
      const back = readPng(out);
      expect([back.width, back.height]).toEqual([img.width, img.height]);
      expect([...back.data]).toEqual([...img.data]);
    }), { numRuns: 60 });
  });

  it('splits rows over several stored blocks past 65535 bytes', () => {
    const img = { width: 200, height: 100, data: new Uint8ClampedArray(200 * 100 * 4).map((_, i) => i % 251) };
    expect([...readPng(encodePng(img)).data]).toEqual([...img.data]);
  });

  it('refuses a size that does not match the pixels', () => {
    expect(() => encodePng({ width: 2, height: 2, data: new Uint8ClampedArray(4) })).toThrow('Pixels incohérents');
    expect(() => encodePng({ width: 0, height: 2, data: new Uint8ClampedArray(0) })).toThrow('taille invalide');
  });

  it('encodes the whole example set', () => {
    for (const { image } of demoImages()) expect(readPng(encodePng(image)).width).toBe(image.width);
  });
});
