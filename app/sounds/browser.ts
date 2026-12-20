// The browser side of the Sons screen: decoding with Web Audio, Ogg Vorbis encoding with the bundled
// encoder, and listening. Nothing here reaches a server: the encoder is an npm package bundled by Vite
// (MIT, with libvorbis and libogg under BSD-3-Clause), its WebAssembly inlined in its own chunk, loaded
// on the first conversion only.
import { SAMPLE_RATE } from '../../src/rules/sounds/dsp';

const aborted = (): DOMException => new DOMException('A newer action replaced this one', 'AbortError');
/** Read through a call so the compiler does not narrow `aborted` across an await (a newer action flips it). */
const stale = (signal: AbortSignal): boolean => signal.aborted;

/**
 * Decodes a file to its channels at the pack's rate: an offline context at 44.1 kHz resamples while it
 * decodes. The caller has bounded the bytes and the length before.
 */
export async function decodeSound(bytes: Uint8Array, signal: AbortSignal): Promise<Float32Array[]> {
  if (stale(signal)) throw aborted();
  const ctx = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const buffer = await ctx.decodeAudioData(bytes.slice().buffer);
  if (stale(signal)) throw aborted();
  return Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
}

/** Encoder quality: libvorbis 5, the pack's own conversion setting (about 160 kbit/s for stereo, less in mono). */
const QUALITY = 5;
/** Samples handed to the encoder per call, so a long sound yields to the page between chunks. */
const CHUNK = SAMPLE_RATE * 2;

/** Encodes mono samples to Ogg Vorbis. */
export async function encodeOgg(samples: Float32Array, rate: number, signal: AbortSignal): Promise<Uint8Array> {
  const { default: ogg } = await import('@audio/encode-ogg');
  if (stale(signal)) throw aborted();
  const enc = await ogg({ sampleRate: rate, channels: 1, quality: QUALITY });
  try {
    const parts: Uint8Array[] = [];
    for (let at = 0; at < samples.length; at += CHUNK) {
      parts.push(enc.encode([samples.subarray(at, at + CHUNK)]));
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (stale(signal)) throw aborted();
    }
    parts.push(enc.flush());
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  } finally {
    enc.free();
  }
}

/**
 * Plays samples with a pitch (playback rate, 0.5 to 2 as the game allows) and a volume, both applied to
 * the playback only. One player per screen; `stop` ends it, `onEnd` fires when it ends by itself.
 */
export class Player {
  private ctx: AudioContext | null = null;
  private node: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;

  play(samples: Float32Array, pitch: number, volume: number, onEnd: () => void): void {
    this.stop();
    this.ctx ??= new AudioContext();
    const ctx = this.ctx;
    const buffer = ctx.createBuffer(1, Math.max(1, samples.length), SAMPLE_RATE);
    buffer.copyToChannel(samples.slice(), 0);
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.playbackRate.value = pitch;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    node.connect(gain).connect(ctx.destination);
    node.onended = () => {
      if (this.node === node) { this.node = null; onEnd(); }
    };
    this.node = node;
    this.gain = gain;
    void ctx.resume();
    node.start();
  }

  /** Changes the pitch and volume of the sound playing, if any. */
  tune(pitch: number, volume: number): void {
    if (this.node) this.node.playbackRate.value = pitch;
    if (this.gain) this.gain.gain.value = volume;
  }

  stop(): void {
    const node = this.node;
    this.node = null;
    if (node) { node.onended = null; node.stop(); }
  }

  close(): void {
    this.stop();
    void this.ctx?.close();
    this.ctx = null;
  }
}
