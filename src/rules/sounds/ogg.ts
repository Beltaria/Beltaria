// Reading an Ogg file without decoding it: the page layout (RFC 3533), the identification header of
// its first stream (Vorbis I, or Opus for imports) and its length from the granule position of the
// stream's last page. Every byte is untrusted: each read is bounds-checked, and a broken page ends the
// scan with what was read so far instead of throwing.

export type OggCodec = 'vorbis' | 'opus' | 'other';

/** One Ogg page header as read from the bytes. */
export interface OggPage {
  readonly offset: number;
  readonly version: number;
  readonly flags: number;
  /** -1 when the page ends no packet (all bits set). Precision beyond 2^53 is lost, which no real sound reaches. */
  readonly granule: number;
  readonly serial: number;
  readonly segments: number;
  /** Start of the page body. */
  readonly bodyOffset: number;
  readonly bodyLength: number;
}

/** What the identification header of the first stream says. */
export interface OggIdentity {
  readonly codec: OggCodec;
  /** Vorbis: the version field; Opus: the version byte; other: -1. */
  readonly codecVersion: number;
  readonly channels: number;
  /** Vorbis: the sample rate; Opus: the input rate it declares (playback is always 48 kHz). */
  readonly rate: number;
  /** Opus only: samples to skip at the start (48 kHz). */
  readonly preSkip: number;
}

const HEADER_BYTES = 27;
const BOS = 0x02;

const u32 = (b: Uint8Array, at: number): number => ((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16) | ((b[at + 3] ?? 0) << 24)) >>> 0;
const u16 = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);

/** True when the four bytes at `at` are the capture pattern "OggS". */
export function isCapture(b: Uint8Array, at: number): boolean {
  return b[at] === 0x4f && b[at + 1] === 0x67 && b[at + 2] === 0x67 && b[at + 3] === 0x53;
}

/** The page at `offset`, or null when no whole page starts there. */
export function readPage(b: Uint8Array, offset: number): OggPage | null {
  if (offset < 0 || offset + HEADER_BYTES > b.length || !isCapture(b, offset)) return null;
  const segments = b[offset + 26] ?? 0;
  const bodyOffset = offset + HEADER_BYTES + segments;
  if (bodyOffset > b.length) return null;
  let bodyLength = 0;
  for (let i = 0; i < segments; i++) bodyLength += b[offset + HEADER_BYTES + i] ?? 0;
  if (bodyOffset + bodyLength > b.length) return null;
  const lo = u32(b, offset + 6);
  const hi = u32(b, offset + 10);
  const granule = lo === 0xffffffff && hi === 0xffffffff ? -1 : hi * 0x100000000 + lo;
  return { offset, version: b[offset + 4] ?? 0, flags: b[offset + 5] ?? 0, granule, serial: u32(b, offset + 14), segments, bodyOffset, bodyLength };
}

/** Every whole page from the start, in order; stops at the first byte that does not start a page. */
export function readPages(b: Uint8Array): OggPage[] {
  const pages: OggPage[] = [];
  let at = 0;
  for (;;) {
    const page = readPage(b, at);
    if (!page) return pages;
    pages.push(page);
    at = page.bodyOffset + page.bodyLength;
  }
}

/** The identification header carried by a first page's body. */
export function readIdentity(b: Uint8Array, page: OggPage): OggIdentity {
  const at = page.bodyOffset;
  const end = page.bodyOffset + page.bodyLength;
  const text = (from: number, n: number): string => (from + n <= end ? String.fromCharCode(...b.subarray(from, from + n)) : '');
  if (b[at] === 0x01 && text(at + 1, 6) === 'vorbis' && at + 16 <= end) {
    return { codec: 'vorbis', codecVersion: u32(b, at + 7), channels: b[at + 11] ?? 0, rate: u32(b, at + 12), preSkip: 0 };
  }
  if (text(at, 8) === 'OpusHead' && at + 16 <= end) {
    return { codec: 'opus', codecVersion: b[at + 8] ?? 0, channels: b[at + 9] ?? 0, rate: u32(b, at + 12), preSkip: u16(b, at + 10) };
  }
  return { codec: 'other', codecVersion: -1, channels: 0, rate: 0, preSkip: 0 };
}

/** What a scan of a whole file finds. */
export interface OggScan {
  readonly first: OggPage | null;
  readonly identity: OggIdentity | null;
  /** Length in seconds from the last granule of the first stream; null when none is readable. */
  readonly seconds: number | null;
}

/** Scans every page: the first stream's identity and its length. */
export function scanOgg(b: Uint8Array): OggScan {
  const pages = readPages(b);
  const first = pages[0] ?? null;
  if (!first) return { first: null, identity: null, seconds: null };
  const identity = readIdentity(b, first);
  let granule = -1;
  for (const p of pages) if (p.serial === first.serial && p.granule >= 0) granule = p.granule;
  let seconds: number | null = null;
  if (granule >= 0) {
    if (identity.codec === 'vorbis' && identity.rate > 0) seconds = granule / identity.rate;
    else if (identity.codec === 'opus') seconds = Math.max(0, granule - identity.preSkip) / 48_000;
  }
  return { first, identity, seconds };
}

/** True when the page starts a stream (beginning-of-stream flag). */
export const startsStream = (page: OggPage): boolean => (page.flags & BOS) !== 0;
