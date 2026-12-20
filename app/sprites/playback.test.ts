import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { advanceLoop } from '../../src/rules/textures/effects';
import { blend, frameLabel, PLAYER_START, playerTick, playerView, type PlayerState } from '../../src/rules/textures/player';
import type { SequenceStep } from '../../src/rules/textures/validate';
import { blendInto, ForgePlayer, FrameLoop, LABEL_CACHE_TICKS, TickClock, VerifyPlayer, type FrameScheduler } from './playback';

/** A scheduler the test drives by hand. */
function fakeFrames(): FrameScheduler & { pending: Map<number, (t: number) => void>; run(t: number): void } {
  let next = 1;
  const pending = new Map<number, (t: number) => void>();
  return {
    pending,
    request: (cb) => { pending.set(next, cb); return next++; },
    cancel: (id) => { pending.delete(id); },
    run(t) { const cbs = [...pending.values()]; pending.clear(); for (const cb of cbs) cb(t); },
  };
}

describe('FrameLoop', () => {
  it('runs between start and stop, and leaves nothing scheduled after stop', () => {
    const s = fakeFrames();
    const seen: number[] = [];
    const loop = new FrameLoop(s, (t) => seen.push(t));
    loop.start();
    loop.start(); // idempotent
    expect(s.pending.size).toBe(1);
    s.run(10);
    s.run(20);
    loop.stop();
    expect(s.pending.size).toBe(0);
    expect(loop.running).toBe(false);
    s.run(30);
    expect(seen).toEqual([10, 20]);
  });

  it('can be stopped from inside its own callback', () => {
    const s = fakeFrames();
    const loop: FrameLoop = new FrameLoop(s, () => { loop.stop(); });
    loop.start();
    s.run(1);
    expect(s.pending.size).toBe(0);
  });
});

describe('TickClock', () => {
  it('steps exactly like advanceLoop', async () => {
    await fc.assert(fc.property(fc.integer({ min: 1, max: 10 }), fc.array(fc.integer({ min: 0, max: 400 }), { maxLength: 60 }), (ticks, gaps) => {
      const clock = new TickClock(ticks);
      let t = 1000;
      clock.due(t);
      let ref = { frame: 0, lastTick: t };
      let frame = 0;
      for (const g of gaps) {
        t += g;
        if (clock.due(t)) frame = (frame + 1) % 7;
        ref = advanceLoop(ref, t, ticks, 7);
        if (frame !== ref.frame) return false;
      }
      return true;
    }));
  });
});

describe('ForgePlayer', () => {
  it('draws the prepared frames and labels by reference, nothing new per frame', () => {
    const frames = [{ n: 0 }, { n: 1 }, { n: 2 }];
    const drawn: [object, string][] = [];
    const p = new ForgePlayer(frames, 1, 0, (f, l) => drawn.push([f, l]), true);
    for (let t = 0; t <= 50 * 7; t += 50) p.onFrame(t);
    expect(drawn.map(([f]) => frames.indexOf(f as { n: number }))).toEqual([0, 1, 2, 0, 1, 2, 0, 1]);
    expect(drawn[1]?.[1]).toBe('2 / 3');
    expect(drawn[4]?.[1]).toBe(drawn[1]?.[1]); // same string instance, not rebuilt
    expect(Object.is(drawn[4]?.[1], drawn[1]?.[1])).toBe(true);
  });

  it('holds while paused and restarts its clock on resume', () => {
    const drawn: number[] = [];
    const p = new ForgePlayer([0, 1, 2, 3], 2, 9, (_f, _l, i) => drawn.push(i), false);
    expect(p.frame).toBe(3); // clamped start
    for (let t = 0; t < 1000; t += 16) p.onFrame(t);
    expect(drawn).toEqual([3]);
    p.playing = true;
    p.onFrame(1000);
    p.onFrame(1099);
    p.onFrame(1100);
    expect(drawn).toEqual([3, 0]);
  });

  it('refuses an empty frame list', () => {
    expect(() => new ForgePlayer([], 1, 0, () => undefined, true)).toThrow(RangeError);
  });
});

describe('blendInto', () => {
  it('equals the rules blend, in the given buffer', async () => {
    await fc.assert(fc.property(fc.uint8Array({ minLength: 8, maxLength: 64 }).filter((a) => a.length % 4 === 0), fc.double({ min: 0, max: 1, noNaN: true }), (raw, d0) => {
      const cur = new Uint8ClampedArray(raw);
      const nxt = new Uint8ClampedArray(raw.map((x) => 255 - x));
      const out = new Uint8ClampedArray(raw.length);
      const r = blendInto(out, cur, nxt, d0);
      return r === out && out.every((v, i) => v === blend(cur, nxt, d0)[i]);
    }));
  });
});

const solidTexture = (side: number, colours: readonly (readonly number[])[]): Uint8ClampedArray => {
  const t = new Uint8ClampedArray(side * side * 4 * colours.length);
  colours.forEach((c, i) => { for (let p = 0; p < side * side; p++) t.set(c, (i * side * side + p) * 4); });
  return t;
};

describe('VerifyPlayer', () => {
  const seq: SequenceStep[] = [{ index: 0, time: 2 }, { index: 1, time: 1 }];
  const tex = solidTexture(1, [[200, 100, 0, 255], [100, 50, 100, 255]]);

  it('follows the rules player tick by tick, labels and pixels included, in one buffer', async () => {
    await fc.assert(fc.property(
      fc.array(fc.record({ index: fc.integer({ min: 0, max: 2 }), time: fc.integer({ min: -1, max: 4 }) }), { minLength: 1, maxLength: 5 }),
      fc.boolean(), fc.integer({ min: 1, max: 30 }),
      (sequence, interp, ticks) => {
        const texture = solidTexture(1, [[10, 20, 30, 255], [250, 0, 90, 128], [0, 255, 0, 0]]);
        const out = new Uint8ClampedArray(4);
        const labels: string[] = [];
        const bufs = new Set<Uint8ClampedArray>();
        const p = new VerifyPlayer(sequence, interp, texture, 1, out, (o, l) => { bufs.add(o); labels.push(l); }, false);
        let st: PlayerState = PLAYER_START;
        for (let i = 0; i < ticks; i++) {
          p.advance();
          st = playerTick(sequence, st);
          const v = playerView(sequence, interp, st);
          if (p.step !== st.step || p.tick !== st.tick) return false;
          if (labels.at(-1) !== frameLabel(v, sequence.length)) return false;
          const frame = (k: number) => texture.subarray(k * 4, k * 4 + 4);
          const want = v.d0 < 1 ? blend(frame(v.index), frame(v.next), v.d0) : frame(v.index);
          if (!out.every((x, k) => x === want[k])) return false;
        }
        return bufs.size === 1 && bufs.has(out);
      },
    ));
  });

  it('gives the old page results: interpolated 2-1 sequence and blend [150,75,50,255]', () => {
    const states: number[][] = [];
    const px: number[][] = [];
    const out = new Uint8ClampedArray(4);
    const p = new VerifyPlayer(seq, true, tex, 1, out, (o) => px.push([...o]), false);
    for (let i = 0; i < 5; i++) {
      const v = playerView(seq, true, { step: p.step, tick: p.tick });
      states.push([v.index, v.next, v.tick, v.d0]);
      p.advance();
    }
    expect(states).toEqual([[0, 1, 0, 1], [0, 1, 1, 0.5], [1, 0, 0, 1], [0, 1, 0, 1], [0, 1, 1, 0.5]]);
    expect(px[1]).toEqual([150, 75, 50, 255]);
  });

  it('caches the labels of a short cycle (same strings every lap) and builds them for a long one', () => {
    const labels: string[] = [];
    const p = new VerifyPlayer(seq, true, tex, 1, new Uint8ClampedArray(4), (_o, l) => labels.push(l), false);
    for (let i = 0; i < 6; i++) p.advance();
    expect(Object.is(labels[0], labels[3])).toBe(true);
    expect(Object.is(labels[1], labels[4])).toBe(true);
    const long = new VerifyPlayer([{ index: 0, time: LABEL_CACHE_TICKS + 1 }], false, tex, 1, new Uint8ClampedArray(4), () => undefined, false);
    long.advance();
    expect(long.tick).toBe(1);
  });

  it('plays on 50 ms ticks only while playing', () => {
    const p = new VerifyPlayer(seq, false, tex, 1, new Uint8ClampedArray(4), () => undefined, true);
    p.onFrame(0);
    p.onFrame(49);
    expect(p.tick).toBe(0);
    p.onFrame(50);
    expect(p.tick).toBe(1);
    p.playing = false;
    p.onFrame(500);
    expect(p.tick).toBe(1);
  });

  it('refuses an empty sequence, a wrong buffer and a frame outside the texture', () => {
    expect(() => new VerifyPlayer([], false, tex, 1, new Uint8ClampedArray(4), () => undefined)).toThrow(RangeError);
    expect(() => new VerifyPlayer(seq, false, tex, 1, new Uint8ClampedArray(8), () => undefined)).toThrow(/tampon/);
    expect(() => new VerifyPlayer([{ index: 5, time: 1 }], false, tex, 1, new Uint8ClampedArray(4), () => undefined)).toThrow(/frame 5/);
  });
});
