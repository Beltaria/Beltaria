// The preview's frame loop (Game Loop with a Dirty Flag): one requestAnimationFrame chain that draws only
// when something changed, or every frame while an animation runs. The frame callback is created once,
// so a frame allocates nothing here. stop() cancels the pending frame and no frame runs after it: the
// view calls it on unmount.
//
// Synchronization story: all on the UI thread. Writers: markDirty() and setAnimating() (the view, on a
// new scene, a camera move or a resize) and the loop itself (it clears the flag after drawing). stop()
// is final: `running` turns false before the cancel, and a frame that was already queued checks it first.

export interface FrameScheduler {
  request(cb: (time: number) => void): number;
  cancel(id: number): void;
}

export const browserScheduler: FrameScheduler = {
  request: (cb) => requestAnimationFrame(cb),
  cancel: (id) => { cancelAnimationFrame(id); },
};

export class RenderLoop {
  private dirty = true;
  private animating = false;
  private running = false;
  private handle = 0;
  private readonly tick: (time: number) => void;

  /** `draw(time, settled)`: settled = true for a draw caused by a change (not by the animation alone). */
  constructor(private readonly scheduler: FrameScheduler, draw: (time: number, settled: boolean) => void) {
    this.tick = (time: number) => {
      if (!this.running) return;
      this.handle = this.scheduler.request(this.tick);
      if (!this.dirty && !this.animating) return;
      const settled = this.dirty;
      this.dirty = false;
      draw(time, settled);
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.handle = this.scheduler.request(this.tick);
  }

  stop(): void {
    this.running = false;
    this.scheduler.cancel(this.handle);
  }

  markDirty(): void {
    this.dirty = true;
  }

  setAnimating(on: boolean): void {
    this.animating = on;
  }

  get isRunning(): boolean {
    return this.running;
  }
}
