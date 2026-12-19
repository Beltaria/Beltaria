import * as fc from 'fast-check';
import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { extractZipEntry, indexZip, type ZipEntry } from './zip-read';
import { ZipError } from './zip-error';
import { writeZip } from './zip-write';

const text = (s: string): Uint8Array => new TextEncoder().encode(s);

/** Layout of writeZip([{ name: 'a.txt', data: 'hello' }]): local 35, data 5, central 51, end of directory 22. */
const SAMPLE = writeZip([{ name: 'a.txt', data: text('hello') }]);
const LOCAL = 0;
const CENTRAL = 40;
const EOCD = 91;

/** Little-endian field writers; each returns an editor for `patched`. */
type Edit = (dv: DataView) => void;
const w8 =
  (at: number, v: number): Edit =>
  (dv) => {
    dv.setUint8(at, v);
  };
const w16 =
  (at: number, v: number): Edit =>
  (dv) => {
    dv.setUint16(at, v, true);
  };
const w32 =
  (at: number, v: number): Edit =>
  (dv) => {
    dv.setUint32(at, v, true);
  };

function patched(source: Uint8Array, ...edits: Edit[]): Uint8Array {
  const copy = source.slice();
  const dv = new DataView(copy.buffer);
  for (const edit of edits) edit(dv);
  return copy;
}

async function readAll(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const entry of indexZip(bytes).values()) {
    if (!entry.isDirectory) out.set(entry.name, await extractZipEntry(bytes, entry));
  }
  return out;
}

async function expectZipError(run: () => unknown, message: RegExp): Promise<void> {
  let caught: unknown;
  try {
    await run();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(ZipError);
  expect((caught as ZipError).message).toMatch(message);
}

function firstEntry(bytes: Uint8Array): ZipEntry {
  const e = [...indexZip(bytes).values()][0];
  if (!e) throw new Error('test archive has no entry');
  return e;
}

/** Extracts the first entry of a (possibly forged) archive. */
async function extractFirst(bytes: Uint8Array): Promise<Uint8Array> {
  return extractZipEntry(bytes, firstEntry(bytes));
}

const fileMapArb = fc.dictionary(
  fc.string({ unit: fc.constantFrom(...'abcdef012_.-é日'.split('')), minLength: 1, maxLength: 6 }),
  fc.uint8Array({ maxLength: 3000 }),
  { minKeys: 1, maxKeys: 6 },
);

describe('indexZip / extractZipEntry on valid archives', () => {
  it('reads our own writer (round trip)', async () => {
    const entries = [
      { name: 'dir/a.txt', data: text('alpha') },
      { name: 'é/日本.bin', data: Uint8Array.from([0, 1, 2, 255]) },
      { name: 'empty', data: new Uint8Array(0) },
    ];
    const out = await readAll(writeZip(entries));
    expect([...out.keys()]).toEqual(entries.map((e) => e.name));
    for (const e of entries) expect(out.get(e.name)).toEqual(e.data);
  });

  it('indexes without extracting, with the central directory fields', () => {
    expect(firstEntry(SAMPLE)).toMatchObject({
      name: 'a.txt',
      method: 0,
      size: 5,
      compressedSize: 5,
      isDirectory: false,
    });
  });

  it.each([0, 6] as const)('reads fflate archives at level %i (property)', async (level) => {
    await fc.assert(
      fc.property(fileMapArb, async (files) => {
        const input: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
        for (const [name, data] of Object.entries(files)) input[name] = [data, { level }];
        const out = await readAll(zipSync(input));
        expect([...out.keys()].sort()).toEqual(Object.keys(files).sort());
        for (const [name, data] of Object.entries(files)) expect(out.get(name)).toEqual(data);
      }),
      { numRuns: 60 },
    );
  });

  it('uses DEFLATE for compressible data at level 6', async () => {
    const data = new Uint8Array(50_000).fill(7);
    const zip = zipSync({ big: [data, { level: 6 }] });
    expect(firstEntry(zip).method).toBe(8);
    expect(firstEntry(zip).compressedSize).toBeLessThan(1000);
    expect((await readAll(zip)).get('big')).toEqual(data);
  });

  it('lists directory entries and flags them', () => {
    const zip = zipSync({ 'd/': new Uint8Array(0), 'd/f': [text('x'), { level: 0 }] });
    expect(indexZip(zip).get('d/')?.isDirectory).toBe(true);
    expect(indexZip(zip).get('d/f')?.isDirectory).toBe(false);
  });

  it('accepts an archive comment', async () => {
    const withComment = new Uint8Array(SAMPLE.length + 4);
    withComment.set(SAMPLE);
    withComment.set(text('note'), SAMPLE.length);
    w16(EOCD + 20, 4)(new DataView(withComment.buffer));
    expect((await readAll(withComment)).get('a.txt')).toEqual(text('hello'));
  });

  it('returns a copy, not a view of the input', async () => {
    const entry = firstEntry(SAMPLE);
    const a = await extractZipEntry(SAMPLE, entry);
    a.fill(0);
    expect(await extractZipEntry(SAMPLE, entry)).toEqual(text('hello'));
  });
});

describe('forged archives', () => {
  it('rejects a file that is too short', async () => {
    await expectZipError(() => indexZip(new Uint8Array(10)), /too short/);
    await expectZipError(() => indexZip(new Uint8Array(0)), /too short/);
  });

  it('rejects every truncation of a valid archive with a ZipError', () => {
    for (let n = 0; n < SAMPLE.length; n++) {
      expect(() => indexZip(SAMPLE.subarray(0, n)), `prefix of ${String(n)} bytes`).toThrow(ZipError);
    }
  });

  it('rejects a missing end-of-directory signature', async () => {
    await expectZipError(() => indexZip(patched(SAMPLE, w32(EOCD, 0))), /end of central directory not found/);
  });

  it('rejects a central directory offset past the end', async () => {
    const bad = patched(SAMPLE, w32(EOCD + 16, SAMPLE.length + 1000));
    await expectZipError(() => indexZip(bad), /central directory.*outside the file/);
  });

  it('rejects a central directory size past the end', async () => {
    await expectZipError(() => indexZip(patched(SAMPLE, w32(EOCD + 12, 0x7fffffff))), /outside the file/);
  });

  it('rejects an entry count larger than the directory', async () => {
    const bad = patched(SAMPLE, w16(EOCD + 8, 500), w16(EOCD + 10, 500));
    await expectZipError(() => indexZip(bad), /bad central directory record 2 of 500/);
  });

  it('rejects a bad central directory record signature', async () => {
    await expectZipError(() => indexZip(patched(SAMPLE, w32(CENTRAL, 0x12345678))), /bad central directory record 1/);
  });

  it('rejects a central record whose name runs past the directory', async () => {
    await expectZipError(() => indexZip(patched(SAMPLE, w16(CENTRAL + 28, 60000))), /runs past the directory/);
  });

  it('rejects duplicate names in the directory', async () => {
    const two = writeZip([
      { name: 'a', data: text('1') },
      { name: 'b', data: text('2') },
    ]);
    const second = 30 + 1 + 1 + 30 + 1 + 1 + 46 + 1; // start of the second central record
    const bad = patched(two, w8(second + 46, 'a'.charCodeAt(0)));
    await expectZipError(() => indexZip(bad), /duplicate entry name.*"a"/);
  });

  it('rejects a bad local header signature on extraction', async () => {
    await expectZipError(() => extractFirst(patched(SAMPLE, w32(LOCAL, 0))), /bad local header signature/);
  });

  it('rejects a local header offset outside the file', async () => {
    const bad = patched(SAMPLE, w32(CENTRAL + 42, 0xfffffff0));
    await expectZipError(() => extractFirst(bad), /local header offset.*outside the file/);
  });

  it('rejects an entry size larger than the buffer', async () => {
    const bad = patched(SAMPLE, w32(CENTRAL + 20, 0x0fffffff), w32(CENTRAL + 24, 0x0fffffff));
    await expectZipError(() => extractFirst(bad), /runs past the file/);
  });

  it('rejects a STORE entry whose two sizes differ', async () => {
    await expectZipError(() => extractFirst(patched(SAMPLE, w32(CENTRAL + 24, 4))), /sizes differ/);
  });

  it('rejects a wrong CRC', async () => {
    await expectZipError(() => extractFirst(patched(SAMPLE, w32(CENTRAL + 16, 0xdeadbeef))), /CRC-32 mismatch.*a\.txt/);
  });

  it('rejects corrupted content through the CRC', async () => {
    await expectZipError(() => extractFirst(patched(SAMPLE, w8(35, 0x58))), /CRC-32 mismatch/);
  });

  it('rejects a forged entry record that is not from the index', async () => {
    const forged: ZipEntry = { ...firstEntry(SAMPLE), localHeaderOffset: -5 };
    await expectZipError(() => extractZipEntry(SAMPLE, forged), /outside the file/);
  });

  it('rejects a forged entry record with a negative or non-integer size, as a ZipError', async () => {
    const stored = firstEntry(SAMPLE);
    const deflated = firstEntry(zipSync({ d: [new Uint8Array(500).fill(3), { level: 6 }] }));
    const deflatedZip = zipSync({ d: [new Uint8Array(500).fill(3), { level: 6 }] });
    for (const bad of [-1, -5000, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      for (const field of ['size', 'compressedSize'] as const) {
        await expectZipError(() => extractZipEntry(SAMPLE, { ...stored, [field]: bad }), /size/);
        await expectZipError(() => extractZipEntry(deflatedZip, { ...deflated, [field]: bad }), /size/);
      }
    }
  });

  it('refuses Zip64 markers', async () => {
    await expectZipError(() => indexZip(patched(SAMPLE, w16(EOCD + 10, 0xffff))), /Zip64/);
    await expectZipError(() => indexZip(patched(SAMPLE, w32(EOCD + 16, 0xffffffff))), /Zip64/);
    await expectZipError(() => indexZip(patched(SAMPLE, w32(CENTRAL + 24, 0xffffffff))), /Zip64 entry/);
  });

  it('refuses encryption and unknown methods', async () => {
    await expectZipError(() => extractFirst(patched(SAMPLE, w16(CENTRAL + 8, 0x0801))), /encrypted entry/);
    await expectZipError(() => extractFirst(patched(SAMPLE, w16(CENTRAL + 10, 99))), /AES/);
    await expectZipError(() => extractFirst(patched(SAMPLE, w16(CENTRAL + 10, 12))), /compression method 12/);
  });

  it('refuses a multi-disk archive', async () => {
    await expectZipError(() => indexZip(patched(SAMPLE, w16(EOCD + 4, 1))), /multi-disk/);
  });

  it('refuses an entry larger than the size limit before allocating', async () => {
    const entry = firstEntry(SAMPLE);
    await expectZipError(() => extractZipEntry(SAMPLE, entry, { maxEntrySize: 4 }), /too large/);
    await expectZipError(() => extractFirst(patched(SAMPLE, w32(CENTRAL + 24, 0xfffffff0))), /too large/);
  });

  describe('DEFLATE', () => {
    const DEFLATED = zipSync({ z: [new Uint8Array(200_000), { level: 6 }] });
    const dvOf = (zip: Uint8Array): DataView => new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const centralOf = dvOf(DEFLATED).getUint32(DEFLATED.length - 22 + 16, true);

    it('stops a stream that inflates past its declared size (decompression bomb)', async () => {
      await expectZipError(
        () => extractFirst(patched(DEFLATED, w32(centralOf + 24, 100))),
        /inflates past its declared size/,
      );
    });

    it('rejects a stream that inflates to less than declared', async () => {
      await expectZipError(
        () => extractFirst(patched(DEFLATED, w32(centralOf + 24, 300_000))),
        /inflates to 200000 bytes, declared 300000/,
      );
    });

    it('rejects invalid DEFLATE data', async () => {
      const bad = patched(
        DEFLATED,
        ...Array.from({ length: 8 }, (_, i) => w8(31 + i, 0xff)),
      );
      await expectZipError(() => extractFirst(bad), /invalid DEFLATE data|CRC-32 mismatch|inflates/);
    });

    it('rejects a truncated DEFLATE stream', async () => {
      const compressed = dvOf(DEFLATED).getUint32(centralOf + 20, true);
      await expectZipError(
        () => extractFirst(patched(DEFLATED, w32(centralOf + 20, compressed - 3))),
        /DEFLATE|inflates/,
      );
    });
  });

  it('never throws anything but ZipError on random corruption, and never hangs (fuzz)', async () => {
    const base = zipSync({
      a: [text('hello hello hello hello'), { level: 6 }],
      b: [Uint8Array.from([1, 2, 3, 4]), { level: 0 }],
    });
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(base.length - 1), fc.integer({ min: 0, max: 255 })), { minLength: 1, maxLength: 6 }),
        fc.option(fc.nat(base.length), { nil: undefined }),
        async (edits, cut) => {
          const copy = base.slice();
          for (const [at, value] of edits) copy[at] = value;
          const bytes = cut === undefined ? copy : copy.subarray(0, cut);
          try {
            await readAll(bytes);
          } catch (e) {
            expect(e).toBeInstanceOf(ZipError);
          }
        },
      ),
      { numRuns: 400 },
    );
  });
});
