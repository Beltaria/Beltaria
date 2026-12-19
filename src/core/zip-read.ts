import { crc32 } from './crc32';
import { ZipError } from './zip-error';

/**
 * Zip reader for UNTRUSTED input: index the central directory first, then extract one entry on demand
 * (lazy extraction). Every offset, length and size is checked against the buffer before use, the CRC-32 of
 * each extracted entry is verified, and every failure is a ZipError, never an out-of-bounds read.
 *
 * Supported: STORE (0) and DEFLATE (8, through the platform `DecompressionStream('deflate-raw')`).
 * Refused with a clear error: Zip64 (sizes, offsets or counts past 32/16 bits), encryption (traditional,
 * strong, or AES method 99), multi-disk archives and any other compression method.
 */

export interface ZipEntry {
  readonly name: string;
  /** General purpose bit flags from the central directory. */
  readonly flags: number;
  /** Compression method: 0 = STORE, 8 = DEFLATE. */
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  /** Declared uncompressed size. */
  readonly size: number;
  readonly localHeaderOffset: number;
  readonly isDirectory: boolean;
}

export type ZipIndex = ReadonlyMap<string, ZipEntry>;

export interface ExtractOptions {
  /** Largest uncompressed size accepted for one entry (decompression-bomb guard). Default 256 MiB. */
  readonly maxEntrySize?: number;
}

export const DEFAULT_MAX_ENTRY_SIZE = 256 * 1024 * 1024;

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const EOCD_SIZE = 22;
const MAX_COMMENT = 0xffff;
const U32_SENTINEL = 0xffffffff;
const U16_SENTINEL = 0xffff;

/** Reads the central directory and returns the entries by name. Throws ZipError on any inconsistency. */
export function indexZip(bytes: Uint8Array): ZipIndex {
  const len = bytes.length;
  if (len < EOCD_SIZE) throw new ZipError(`Invalid zip: file too short (${String(len)} bytes)`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let eocd = -1;
  for (let i = len - EOCD_SIZE; i >= Math.max(0, len - EOCD_SIZE - MAX_COMMENT); i--) {
    if (dv.getUint32(i, true) === EOCD_SIG && i + EOCD_SIZE + dv.getUint16(i + 20, true) <= len) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('Invalid zip: end of central directory not found');

  const disk = dv.getUint16(eocd + 4, true);
  const cdDisk = dv.getUint16(eocd + 6, true);
  const countHere = dv.getUint16(eocd + 8, true);
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (count === U16_SENTINEL || cdSize === U32_SENTINEL || cdOffset === U32_SENTINEL) {
    throw new ZipError('Unsupported zip: Zip64 archives are not supported');
  }
  if (eocd >= 20 && dv.getUint32(eocd - 20, true) === ZIP64_LOCATOR_SIG) {
    throw new ZipError('Unsupported zip: Zip64 archives are not supported');
  }
  if (disk !== 0 || cdDisk !== 0 || countHere !== count) {
    throw new ZipError('Unsupported zip: multi-disk archives are not supported');
  }
  const cdEnd = cdOffset + cdSize;
  if (cdEnd > eocd) {
    throw new ZipError(
      `Corrupt zip: central directory (offset ${String(cdOffset)}, size ${String(cdSize)}) lies outside the file`,
    );
  }

  const decoder = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cdEnd || dv.getUint32(p, true) !== CEN_SIG) {
      throw new ZipError(`Corrupt zip: bad central directory record ${String(i + 1)} of ${String(count)}`);
    }
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const compressedSize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localHeaderOffset = dv.getUint32(p + 42, true);
    const next = p + 46 + nameLen + extraLen + commentLen;
    if (next > cdEnd) {
      throw new ZipError(`Corrupt zip: central directory record ${String(i + 1)} runs past the directory`);
    }
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (compressedSize === U32_SENTINEL || size === U32_SENTINEL || localHeaderOffset === U32_SENTINEL) {
      throw new ZipError('Unsupported zip: Zip64 entry', name);
    }
    if (entries.has(name)) throw new ZipError('Corrupt zip: duplicate entry name', name);
    entries.set(name, {
      name,
      flags,
      method,
      crc,
      compressedSize,
      size,
      localHeaderOffset,
      isDirectory: name.endsWith('/'),
    });
    p = next;
  }
  return entries;
}

/**
 * Inflates a raw DEFLATE stream with the platform decompressor. Output is capped at `expectedSize`
 * bytes: a stream that yields more is cancelled and refused, one that yields less is refused.
 */
export async function inflateRaw(data: Uint8Array, expectedSize: number, entryName?: string): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new ZipError('This runtime has no DecompressionStream: cannot read DEFLATE entries', entryName);
  }
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(new Uint8Array(data));
      controller.close();
    },
  });
  const reader = source.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const out = new Uint8Array(expectedSize);
  let written = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (written + value.length > expectedSize) {
        await reader.cancel();
        throw new ZipError(`Corrupt zip: entry inflates past its declared size (${String(expectedSize)} bytes)`, entryName);
      }
      out.set(value, written);
      written += value.length;
    }
  } catch (e) {
    if (e instanceof ZipError) throw e;
    throw new ZipError(`Corrupt zip: invalid DEFLATE data (${e instanceof Error ? e.message : String(e)})`, entryName);
  }
  if (written !== expectedSize) {
    throw new ZipError(
      `Corrupt zip: entry inflates to ${String(written)} bytes, declared ${String(expectedSize)}`,
      entryName,
    );
  }
  return out;
}

/**
 * Extracts one entry. The entry record is re-validated against `bytes` (it may come from anywhere), the
 * result is a fresh copy, and its length and CRC-32 must match the central directory.
 */
export async function extractZipEntry(
  bytes: Uint8Array,
  entry: ZipEntry,
  options: ExtractOptions = {},
): Promise<Uint8Array> {
  const maxEntrySize = options.maxEntrySize ?? DEFAULT_MAX_ENTRY_SIZE;
  const name = entry.name;
  if ((entry.flags & 0x41) !== 0) throw new ZipError('Unsupported zip: encrypted entry', name);
  if (entry.method === 99) throw new ZipError('Unsupported zip: AES-encrypted entry', name);
  if (entry.method !== 0 && entry.method !== 8) {
    throw new ZipError(`Unsupported zip: compression method ${String(entry.method)}`, name);
  }
  for (const [label, value] of [['size', entry.size], ['compressed size', entry.compressedSize]] as const) {
    if (!Number.isInteger(value) || value < 0) {
      throw new ZipError(`Corrupt zip: entry ${label} ${String(value)} is not a non-negative integer`, name);
    }
  }
  if (entry.size > maxEntrySize) {
    throw new ZipError(`Entry too large: ${String(entry.size)} bytes declared, limit ${String(maxEntrySize)}`, name);
  }
  const len = bytes.length;
  const lho = entry.localHeaderOffset;
  if (!Number.isInteger(lho) || lho < 0 || lho + 30 > len) {
    throw new ZipError(`Corrupt zip: local header offset ${String(lho)} is outside the file`, name);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(lho, true) !== LOC_SIG) throw new ZipError('Corrupt zip: bad local header signature', name);
  const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
  const end = start + entry.compressedSize;
  if (!Number.isInteger(end) || start > len || end > len) {
    throw new ZipError(
      `Corrupt zip: entry data (${String(entry.compressedSize)} bytes at ${String(start)}) runs past the file (${String(len)} bytes)`,
      name,
    );
  }
  const raw = bytes.subarray(start, end);
  let data: Uint8Array;
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.size) {
      throw new ZipError('Corrupt zip: STORE entry whose compressed and uncompressed sizes differ', name);
    }
    data = raw.slice();
  } else {
    data = await inflateRaw(raw, entry.size, name);
  }
  if (data.length !== entry.size) throw new ZipError('Corrupt zip: extracted size differs from the declared size', name);
  if (crc32(data) !== entry.crc) throw new ZipError('Corrupt zip: CRC-32 mismatch', name);
  return data;
}
