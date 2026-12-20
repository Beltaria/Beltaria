import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RenderLoop, type FrameScheduler } from './loop';

/** A frame scheduler driven by the test: frame() runs the queued callbacks once. */
function fakeScheduler(): FrameScheduler & { frame: (t: number) => void; pending: () => number } {
  let next = 1;
  const queue = new Map<number, (t: number) => void>();
  return {
    request: (cb) => { const id = next++; queue.set(id, cb); return id; },
    cancel: (id) => { queue.delete(id); },
    frame: (t) => { const cbs = [...queue.values()]; queue.clear(); for (const cb of cbs) cb(t); },
    pending: () => queue.size,
  };
}

describe('RenderLoop', () => {
  it('draws once after a change, then idles until the next change', () => {
    const s = fakeScheduler();
    const draws: boolean[] = [];
    const loop = new RenderLoop(s, (_t, settled) => { draws.push(settled); });
    loop.start();
    s.frame(1);
    s.frame(2);
    expect(draws).toEqual([true]);
    loop.markDirty();
    s.frame(3);
    expect(draws).toEqual([true, true]);
    loop.setAnimating(true);
    s.frame(4);
    expect(draws).toEqual([true, true, false]);
  });

  it('runs no frame after stop, even one already queued', () => {
    const s = fakeScheduler();
    let draws = 0;
    const loop = new RenderLoop(s, () => { draws++; });
    loop.start();
    loop.stop();
    s.frame(1);
    expect(draws).toBe(0);
    expect(s.pending()).toBe(0);
    expect(loop.isRunning).toBe(false);
  });

  it('keeps at most one frame queued and none after stop, under any order of calls', async () => {
    const op = fc.constantFrom('start', 'stop', 'dirty', 'animOn', 'animOff', 'frame');
    await fc.assert(fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
      const s = fakeScheduler();
      let draws = 0;
      const loop = new RenderLoop(s, () => { draws++; });
      for (const o of ops) {
        if (o === 'start') loop.start();
        else if (o === 'stop') loop.stop();
        else if (o === 'dirty') loop.markDirty();
        else if (o === 'animOn') loop.setAnimating(true);
        else if (o === 'animOff') loop.setAnimating(false);
        else s.frame(draws);
        expect(s.pending()).toBe(loop.isRunning ? 1 : 0);
      }
      loop.stop();
      const before = draws;
      s.frame(0);
      expect(draws).toBe(before);
    }));
  });
});
