// The 3D preview of an entry: a WebGL canvas drawing a Scene (scene.ts) in its context's camera, the
// real 16 × 16 inventory render copied into a small 2D canvas, and the handle's screen place handed to
// the screen (which draws the 44 px handle buttons over the canvas).
//
// Per frame (render loop, loop.ts) nothing is allocated: every matrix is a Float32Array made in the
// constructor, the GPU meshes are made in setScene (once per change), and the frame callback reuses
// them. What the tests read (data-* attributes: view-projection, part matrices, drawn meshes) is
// written only after a draw caused by a change, never on an animation frame.
//
// Synchronization story: UI thread only. Writers of the view's fields: setScene/setTextures (the
// screen's effect on a state change), orbit/zoom/resetCamera (pointer and keyboard on the canvas),
// the ResizeObserver, and the loop's draw. dispose() stops the loop first, then frees the GPU objects;
// the screen calls it on unmount and never uses the view again.
import type { Mat4, Vec3 } from '../../../src/rules/items/common';
import type { RgbaImage } from '../../../src/rules/items/pixels';
import { GUI_LIGHTS, Gl, WORLD_LIGHTS, type GpuMesh } from './gl';
import { copy, groundAt, identity, lookAt, multiply, newM4, ortho, perspective, project, type M4 } from './mat4';
import { gizmoMesh, rectMesh, rgb, squareLinesMesh, type MeshData } from './meshes';
import { browserScheduler, RenderLoop, type FrameScheduler } from './loop';
import type { Scene, TextureKey } from './scene';
import { defaultSkin, missingTexture } from './skin';

export interface HandleSpot {
  readonly x: number;
  readonly y: number;
}

/** The handle on screen (CSS px in the canvas): anchor and the tip of each axis. */
export interface HandlePlace {
  readonly anchor: HandleSpot;
  readonly tips: readonly [HandleSpot, HandleSpot, HandleSpot];
  /** Scene length of each drawn axis (anchor to tip), to turn a drag in px into scene units. */
  readonly lengths: readonly [number, number, number];
}

export interface ViewTextures {
  readonly skin: RgbaImage | null;
  readonly armor1: RgbaImage | null;
  readonly armor2: RgbaImage | null;
}

interface Drawn {
  readonly mesh: GpuMesh;
  readonly texture: WebGLTexture | null;
  readonly textureKey: TextureKey | null;
  readonly alpha: number;
  readonly depthWrite: boolean;
  readonly lit: boolean;
  readonly textured: boolean;
}

const SLOT_RECTS: readonly (readonly [number, number, number, number, number, number])[] = [
  [-1, -1, 18, 18, 0x373737, -400],
  [0, 0, 17, 17, 0xffffff, -399],
  [0, 0, 16, 16, 0x8b8b8b, -398],
];

const r4 = (v: number): number => Math.round(v * 1e4) / 1e4;

export class ItemView {
  private readonly glw: Gl;
  private readonly loop: RenderLoop;
  private readonly resize: ResizeObserver;
  private scene: Scene | null = null;
  private animate = false;
  private item: Drawn[] = [];
  private world: Drawn[] = [];
  private itemTextures: WebGLTexture[] = [];
  private skinTex: WebGLTexture;
  private armorTex: WebGLTexture[] = [];
  private armor1: WebGLTexture | null = null;
  private armor2: WebGLTexture | null = null;
  private readonly missing: WebGLTexture;
  private readonly defaultSkinTex: WebGLTexture;
  private readonly slotRects: GpuMesh[];
  private readonly square: GpuMesh;
  private readonly gizmo: GpuMesh;
  private slotDirty = true;
  private disposed = false;
  // camera (orbit around a target)
  private target: Vec3 = [0, 0, 0];
  private yaw = 0;
  private pitch = 0;
  private dist = 3;
  private cameraKey = '';
  // scratch, made once
  private readonly proj = newM4();
  private readonly viewM = newM4();
  private readonly vp = newM4();
  private readonly slotVp = newM4();
  private curVp: M4 = this.vp;
  private readonly mvp = newM4();
  /** Reused draw options (no object per draw call). */
  private readonly opts: { texture: WebGLTexture | null; lit: boolean; alpha: number; cull: boolean; depthWrite: boolean } = { texture: null, lit: true, alpha: 1, cull: false, depthWrite: true };
  private readonly model = newM4();
  private readonly itemBase = newM4();
  private readonly guiBase = newM4();
  private readonly ident = newM4();
  private readonly pt = new Float32Array(4);
  private readonly slotPixels = new Uint8Array(16 * 16 * 4);
  private readonly slotFbo: WebGLFramebuffer;
  private readonly slotColor: WebGLTexture;
  private hasItem = false;
  private hasGui = false;
  private readonly viewport = { x: 0, y: 0, w: 1, h: 1 };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly slotCanvas: HTMLCanvasElement,
    private readonly onSettled: (place: HandlePlace | null) => void,
    scheduler: FrameScheduler = browserScheduler,
  ) {
    const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: true, alpha: true, premultipliedAlpha: false });
    if (!gl) throw new Error('WebGL indisponible dans ce navigateur : la vue 3D ne peut pas s’afficher.');
    this.glw = new Gl(gl);
    this.missing = this.glw.texture(missingTexture());
    this.defaultSkinTex = this.glw.texture(defaultSkin());
    this.skinTex = this.defaultSkinTex;
    this.slotRects = SLOT_RECTS.map(([x, y, w, h, c, z]) => this.glw.mesh(rectMesh(x, -(y + h), w, h, z, rgb(c))));
    this.square = this.glw.mesh(squareLinesMesh(rgb(0xffffff)));
    this.gizmo = this.glw.mesh(gizmoMesh());
    // The 16 × 16 inventory render target.
    const fbo = gl.createFramebuffer();
    const color = gl.createTexture();
    const depth = gl.createRenderbuffer();
    gl.bindTexture(gl.TEXTURE_2D, color);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 16, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, 16, 16);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.slotFbo = fbo;
    this.slotColor = color;
    this.loop = new RenderLoop(scheduler, (time, settled) => { this.draw(time, settled); });
    this.resize = new ResizeObserver(() => { this.loop.markDirty(); });
    this.resize.observe(canvas);
    this.loop.start();
  }

  get running(): boolean {
    return this.loop.isRunning;
  }

  private upload(m: MeshData): GpuMesh {
    return this.glw.mesh(m);
  }

  setScene(scene: Scene, animate: boolean): void {
    if (this.disposed) return;
    const g = this.glw;
    for (const d of [...this.item, ...this.world]) g.freeMesh(d.mesh);
    for (const t of this.itemTextures) g.freeTexture(t);
    this.itemTextures = [];
    const texOf = new Map<RgbaImage, WebGLTexture>();
    this.item = scene.item.map((p) => {
      let texture: WebGLTexture | null = null;
      if (p.textured) {
        if (p.texture) {
          texture = texOf.get(p.texture) ?? null;
          if (!texture) {
            texture = g.texture(p.texture);
            texOf.set(p.texture, texture);
            this.itemTextures.push(texture);
          }
        } else texture = this.missing;
      }
      return { mesh: this.upload(p.mesh), texture, textureKey: null, alpha: 1, depthWrite: true, lit: true, textured: p.textured };
    });
    this.world = scene.world.map((w) => ({ mesh: this.upload(w.mesh), texture: null, textureKey: w.texture, alpha: w.alpha, depthWrite: w.depthWrite, lit: w.lit, textured: w.texture !== null }));
    this.hasItem = scene.itemMatrix !== null;
    if (scene.itemMatrix) copy(this.itemBase, scene.itemMatrix);
    this.hasGui = scene.guiMatrix !== null;
    if (scene.guiMatrix) copy(this.guiBase, scene.guiMatrix);
    const key = scene.camera.kind === 'orbit' ? `${scene.ctx}:${scene.support}` : scene.ctx;
    if (key !== this.cameraKey) {
      this.cameraKey = key;
      this.scene = scene;
      this.resetCamera();
    }
    this.scene = scene;
    this.animate = animate;
    this.loop.setAnimating(animate && scene.ctx === 'ground' && scene.gizmo === null && this.hasItem);
    this.slotDirty = true;
    this.canvas.dataset.ctx = scene.ctx;
    this.canvas.dataset.player = scene.playerVisible ? '1' : '0';
    this.canvas.dataset.meshes = scene.world.map((w) => w.label).join(' ');
    this.canvas.dataset.parts = JSON.stringify(Object.fromEntries(Object.entries(scene.parts).map(([k, m]) => [k, Array.from(m, r4)])));
    this.canvas.dataset.anchor = scene.gizmo ? JSON.stringify(scene.gizmo.anchor.map(r4)) : '';
    this.loop.markDirty();
  }

  setTextures(t: ViewTextures): void {
    if (this.disposed) return;
    const g = this.glw;
    if (this.skinTex !== this.defaultSkinTex) g.freeTexture(this.skinTex);
    for (const a of this.armorTex) g.freeTexture(a);
    this.armorTex = [];
    this.skinTex = t.skin ? g.texture(t.skin) : this.defaultSkinTex;
    this.armor1 = t.armor1 ? g.texture(t.armor1) : null;
    this.armor2 = t.armor2 ? (t.armor2 === t.armor1 ? this.armor1 : g.texture(t.armor2)) : null;
    for (const a of [this.armor1, this.armor2]) if (a && !this.armorTex.includes(a)) this.armorTex.push(a);
    this.canvas.dataset.armor = t.armor1 ? `${String(t.armor1.width)}x${String(t.armor1.height)}` : '';
    this.loop.markDirty();
  }

  resetCamera(): void {
    const s = this.scene;
    if (s?.camera.kind === 'orbit') {
      const [ox, oy, oz] = s.camera.offset;
      this.target = [...s.camera.target];
      this.dist = Math.hypot(ox, oy, oz);
      this.yaw = Math.atan2(ox, oz);
      this.pitch = Math.asin(oy / this.dist);
    }
    this.loop.markDirty();
  }

  /** True when the camera can orbit in this context (not in first person nor the inventory). */
  get orbits(): boolean {
    return this.scene?.camera.kind === 'orbit';
  }

  orbit(dYaw: number, dPitch: number): void {
    if (!this.orbits) return;
    this.yaw += dYaw;
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + dPitch));
    this.loop.markDirty();
  }

  zoom(factor: number): void {
    if (!this.orbits) return;
    this.dist = Math.max(0.3, Math.min(12, this.dist * factor));
    this.loop.markDirty();
  }

  /** A scene point on screen (CSS px in the canvas), or null behind the camera. */
  screenOf(p: Vec3): HandleSpot | null {
    project(this.pt, this.vp, p[0], p[1], p[2]);
    if ((this.pt[3] ?? 0) <= 0) return null;
    const v = this.viewport;
    const dpr = this.canvas.width / (this.canvas.clientWidth || 1);
    return { x: (v.x + ((this.pt[0] ?? 0) + 1) / 2 * v.w) / dpr, y: (this.canvas.height - (v.y + ((this.pt[1] ?? 0) + 1) / 2 * v.h)) / dpr };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loop.stop();
    this.resize.disconnect();
    const g = this.glw;
    for (const d of [...this.item, ...this.world]) g.freeMesh(d.mesh);
    for (const m of [...this.slotRects, this.square, this.gizmo]) g.freeMesh(m);
    for (const t of [...this.itemTextures, ...this.armorTex, this.missing, this.defaultSkinTex, this.slotColor]) g.freeTexture(t);
    if (this.skinTex !== this.defaultSkinTex) g.freeTexture(this.skinTex);
    g.gl.deleteFramebuffer(this.slotFbo);
  }

  // ---- drawing (render loop: no allocation below) ---------------------------------------------

  private fitCanvas(): void {
    const c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
  }

  private textureOf(d: Drawn): WebGLTexture | null {
    if (d.textureKey === 'skin') return this.skinTex;
    if (d.textureKey === 'armor1') return this.armor1;
    if (d.textureKey === 'armor2') return this.armor2;
    return d.texture;
  }

  private drawWith(m: GpuMesh, model: M4, texture: WebGLTexture | null, lit: boolean, alpha: number, cull: boolean, depthWrite: boolean): void {
    multiply(this.mvp, this.curVp, model);
    const o = this.opts;
    o.texture = texture; o.lit = lit; o.alpha = alpha; o.cull = cull; o.depthWrite = depthWrite;
    this.glw.draw(m, this.mvp, model, o);
  }

  private draw(time: number, settled: boolean): void {
    const s = this.scene;
    const gl = this.glw.gl;
    this.fitCanvas();
    const W = this.canvas.width, H = this.canvas.height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!s) return;
    const v = this.viewport;
    v.x = 0; v.y = 0; v.w = W; v.h = H;
    if (s.camera.kind === 'gui') {
      const aspect = W / H, span = 34;
      const hw = aspect >= 1 ? (span * aspect) / 2 : span / 2;
      const hh = aspect >= 1 ? span / 2 : span / aspect / 2;
      ortho(this.proj, 8 - hw, 8 + hw, -8 - hh, -8 + hh, -1000, 1000);
      identity(this.viewM);
      multiply(this.vp, this.proj, this.viewM);
      this.drawGui(true);
    } else {
      if (s.camera.kind === 'first') {
        const vw = Math.min(W, (H * 16) / 9), vh = (vw * 9) / 16;
        v.x = (W - vw) / 2; v.y = (H - vh) / 2; v.w = vw; v.h = vh;
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(v.x, v.y + vh * 0.4, vw, vh * 0.6);
        gl.clearColor(0x78 / 255, 0xa7 / 255, 1, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.scissor(v.x, v.y, vw, vh * 0.4);
        gl.clearColor(0x44 / 255, 0x99 / 255, 0x44 / 255, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.scissor(v.x, v.y, vw, vh);
        gl.viewport(v.x, v.y, vw, vh);
        perspective(this.proj, 70, 16 / 9, 0.01, 100);
        lookAt(this.viewM, 0, 0, 0, 0, 0, -1);
      } else {
        perspective(this.proj, 50, W / H, 0.01, 100);
        const cp = Math.cos(this.pitch);
        const [tx, ty, tz] = this.target;
        lookAt(this.viewM, tx + this.dist * cp * Math.sin(this.yaw), ty + this.dist * Math.sin(this.pitch), tz + this.dist * cp * Math.cos(this.yaw), tx, ty, tz);
      }
      multiply(this.vp, this.proj, this.viewM);
      this.glw.lights(WORLD_LIGHTS);
      this.drawWorld(true);
      if (this.hasItem && this.showItemNow()) {
        const m = s.ctx === 'ground' && this.animate && s.gizmo === null ? groundAt(this.model, this.itemBase, time / 50) : copy(this.model, this.itemBase);
        this.drawItem(m, true);
      }
      this.drawWorld(false);
      this.drawGizmo();
      gl.disable(gl.SCISSOR_TEST);
    }
    if (settled) this.settle();
  }

  /** Opaque parts first (depth written), then the translucent ones. Indexed loops: no iterator per frame. */
  private drawWorld(opaque: boolean): void {
    for (let i = 0; i < this.world.length; i++) {
      const d = this.world[i];
      if (d && d.depthWrite === opaque) this.drawWith(d.mesh, this.ident, this.textureOf(d), d.lit, d.alpha, false, opaque);
    }
  }

  private drawItem(m: M4, lit: boolean): void {
    for (let i = 0; i < this.item.length; i++) {
      const d = this.item[i];
      if (d) this.drawWith(d.mesh, m, d.texture, lit, 1, d.textured, true);
    }
  }

  private showItemNow(): boolean {
    return this.scene?.showItem ?? false;
  }

  private drawGui(withOverlays: boolean): void {
    const s = this.scene;
    if (!s) return;
    for (let i = 0; i < this.slotRects.length; i++) {
      const r = this.slotRects[i];
      if (r) this.drawWith(r, this.ident, null, false, 1, false, true);
    }
    this.glw.lights(GUI_LIGHTS);
    if (this.hasGui && (!withOverlays || this.showItemNow())) this.drawItem(this.guiBase, !s.flat);
    if (!withOverlays || !s.measure) return;
    const ms = s.measure;
    const m = identity(this.model);
    m[0] = ms.w; m[5] = ms.h; m[12] = ms.cx; m[13] = -ms.cy; m[14] = 301;
    this.drawColored(this.square, m, 0x29 / 255, 0xb6 / 255, 0xf6 / 255);
    if (ms.fit !== null) {
      identity(m);
      m[0] = ms.fit; m[5] = ms.fit; m[12] = 8; m[13] = -8; m[14] = 300;
      this.drawColored(this.square, m, 1, 0x8c / 255, 0x1a / 255);
    }
    this.drawGizmo();
  }

  /** The white square mesh tinted by drawing it with its colour scaled through the model's w (kept white otherwise). */
  private drawColored(mesh: GpuMesh, model: M4, r: number, g: number, b: number): void {
    const gl = this.glw.gl;
    gl.blendColor(r, g, b, 1);
    gl.blendFunc(gl.CONSTANT_COLOR, gl.ZERO);
    this.drawWith(mesh, model, null, false, 1, false, true);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  private gizmoLength(): number {
    const s = this.scene;
    if (!s?.gizmo) return 0;
    if (s.camera.kind === 'gui') return 4;
    const [ax, ay, az] = s.gizmo.anchor;
    if (s.camera.kind === 'first') return Math.max(0.05, 0.25 * Math.hypot(ax, ay, az));
    const cp = Math.cos(this.pitch);
    const [tx, ty, tz] = this.target;
    const ex = tx + this.dist * cp * Math.sin(this.yaw), ey = ty + this.dist * Math.sin(this.pitch), ez = tz + this.dist * cp * Math.cos(this.yaw);
    return 0.18 * Math.hypot(ex - ax, ey - ay, ez - az);
  }

  private gizmoModel(out: M4): M4 {
    const g = this.scene?.gizmo;
    identity(out);
    if (!g) return out;
    const len = this.gizmoLength();
    for (let k = 0; k < 3; k++) {
      const a = g.axes[k] ?? [0, 0, 0];
      const n = Math.hypot(a[0], a[1], a[2]) || 1;
      out[k * 4] = (a[0] / n) * len;
      out[k * 4 + 1] = (a[1] / n) * len;
      out[k * 4 + 2] = (a[2] / n) * len;
    }
    out[12] = g.anchor[0]; out[13] = g.anchor[1]; out[14] = g.anchor[2];
    return out;
  }

  private drawGizmo(): void {
    if (!this.scene?.gizmo) return;
    const gl = this.glw.gl;
    gl.disable(gl.DEPTH_TEST);
    this.drawWith(this.gizmo, this.gizmoModel(this.model), null, false, 1, false, false);
    gl.enable(gl.DEPTH_TEST);
  }

  /** After a draw caused by a change: the handle's screen place, the probes' matrices, the 16 px slot. */
  private settle(): void {
    const s = this.scene;
    if (!s) return;
    this.canvas.dataset.vp = JSON.stringify(Array.from(this.vp, r4));
    this.canvas.dataset.viewport = JSON.stringify([this.viewport.x, this.viewport.y, this.viewport.w, this.viewport.h].map(r4));
    let place: HandlePlace | null = null;
    if (s.gizmo) {
      const m = this.gizmoModel(this.model);
      const anchor = this.screenOf(s.gizmo.anchor);
      const tip = (k: number): HandleSpot | null => this.screenOf([(m[12] ?? 0) + (m[k * 4] ?? 0), (m[13] ?? 0) + (m[k * 4 + 1] ?? 0), (m[14] ?? 0) + (m[k * 4 + 2] ?? 0)]);
      const t0 = tip(0), t1 = tip(1), t2 = tip(2);
      const len = (k: number): number => Math.hypot(m[k * 4] ?? 0, m[k * 4 + 1] ?? 0, m[k * 4 + 2] ?? 0);
      if (anchor && t0 && t1 && t2) place = { anchor, tips: [t0, t1, t2], lengths: [len(0), len(1), len(2)] };
    }
    if (this.slotDirty) this.renderSlot();
    this.canvas.dataset.drawn = String(Number(this.canvas.dataset.drawn ?? '0') + 1);
    this.onSettled(place);
  }

  /** The real inventory render at 16 × 16 (GUI scale 1), without handle or boxes, copied into the slot canvas. */
  private renderSlot(): void {
    this.slotDirty = false;
    const gl = this.glw.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.slotFbo);
    gl.viewport(0, 0, 16, 16);
    gl.clearColor(0x8b / 255, 0x8b / 255, 0x8b / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    ortho(this.slotVp, 0, 16, -16, 0, -1000, 1000);
    this.curVp = this.slotVp;
    const s = this.scene;
    if (s && this.hasGui) {
      this.glw.lights(GUI_LIGHTS);
      this.drawItem(this.guiBase, !s.flat);
    }
    this.curVp = this.vp;
    gl.readPixels(0, 0, 16, 16, gl.RGBA, gl.UNSIGNED_BYTE, this.slotPixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const g = this.slotCanvas.getContext('2d');
    if (!g) return;
    const img = g.createImageData(16, 16);
    for (let y = 0; y < 16; y++) img.data.set(this.slotPixels.subarray((15 - y) * 64, (16 - y) * 64), y * 64); // GL reads bottom row first
    g.putImageData(img, 0, 0);
  }
}

export type { Mat4 };
