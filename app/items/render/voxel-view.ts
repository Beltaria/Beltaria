// The relief viewer's canvas: one cube per opaque pixel, frames played in turn, optional slow spin, and
// an "in game" framing (the item held at the bottom right of a sky and grass view). Every frame's mesh
// is uploaded once per set or thickness; the frame loop only picks one and multiplies scratch matrices.
//
// Synchronization story: UI thread only. Writers: setSet/setOptions/resetCamera/orbit/zoom (the
// screen), the loop's draw (frame index, spin angle), and dispose() (stops the loop, then frees the GPU
// buffers; called on unmount).
import type { VoxelSet } from '../voxel';
import { voxelInGameScale } from '../../../src/rules/items/pixels';
import { Gl, WORLD_LIGHTS, type GpuMesh } from './gl';
import { identity, lookAt, multiply, newM4, perspective } from './mat4';
import { voxelMesh } from './meshes';
import { browserScheduler, RenderLoop, type FrameScheduler } from './loop';

export interface VoxelOptions {
  readonly autoplay: boolean;
  /** Milliseconds per frame. */
  readonly speed: number;
  readonly thickness: number;
  readonly spin: boolean;
  readonly inGame: boolean;
  /** The frame shown when autoplay is off. */
  readonly frame: number;
}

export class VoxelView {
  private readonly glw: Gl;
  private readonly loop: RenderLoop;
  private readonly resize: ResizeObserver;
  private meshes: GpuMesh[] = [];
  private set: VoxelSet | null = null;
  private options: VoxelOptions = { autoplay: true, speed: 400, thickness: 1, spin: true, inGame: false, frame: 0 };
  private index = 0;
  private last = 0;
  private angle = 0;
  private yaw = 0;
  private pitch = 0;
  private dist = 30;
  private size = 16;
  private disposed = false;
  private readonly proj = newM4();
  private readonly viewM = newM4();
  private readonly vp = newM4();
  private readonly model = newM4();
  private readonly mvp = newM4();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onFrame: (index: number) => void,
    scheduler: FrameScheduler = browserScheduler,
  ) {
    const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: true, alpha: true });
    if (!gl) throw new Error('WebGL indisponible dans ce navigateur : la vue en relief ne peut pas s’afficher.');
    this.glw = new Gl(gl);
    this.loop = new RenderLoop(scheduler, (time) => { this.draw(time); });
    this.resize = new ResizeObserver(() => { this.loop.markDirty(); });
    this.resize.observe(canvas);
    this.loop.start();
  }

  get running(): boolean {
    return this.loop.isRunning;
  }

  private rebuild(): void {
    for (const m of this.meshes) this.glw.freeMesh(m);
    const t = this.options.thickness;
    this.meshes = (this.set?.frames ?? []).map((cells) => this.glw.mesh(voxelMesh(cells, t)));
  }

  setSet(set: VoxelSet | null): void {
    if (this.disposed) return;
    this.set = set;
    this.index = 0;
    this.rebuild();
    this.resetCamera();
  }

  setOptions(o: VoxelOptions): void {
    if (this.disposed) return;
    const thick = o.thickness !== this.options.thickness;
    this.options = o;
    if (thick) this.rebuild();
    if (!o.autoplay) this.index = Math.max(0, Math.min(this.meshes.length - 1, o.frame));
    this.loop.setAnimating((o.autoplay && this.meshes.length > 1) || (o.spin && !o.inGame) || o.inGame);
    this.loop.markDirty();
  }

  /** The legacy framing: camera on +z at 1.2 × the diagonal of the largest frame. */
  resetCamera(): void {
    const f = this.set?.frames ?? [];
    let mx = 1, my = 1;
    for (const cells of f) for (const c of cells) {
      mx = Math.max(mx, Math.abs(c.x) + 0.5);
      my = Math.max(my, Math.abs(c.y) + 0.5);
    }
    this.size = Math.hypot(2 * mx, 2 * my, this.options.thickness);
    this.dist = this.size * 1.2;
    this.yaw = 0;
    this.pitch = 0;
    this.angle = 0;
    this.loop.markDirty();
  }

  orbit(dYaw: number, dPitch: number): void {
    this.yaw += dYaw;
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + dPitch));
    this.loop.markDirty();
  }

  zoom(factor: number): void {
    this.dist = Math.max(this.size * 0.2, Math.min(this.size * 8, this.dist * factor));
    this.loop.markDirty();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loop.stop();
    this.resize.disconnect();
    for (const m of this.meshes) this.glw.freeMesh(m);
  }

  private draw(time: number): void {
    const gl = this.glw.gl;
    const c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const o = this.options;
    const n = this.meshes.length;
    if (o.autoplay && n > 1 && time - this.last > o.speed) {
      this.index = (this.index + 1) % n;
      this.last = time;
      this.onFrame(this.index);
    }
    const mesh = this.meshes[this.index];
    if (!mesh || !this.set) return;
    const m = identity(this.model);
    if (o.inGame) {
      // Held item: fov 70, camera at z 30, in-game scale, bottom right, slight bob.
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, h * 0.4, w, h * 0.6);
      gl.clearColor(0x78 / 255, 0xa7 / 255, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.scissor(0, 0, w, h * 0.4);
      gl.clearColor(0x44 / 255, 0x99 / 255, 0x44 / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.SCISSOR_TEST);
      perspective(this.proj, 70, w / h, 0.1, 1000);
      lookAt(this.viewM, 0, 0, 30, 0, 0, 0);
      const s = voxelInGameScale(this.set.baseSize);
      // T · Rx(-0.2) · Ry(-0.6) · Rz(0.4) · S (the legacy Euler order XYZ), written in place.
      const ax = -0.2, ay = -0.6, az = 0.4;
      const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
      m[0] = cy * cz * s; m[1] = (cx * sz + sx * sy * cz) * s; m[2] = (sx * sz - cx * sy * cz) * s;
      m[4] = -cy * sz * s; m[5] = (cx * cz - sx * sy * sz) * s; m[6] = (sx * cz + cx * sy * sz) * s;
      m[8] = sy * s; m[9] = -sx * cy * s; m[10] = cx * cy * s;
      m[12] = 12; m[13] = -10 + Math.sin(time / 500) * 0.4; m[14] = 15;
    } else {
      perspective(this.proj, 45, w / h, 0.1, 1000);
      const cp = Math.cos(this.pitch);
      lookAt(this.viewM, this.dist * cp * Math.sin(this.yaw), this.dist * Math.sin(this.pitch), this.dist * cp * Math.cos(this.yaw), 0, 0, 0);
      if (o.spin) this.angle += 0.01;
      const ca = Math.cos(this.angle), sa = Math.sin(this.angle);
      m[0] = ca; m[2] = -sa; m[8] = sa; m[10] = ca;
    }
    multiply(this.vp, this.proj, this.viewM);
    multiply(this.mvp, this.vp, m);
    this.glw.lights(WORLD_LIGHTS);
    this.glw.draw(mesh, this.mvp, m, this.drawOptions);
  }

  private readonly drawOptions = { texture: null, lit: true, alpha: 1, cull: false, depthWrite: true } as const;
}
