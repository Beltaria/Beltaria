// Synthetic sound files for the sound rule tests and the Sons store tests: Ogg pages with made-up
// identification headers, WAV files and MPEG frames, all built here byte by byte. The pages carry no
// valid checksum: only the header readers use them, never a decoder.

/** The bytes of an ASCII tag such as a chunk or codec name. */
const ascii = (s: string): Uint8Array => new TextEncoder().encode(s);

export interface PageSpec {
  readonly body: Uint8Array;
  readonly granule?: number;
  readonly serial?: number;
  readonly flags?: number;
  readonly version?: number;
}

/** One Ogg page holding `body` (up to 255 * 255 bytes). */
export function oggPage(spec: PageSpec): Uint8Array {
  const lacing: number[] = [];
  let left = spec.body.length;
  do { const n = Math.min(255, left); lacing.push(n); left -= n; } while (left > 0 && lacing.length < 255);
  if (spec.body.length % 255 === 0 && spec.body.length > 0 && lacing.length < 255) lacing.push(0);
  const out = new Uint8Array(27 + lacing.length + spec.body.length);
  const view = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53], 0);
  out[4] = spec.version ?? 0;
  out[5] = spec.flags ?? 0;
  const g = spec.granule ?? 0;
  if (g < 0) { view.setUint32(6, 0xffffffff, true); view.setUint32(10, 0xffffffff, true); }
  else { view.setUint32(6, g % 0x100000000, true); view.setUint32(10, Math.floor(g / 0x100000000), true); }
  view.setUint32(14, spec.serial ?? 1, true);
  out[26] = lacing.length;
  out.set(lacing, 27);
  out.set(spec.body, 27 + lacing.length);
  return out;
}

export function vorbisIdHeader(channels: number, rate: number, version = 0): Uint8Array {
  const b = new Uint8Array(30);
  const view = new DataView(b.buffer);
  b[0] = 1;
  b.set(ascii('vorbis'), 1);
  view.setUint32(7, version, true);
  b[11] = channels;
  view.setUint32(12, rate, true);
  b[28] = 0xb8;
  b[29] = 1;
  return b;
}

export function opusHead(channels: number, preSkip: number): Uint8Array {
  const b = new Uint8Array(19);
  const view = new DataView(b.buffer);
  b.set(ascii('OpusHead'), 0);
  b[8] = 1;
  b[9] = channels;
  view.setUint16(10, preSkip, true);
  view.setUint32(12, 48_000, true);
  return b;
}

export const concat = (...parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

/** A header-only Ogg Vorbis file: identification page, then a last page whose granule gives the length. */
export function vorbisFile(channels: number, rate: number, samples: number, opts: { version?: number; serial?: number } = {}): Uint8Array {
  const serial = opts.serial ?? 7;
  return concat(
    oggPage({ body: vorbisIdHeader(channels, rate, opts.version ?? 0), flags: 0x02, serial }),
    oggPage({ body: new Uint8Array([3, 1, 2, 3]), granule: -1, serial }),
    oggPage({ body: new Uint8Array(40), granule: samples, serial, flags: 0x04 }),
  );
}

/** A 16-bit PCM WAV file of the given samples (one Float32Array per channel). */
export function wavFile(channels: readonly Float32Array[], rate: number): Uint8Array {
  const n = channels[0]?.length ?? 0;
  const c = channels.length;
  const out = new Uint8Array(44 + n * c * 2);
  const view = new DataView(out.buffer);
  const text = (at: number, s: string): void => { out.set(ascii(s), at); };
  text(0, 'RIFF'); view.setUint32(4, 36 + n * c * 2, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, c, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * c * 2, true); view.setUint16(32, c * 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, n * c * 2, true);
  for (let i = 0; i < n; i++) {
    for (let ch = 0; ch < c; ch++) {
      const x = Math.max(-1, Math.min(1, channels[ch]?.[i] ?? 0));
      view.setInt16(44 + (i * c + ch) * 2, Math.round(x * 32767), true);
    }
  }
  return out;
}

/** `count` silent MPEG-1 layer III frames, 128 kbit/s, 44.1 kHz, mono (417 bytes, 1152 samples each). */
export function mp3Frames(count: number, id3 = false): Uint8Array {
  const frame = new Uint8Array(417);
  frame.set([0xff, 0xfb, 0x90, 0xc4]);
  const frames = Array.from({ length: count }, () => frame);
  const tag = id3 ? [new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 5]), new Uint8Array(5)] : [];
  return concat(...tag, ...frames);
}

/** A sine wave of `seconds` at `freq` Hz and amplitude `amp`. */
export function sine(seconds: number, rate: number, freq: number, amp: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}
