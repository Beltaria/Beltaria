// The two animation players of the sprites screen, kept out of the store: they run every display frame
// and write nothing but pixels and one label. Each is owned by the component that shows it, started on
// mount and stopped on unmount (FrameLoop.stop), so no loop outlives its canvas.
//
// Hot path, no allocation per frame: the frames are prepared once per result (ForgePlayer: one image per
// frame; VerifyPlayer: views into the decoded texture, no copy), the labels once per sequence (strings
// reused by reference), the clocks mutate their own fields (no state object per tick) and the blend
// writes into one buffer allocated up front. Checked by identity tests in playback.test.ts (same frame
// objects, same label strings, same output buffer on every call); there is no heap profile.
import { frameLabel, PLAYER_START, playerView } from '../../src/rules/textures/player';
import type { SequenceStep } from '../../src/rules/textures/validate';

/** One tick of Minecraft, in ms. */
const TICK = 50;

export interface FrameScheduler {
  request(cb: (t: number) => void): number;
  cancel(id: number): void;
}

/** requestAnimationFrame as a scheduler (the page's own). */
export const animationFrames: FrameScheduler = {
  request: (cb) => requestAnimationFrame(cb),
  cancel: (id) => { cancelAnimationFrame(id); },
};

/** Calls `onFrame` on every display frame between start() and stop() (Game Loop pattern, display-paced). */
export class FrameLoop {
  private id: number | null = null;
  private readonly tick = (t: number): void => {
    this.id = this.scheduler.request(this.tick);
    this.onFrame(t);
  };

  constructor(private readonly scheduler: FrameScheduler, private readonly onFrame: (t: number) => void) {}

  get running(): boolean {
    return this.id !== null;
  }

  start(): void {
    if (this.id === null) this.id = this.scheduler.request(this.tick);
  }

  stop(): void {
    if (this.id !== null) this.scheduler.cancel(this.id);
    this.id = null;
  }
}

/**
 * Paces on ticks like the forge's old loop: one step once `ticks * 50` ms have passed, the clock moving
 * by exactly one interval (no drift) unless two or more were missed. Same rule as `advanceLoop`, in place.
 */
export class TickClock {
  private last = Number.NaN;

  constructor(public ticksPerStep: number) {}

  /** True when a step is due at `t`. The first call only sets the clock. */
  due(t: number): boolean {
    if (Number.isNaN(this.last)) { this.last = t; return false; }
    const interval = this.ticksPerStep * TICK;
    if (t - this.last < interval) return false;
    this.last = t - this.last >= interval * 2 ? t : this.last + interval;
    return true;
  }

  reset(): void {
    this.last = Number.NaN;
  }
}

/** "3 / 10" for every frame, made once. */
export function frameCounterLabels(count: number): readonly string[] {
  return Array.from({ length: count }, (_, i) => `${String(i + 1)} / ${String(count)}`);
}

/** The forge's live preview: frame after frame, `draw` gets a prepared frame and its prepared label. */
export class ForgePlayer<F> {
  private readonly clock: TickClock;
  private readonly labels: readonly string[];
  frame: number;

  constructor(
    private readonly frames: readonly F[],
    frameTimeTicks: number,
    startFrame: number,
    private readonly draw: (frame: F, label: string, index: number) => void,
    public playing: boolean,
  ) {
    if (frames.length === 0) throw new RangeError('ForgePlayer: aucune frame');
    this.clock = new TickClock(frameTimeTicks);
    this.labels = frameCounterLabels(frames.length);
    this.frame = Math.min(Math.max(0, startFrame), frames.length - 1);
    this.show(this.frame);
  }

  /** Called on every display frame. */
  onFrame(t: number): void {
    if (!this.playing) { this.clock.reset(); return; }
    if (this.clock.due(t)) this.show((this.frame + 1) % this.frames.length);
  }

  show(i: number): void {
    this.frame = i;
    this.draw(this.frames[i] as F, this.labels[i] as string, i);
  }
}

/** Interpolated frame into `out` (same rule as the rules' `blend`: RGB weighted and truncated, alpha of `cur`). */
export function blendInto(out: Uint8ClampedArray, cur: Uint8ClampedArray, nxt: Uint8ClampedArray, d0: number): Uint8ClampedArray {
  const d1 = 1 - d0;
  for (let i = 0; i < out.length; i += 4) {
    out[i] = Math.trunc((cur[i] as number) * d0 + (nxt[i] as number) * d1);
    out[i + 1] = Math.trunc((cur[i + 1] as number) * d0 + (nxt[i + 1] as number) * d1);
    out[i + 2] = Math.trunc((cur[i + 2] as number) * d0 + (nxt[i + 2] as number) * d1);
    out[i + 3] = cur[i + 3] as number;
  }
  return out;
}

/** Labels of a whole cycle are made once when the cycle is at most this many ticks; longer ones build theirs per tick. */
export const LABEL_CACHE_TICKS = 4096;

/**
 * The validator's player: the 1.8.9 tick player (one tick per 50 ms), drawing frame views of the texture
 * into one output buffer. `draw` receives that same buffer every time.
 */
export class VerifyPlayer {
  step = PLAYER_START.step;
  tick = PLAYER_START.tick;
  playing: boolean;
  private readonly clock = new TickClock(1);
  private readonly frames: Uint8ClampedArray[];
  private readonly offsets: number[] = [];
  private readonly labels: string[] | null;

  constructor(
    private readonly sequence: readonly SequenceStep[],
    private readonly interpolate: boolean,
    /** The texture's RGBA; frame i is rows [i * side, (i + 1) * side). */
    texture: Uint8ClampedArray,
    side: number,
    readonly out: Uint8ClampedArray,
    private readonly draw: (out: Uint8ClampedArray, label: string) => void,
    playing = true,
  ) {
    if (sequence.length === 0) throw new RangeError('VerifyPlayer: séquence vide');
    const size = side * side * 4;
    if (out.length !== size) throw new RangeError('VerifyPlayer: tampon de sortie de mauvaise taille');
    const count = Math.floor(texture.length / size);
    this.frames = Array.from({ length: count }, (_, i) => texture.subarray(i * size, (i + 1) * size));
    let total = 0;
    for (const s of sequence) { this.offsets.push(total); total += Math.max(1, s.time); }
    this.labels = total <= LABEL_CACHE_TICKS ? this.buildLabels() : null;
    this.playing = playing;
    this.render();
  }

  private buildLabels(): string[] {
    const out: string[] = [];
    this.sequence.forEach((s, step) => {
      for (let tick = 0; tick < Math.max(1, s.time); tick++) out.push(frameLabel(playerView(this.sequence, this.interpolate, { step, tick }), this.sequence.length));
    });
    return out;
  }

  /** One tick, in place (playerTick's rule). */
  advance(): void {
    const time = (this.sequence[this.step] as SequenceStep).time;
    this.tick++;
    if (this.tick >= time) { this.step = (this.step + 1) % this.sequence.length; this.tick = 0; }
    this.render();
  }

  onFrame(t: number): void {
    if (!this.playing) { this.clock.reset(); return; }
    if (this.clock.due(t)) this.advance();
  }

  private render(): void {
    const cur = this.sequence[this.step] as SequenceStep;
    const nxt = this.sequence[(this.step + 1) % this.sequence.length] as SequenceStep;
    const d0 = this.interpolate && this.tick > 0 && nxt.index !== cur.index ? 1 - this.tick / cur.time : 1;
    const a = this.frames[cur.index];
    const b = this.frames[nxt.index];
    if (!a || !b) throw new RangeError(`VerifyPlayer: frame ${String(a ? nxt.index : cur.index)} absente de la texture`);
    if (d0 < 1) blendInto(this.out, a, b, d0);
    else this.out.set(a);
    const label = this.labels
      ? (this.labels[(this.offsets[this.step] as number) + this.tick] as string)
      : frameLabel(playerView(this.sequence, this.interpolate, { step: this.step, tick: this.tick }), this.sequence.length);
    this.draw(this.out, label);
  }
}
