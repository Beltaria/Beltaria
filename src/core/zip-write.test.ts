import * as fc from 'fast-check';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ZIP_TIMESTAMP, dosTimestampFromDate, writeZip, type ZipInputEntry } from './zip-write';

const bytes = (...n: number[]): Uint8Array => Uint8Array.from(n);

/** Safe, unique, non-empty names, with non-ASCII and nested folders. */
const nameArb = fc
  .array(fc.string({ unit: fc.constantFrom(...'abcxyz019_-. éüß日本語'.split('')), minLength: 1, maxLength: 8 }), {
    minLength: 1,
    maxLength: 3,
  })
  .map((parts) => parts.map((p) => (p === '.' || p === '..' ? p + 'x' : p)).join('/'));

const entriesArb = fc
  .uniqueArray(fc.record({ name: nameArb, data: fc.uint8Array({ maxLength: 3000 }) }), {
    selector: (e) => e.name,
    minLength: 1,
    maxLength: 8,
  });

describe('writeZip', () => {
  it('is readable by an independent reader and gives back names and bytes (property)', async () => {
    await fc.assert(
      fc.property(entriesArb, (entries) => {
        const out = unzipSync(writeZip(entries));
        expect(Object.keys(out).sort()).toEqual(entries.map((e) => e.name).sort());
        for (const e of entries) expect(out[e.name]).toEqual(e.data);
      }),
      { numRuns: 200 },
    );
  });

  it('stores empty files', () => {
    const out = unzipSync(writeZip([{ name: 'empty.txt', data: new Uint8Array(0) }]));
    expect(out['empty.txt']).toEqual(new Uint8Array(0));
  });

  it('is deterministic: same entries, same bytes (property)', async () => {
    await fc.assert(
      fc.property(entriesArb, (entries) => {
        expect(writeZip(entries)).toEqual(writeZip(entries));
      }),
      { numRuns: 100 },
    );
  });

  it('does not read the clock: the default timestamp is the DOS epoch', () => {
    const zip = writeZip([{ name: 'a', data: bytes(1) }]);
    const dv = new DataView(zip.buffer);
    expect(dv.getUint16(10, true)).toBe(0); // time
    expect(dv.getUint16(12, true)).toBe(0x21); // 1980-01-01
    expect(DEFAULT_ZIP_TIMESTAMP).toEqual({ year: 1980, month: 1, day: 1 });
  });

  it('encodes an explicit timestamp in both headers', () => {
    const zip = writeZip([{ name: 'a', data: bytes(1) }], {
      year: 2026,
      month: 12,
      day: 19,
      hours: 13,
      minutes: 45,
      seconds: 31,
    });
    const dv = new DataView(zip.buffer);
    const time = (13 << 11) | (45 << 5) | 15;
    const date = ((2026 - 1980) << 9) | (12 << 5) | 19;
    expect([dv.getUint16(10, true), dv.getUint16(12, true)]).toEqual([time, date]);
    const cd = 30 + 1 + 1;
    expect([dv.getUint16(cd + 12, true), dv.getUint16(cd + 14, true)]).toEqual([time, date]);
  });

  it('converts a Date with local fields and clamps years before 1980', () => {
    expect(dosTimestampFromDate(new Date(2026, 11, 19, 13, 45, 31))).toEqual({
      year: 2026,
      month: 12,
      day: 19,
      hours: 13,
      minutes: 45,
      seconds: 31,
    });
    expect(dosTimestampFromDate(new Date(1970, 0, 1)).year).toBe(1980);
  });

  it('does not modify its inputs', () => {
    const data = bytes(1, 2, 3);
    const entries: ZipInputEntry[] = [{ name: 'a', data }];
    writeZip(entries);
    expect(data).toEqual(bytes(1, 2, 3));
    expect(entries).toHaveLength(1);
  });

  describe('refusals', () => {
    const data = bytes(1);
    const refuse = (entries: ZipInputEntry[], message: RegExp): void => {
      expect(() => writeZip(entries)).toThrow(message);
    };

    it('an empty list', () => {
      refuse([], /no entries/);
    });
    it('an empty name', () => {
      refuse([{ name: '', data }], /Empty entry name/);
    });
    it('a duplicate name', () => {
      refuse(
        [
          { name: 'a/b', data },
          { name: 'a/b', data },
        ],
        /Duplicate entry name.*a\/b/,
      );
    });
    it('a leading slash', () => {
      refuse([{ name: '/etc/x', data }], /must not start with "\/".*\/etc\/x/);
    });
    it('a ".." segment', () => {
      refuse([{ name: '../x', data }], /"\.\." segment/);
      refuse([{ name: 'a/../x', data }], /"\.\." segment/);
      refuse([{ name: 'a/..', data }], /"\.\." segment/);
    });
    it('a backslash', () => {
      refuse([{ name: 'a\\b', data }], /backslash/);
    });
    it('an invalid timestamp', () => {
      expect(() => writeZip([{ name: 'a', data }], { year: 1979, month: 1, day: 1 })).toThrow(/year/);
      expect(() => writeZip([{ name: 'a', data }], { year: 2000, month: 13, day: 1 })).toThrow(/month/);
      expect(() => writeZip([{ name: 'a', data }], { year: 2000, month: 1, day: 1, seconds: 60 })).toThrow(/seconds/);
    });

    it('accepts names that only contain dots inside a segment', () => {
      expect(() => writeZip([{ name: 'a..b/.c', data }])).not.toThrow();
    });

    it('names the offending entry in the error', () => {
      try {
        writeZip([{ name: 'ok', data }, { name: '/bad', data }]);
        expect.unreachable();
      } catch (e) {
        expect(e).toMatchObject({ name: 'ZipError', entry: '/bad' });
      }
    });
  });
});
