import * as fc from 'fast-check';
import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { crc32, crc32Table } from './crc32';

const ascii = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('crc32', () => {
  it('matches the standard vectors', () => {
    expect(crc32(new Uint8Array(0))).toBe(0x00000000);
    expect(crc32(ascii('123456789'))).toBe(0xcbf43926);
    expect(crc32(ascii('a'))).toBe(0xe8b7be43);
    expect(crc32(ascii('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
  });

  it('has the reflected IEEE table', () => {
    const t = crc32Table();
    expect(t).toHaveLength(256);
    expect(t[0]).toBe(0);
    expect(t[1]).toBe(0x77073096);
    expect(t[255]).toBe(0x2d02ef8d);
  });

  it('does not expose its table for mutation', () => {
    crc32Table().fill(0);
    expect(crc32(ascii('123456789'))).toBe(0xcbf43926);
  });

  it('always returns an unsigned 32-bit integer', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (data) => {
        const c = crc32(data);
        expect(Number.isInteger(c)).toBe(true);
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(0xffffffff);
      }),
    );
  });

  // fflate does not export its crc, so the oracle is the CRC it writes in a STORE zip's central directory.
  it('agrees with the CRC fflate writes into an archive (property)', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 2048 }), (data) => {
        const zip = zipSync({ f: [data, { level: 0 }] });
        const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
        expect(dv.getUint32(14, true)).toBe(crc32(data)); // local header CRC field
      }),
    );
  });
});
