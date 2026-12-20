// The import boundary: what a dropped or picked sound file is, and how long it lasts, read from its
// headers before any decoding. The file is untrusted: the size is bounded before it is read, the length
// before it is decoded, and every answer is a French sentence naming the file and the problem.
import { scanOgg } from './ogg';

/**
 * The Studio's own bounds on an import (the pack sets none): enough for any sound effect or short
 * music, small enough that decoding and encoding stay within a browser tab's memory.
 */
export const IMPORT_LIMITS = Object.freeze({ maxBytes: 32 * 1024 * 1024, maxSeconds: 300 });

export type InputFormat = 'wav' | 'mp3' | 'ogg';

export interface Probe {
  readonly format: InputFormat;
  readonly seconds: number;
  readonly channels: number;
  readonly rate: number;
}

export type ProbeResult = { readonly ok: true; readonly probe: Probe } | { readonly ok: false; readonly problem: string };

const EXTENSIONS: readonly string[] = ['ogg', 'mp3', 'wav'];
const u32 = (b: Uint8Array, at: number): number => ((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16) | ((b[at + 3] ?? 0) << 24)) >>> 0;
const u16 = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const ascii = (b: Uint8Array, at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n));

const mib = (n: number): string => (n / (1024 * 1024)).toLocaleString('fr-FR', { maximumFractionDigits: 1 });

/** The refusal of a file by its name and size alone, before a byte is read; null when it may be read. */
export function nameSizeProblem(name: string, size: number): string | null {
  const ext = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  if (!EXTENSIONS.includes(ext)) return `« ${name} » : seuls les fichiers .ogg, .mp3 et .wav sont acceptés.`;
  if (size === 0) return `« ${name} » : le fichier est vide.`;
  if (size > IMPORT_LIMITS.maxBytes) return `« ${name} » : ${mib(size)} Mio, au-delà de la limite de ${mib(IMPORT_LIMITS.maxBytes)} Mio.`;
  return null;
}

/** The refusal of a length, null when it is within the bound. */
export function lengthProblem(name: string, seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return `« ${name} » : aucun son dans ce fichier.`;
  if (seconds > IMPORT_LIMITS.maxSeconds) {
    return `« ${name} » : ${Math.round(seconds).toLocaleString('fr-FR')} s, au-delà de la limite de ${String(IMPORT_LIMITS.maxSeconds)} s.`;
  }
  return null;
}

/**
 * Sample codings whose frames are one fixed-size block per sample instant (PCM, float, A-law, mu-law, and
 * the extensible header that wraps them): their length follows from the data size alone.
 */
const WAV_PLAIN_CODINGS: readonly number[] = [0x0001, 0x0003, 0x0006, 0x0007, 0xfffe];

/**
 * A WAV file's format and length from its RIFF chunks; the data chunk is clamped to the bytes there. The
 * length is counted the way a decoder counts it, data bytes over the frame size and the rate: the header's
 * byte-rate field is ignored by decoders, so a forged one must not shorten the bound.
 */
export function readWav(b: Uint8Array): Omit<Probe, 'format'> | string {
  if (b.length < 12 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WAVE') return 'en-tête RIFF/WAVE absent';
  let at = 12;
  let fmt: { coding: number; channels: number; rate: number; blockAlign: number; bits: number } | null = null;
  while (at + 8 <= b.length) {
    const id = ascii(b, at, 4);
    const size = u32(b, at + 4);
    const body = at + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > b.length) return 'bloc fmt coupé';
      fmt = { coding: u16(b, body), channels: u16(b, body + 2), rate: u32(b, body + 4), blockAlign: u16(b, body + 12), bits: u16(b, body + 14) };
    } else if (id === 'data') {
      if (!fmt) return 'bloc data avant le bloc fmt';
      if (!WAV_PLAIN_CODINGS.includes(fmt.coding)) return `codage ${String(fmt.coding)} non pris en charge (PCM attendu)`;
      if (fmt.channels === 0 || fmt.rate === 0 || fmt.bits === 0) return 'bloc fmt invalide : aucun canal, aucune fréquence ou aucune taille d’échantillon';
      // The frame size a decoder uses comes from the channels and the sample size; a block-align field
      // that disagrees is a forged header.
      const frame = fmt.channels * Math.ceil(fmt.bits / 8);
      if (fmt.blockAlign !== frame) return `bloc fmt incohérent : trame de ${String(fmt.blockAlign)} octets annoncée, ${String(frame)} attendus`;
      const bytes = Math.min(size, b.length - body);
      return { channels: fmt.channels, rate: fmt.rate, seconds: Math.floor(bytes / frame) / fmt.rate };
    }
    at = body + size + (size % 2);
  }
  return 'aucun bloc data';
}

const BITRATES: Readonly<Record<string, readonly number[]>> = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES: Readonly<Record<number, readonly number[]>> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/** One MPEG audio frame header at `at`: its length in bytes, samples and rate; null when none starts there. */
export function mpegFrame(b: Uint8Array, at: number): { length: number; samples: number; rate: number; channels: number } | null {
  if (at + 4 > b.length) return null;
  const h1 = b[at + 1] ?? 0;
  const h2 = b[at + 2] ?? 0;
  if (b[at] !== 0xff || (h1 & 0xe0) !== 0xe0) return null;
  const version = (h1 >> 3) & 3; // 3: MPEG-1, 2: MPEG-2, 0: MPEG-2.5, 1: reserved
  const layerBits = (h1 >> 1) & 3; // 3: layer I, 2: layer II, 1: layer III, 0: reserved
  if (version === 1 || layerBits === 0) return null;
  const layer = 4 - layerBits;
  const bitrate = BITRATES[`${version === 3 ? '1' : '2'}-${String(layer)}`]?.[h2 >> 4] ?? 0;
  const rate = RATES[version]?.[(h2 >> 2) & 3] ?? 0;
  if (bitrate === 0 || rate === 0) return null;
  const padding = (h2 >> 1) & 1;
  const channels = ((b[at + 3] ?? 0) >> 6) === 3 ? 1 : 2;
  if (layer === 1) return { length: (Math.floor((12 * bitrate * 1000) / rate) + padding) * 4, samples: 384, rate, channels };
  const perFrame = layer === 3 && version !== 3 ? 576 : 1152;
  return { length: Math.floor(((perFrame / 8) * bitrate * 1000) / rate) + padding, samples: perFrame, rate, channels };
}

/** An MP3 file's length by walking its frames (an ID3v2 tag skipped, garbage between frames skipped). */
export function readMp3(b: Uint8Array): Omit<Probe, 'format'> | string {
  let at = 0;
  if (ascii(b, 0, 3) === 'ID3' && b.length >= 10) {
    const size = (((b[6] ?? 0) & 0x7f) << 21) | (((b[7] ?? 0) & 0x7f) << 14) | (((b[8] ?? 0) & 0x7f) << 7) | ((b[9] ?? 0) & 0x7f);
    at = 10 + size + (((b[5] ?? 0) & 0x10) !== 0 ? 10 : 0);
  }
  let seconds = 0;
  let frames = 0;
  let rate = 0;
  let channels = 0;
  while (at + 4 <= b.length) {
    // "TAG" ends the frames only as the last 128 bytes (the ID3v1 tag); mid-file it is a tag of a joined file.
    if (b[at] === 0x54 && b[at + 1] === 0x41 && b[at + 2] === 0x47 && at + 128 === b.length) break;
    const frame = mpegFrame(b, at);
    if (!frame) { at++; continue; }
    if (frames === 0) { rate = frame.rate; channels = frame.channels; }
    seconds += frame.samples / frame.rate;
    frames++;
    at += frame.length;
  }
  return frames === 0 ? 'aucune trame MP3' : { seconds, rate, channels };
}

/** An Ogg file's first stream and length: Vorbis or Opus, which the browser decodes. */
export function readOggInput(b: Uint8Array): Omit<Probe, 'format'> | string {
  const scan = scanOgg(b);
  if (!scan.identity) return "pages Ogg illisibles";
  if (scan.identity.codec === 'other') return 'flux Ogg ni Vorbis ni Opus';
  if (scan.identity.channels === 0) return 'en-tête sans canal';
  if (scan.seconds === null) return 'aucune page ne donne la durée';
  return { seconds: scan.seconds, rate: scan.identity.codec === 'opus' ? 48_000 : scan.identity.rate, channels: scan.identity.channels };
}

/** The format from the first bytes, whatever the file's name says. */
export function sniff(b: Uint8Array): InputFormat | null {
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE') return 'wav';
  if (ascii(b, 0, 4) === 'OggS') return 'ogg';
  if (ascii(b, 0, 3) === 'ID3' || mpegFrame(b, 0)) return 'mp3';
  return null;
}

const FORMAT_LABEL: Readonly<Record<InputFormat, string>> = { wav: 'WAV', mp3: 'MP3', ogg: 'Ogg' };

/** The whole pre-decode check of an imported file's bytes: its format, then its length within the bound. */
export function probeImport(name: string, bytes: Uint8Array): ProbeResult {
  const sizeProblem = nameSizeProblem(name, bytes.length);
  if (sizeProblem) return { ok: false, problem: sizeProblem };
  const format = sniff(bytes);
  if (!format) return { ok: false, problem: `« ${name} » : ni Ogg, ni MP3, ni WAV d'après son contenu.` };
  const read = format === 'wav' ? readWav(bytes) : format === 'mp3' ? readMp3(bytes) : readOggInput(bytes);
  if (typeof read === 'string') return { ok: false, problem: `« ${name} » : fichier ${FORMAT_LABEL[format]} illisible, ${read}.` };
  const tooLong = lengthProblem(name, read.seconds);
  if (tooLong) return { ok: false, problem: tooLong };
  return { ok: true, probe: { format, ...read } };
}
