import { crc32 } from './crc32';
import { ZipError } from './zip-error';

/** One file to store. `name` uses forward slashes; `data` is not modified. */
export interface ZipInputEntry {
  readonly name: string;
  readonly data: Uint8Array;
}

/** A calendar timestamp in MS-DOS resolution (2 s), without time zone. Year range 1980..2107. */
export interface DosTimestamp {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hours?: number;
  readonly minutes?: number;
  readonly seconds?: number;
}

/** Default timestamp: 1980-01-01 00:00:00, the DOS epoch, so the output never depends on the clock. */
export const DEFAULT_ZIP_TIMESTAMP: DosTimestamp = Object.freeze({ year: 1980, month: 1, day: 1 });

/**
 * Converts a Date to a DosTimestamp using the local calendar fields, as the old pages did.
 * Call it at the edge (UI) when a real clock value is wanted; the writer itself never reads the clock.
 */
export function dosTimestampFromDate(d: Date): DosTimestamp {
  return {
    year: Math.max(1980, d.getFullYear()),
    month: d.getMonth() + 1,
    day: d.getDate(),
    hours: d.getHours(),
    minutes: d.getMinutes(),
    seconds: d.getSeconds(),
  };
}

const MAX_U32 = 0xffffffff;
const MAX_U16 = 0xffff;

function checkRange(label: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ZipError(`Invalid zip timestamp: ${label} must be an integer in ${String(min)}..${String(max)}, got ${String(value)}`);
  }
  return value;
}

function encodeTimestamp(ts: DosTimestamp): { time: number; date: number } {
  const year = checkRange('year', ts.year, 1980, 2107);
  const month = checkRange('month', ts.month, 1, 12);
  const day = checkRange('day', ts.day, 1, 31);
  const hours = checkRange('hours', ts.hours ?? 0, 0, 23);
  const minutes = checkRange('minutes', ts.minutes ?? 0, 0, 59);
  const seconds = checkRange('seconds', ts.seconds ?? 0, 0, 59);
  return {
    time: (hours << 11) | (minutes << 5) | (seconds >> 1),
    date: ((year - 1980) << 9) | (month << 5) | day,
  };
}

/** Throws a contextual ZipError when `name` cannot be a safe archive path. */
function validateName(name: string): void {
  if (name === '') throw new ZipError('Empty entry name in zip');
  if (name.startsWith('/')) throw new ZipError('Entry name must not start with "/"', name);
  if (name.includes('\\')) throw new ZipError('Entry name must not contain a backslash', name);
  if (name.split('/').includes('..')) throw new ZipError('Entry name must not contain a ".." segment', name);
}

/**
 * Builds a zip archive with every entry STORED (no compression), UTF-8 names (flag bit 11).
 *
 * Deterministic: the same entries and timestamp always give the same bytes. All entries share one
 * timestamp (default: DOS epoch). Fails fast, before any output, on an empty entry list, an empty,
 * duplicate, absolute, backslashed or `..` name, or a size that would need Zip64 (unsupported).
 */
export function writeZip(
  entries: readonly ZipInputEntry[],
  timestamp: DosTimestamp = DEFAULT_ZIP_TIMESTAMP,
): Uint8Array {
  if (entries.length === 0) throw new ZipError('Nothing to put in the zip (no entries)');
  if (entries.length >= MAX_U16) throw new ZipError(`Too many entries for a non-Zip64 archive: ${String(entries.length)}`);
  const { time, date } = encodeTimestamp(timestamp);
  const encoder = new TextEncoder();
  const seen = new Set<string>();
  const prepared = entries.map((e) => {
    validateName(e.name);
    if (seen.has(e.name)) throw new ZipError('Duplicate entry name in zip', e.name);
    seen.add(e.name);
    const nameBytes = encoder.encode(e.name);
    if (nameBytes.length > MAX_U16) throw new ZipError('Entry name too long', e.name.slice(0, 40));
    if (e.data.length >= MAX_U32) throw new ZipError('Entry too large for a non-Zip64 archive', e.name);
    return { nameBytes, data: e.data, crc: crc32(e.data) };
  });

  let total = 22;
  for (const p of prepared) total += 30 + p.nameBytes.length + p.data.length + 46 + p.nameBytes.length;
  if (total >= MAX_U32) throw new ZipError('Archive too large for a non-Zip64 archive');

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  let o = 0;
  const offsets: number[] = [];
  for (const p of prepared) {
    offsets.push(o);
    dv.setUint32(o, 0x04034b50, true);
    dv.setUint16(o + 4, 20, true); // version needed
    dv.setUint16(o + 6, 0x0800, true); // UTF-8 names
    dv.setUint16(o + 8, 0, true); // method: STORE
    dv.setUint16(o + 10, time, true);
    dv.setUint16(o + 12, date, true);
    dv.setUint32(o + 14, p.crc, true);
    dv.setUint32(o + 18, p.data.length, true);
    dv.setUint32(o + 22, p.data.length, true);
    dv.setUint16(o + 26, p.nameBytes.length, true);
    dv.setUint16(o + 28, 0, true);
    out.set(p.nameBytes, o + 30);
    o += 30 + p.nameBytes.length;
    out.set(p.data, o);
    o += p.data.length;
  }
  const cdStart = o;
  prepared.forEach((p, i) => {
    dv.setUint32(o, 0x02014b50, true);
    dv.setUint16(o + 4, 20, true); // version made by
    dv.setUint16(o + 6, 20, true); // version needed
    dv.setUint16(o + 8, 0x0800, true);
    dv.setUint16(o + 10, 0, true);
    dv.setUint16(o + 12, time, true);
    dv.setUint16(o + 14, date, true);
    dv.setUint32(o + 16, p.crc, true);
    dv.setUint32(o + 20, p.data.length, true);
    dv.setUint32(o + 24, p.data.length, true);
    dv.setUint16(o + 28, p.nameBytes.length, true);
    // extra, comment, disk, internal and external attributes stay 0
    dv.setUint32(o + 42, offsets[i] ?? 0, true);
    out.set(p.nameBytes, o + 46);
    o += 46 + p.nameBytes.length;
  });
  dv.setUint32(o, 0x06054b50, true);
  dv.setUint16(o + 8, prepared.length, true);
  dv.setUint16(o + 10, prepared.length, true);
  dv.setUint32(o + 12, o - cdStart, true);
  dv.setUint32(o + 16, cdStart, true);
  return out;
}
