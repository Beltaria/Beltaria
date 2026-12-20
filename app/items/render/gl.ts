// The WebGL 1 layer of the preview: one shader program (texture × vertex colour, alpha test 0.1 like the
// client, Lambert lighting from an ambient term and two directional lights), and GPU meshes and
// textures made from the pure vertex data of meshes.ts. Written for this screen, no third-party 3D
// library: nothing to license, nothing added to the download beyond these few hundred lines.
import type { RgbaImage } from '../../../src/rules/items/pixels';
import { VERTEX, type MeshData } from './meshes';

const VS = `
attribute vec3 aPos; attribute vec2 aUv; attribute vec4 aCol; attribute vec3 aNor;
uniform mat4 uMvp; uniform mat4 uModel;
varying vec2 vUv; varying vec4 vCol; varying vec3 vNor;
void main() {
  vUv = aUv; vCol = aCol; vNor = mat3(uModel) * aNor;
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;

const FS = `
precision mediump float;
varying vec2 vUv; varying vec4 vCol; varying vec3 vNor;
uniform sampler2D uTex; uniform float uUseTex; uniform float uLit; uniform float uAlpha;
uniform vec3 uL1; uniform vec3 uL2; uniform vec3 uLight;
void main() {
  vec4 c = vCol;
  if (uUseTex > 0.5) c *= texture2D(uTex, vUv);
  if (c.a <= 0.1) discard;
  if (uLit > 0.5) {
    vec3 n = normalize(vNor);
    if (!gl_FrontFacing) n = -n;
    float l = uLight.x + uLight.y * max(dot(n, uL1), 0.0) + uLight.z * max(dot(n, uL2), 0.0);
    c.rgb *= l;
  }
  gl_FragColor = vec4(c.rgb, c.a * uAlpha);
}`;

export interface GpuMesh {
  readonly buffer: WebGLBuffer;
  readonly count: number;
  readonly lines: boolean;
}

export interface Lights {
  readonly ambient: number;
  readonly l1: readonly [number, number, number];
  readonly i1: number;
  readonly l2: readonly [number, number, number];
  readonly i2: number;
}

const norm = (v: readonly [number, number, number]): [number, number, number] => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** The world lights of the preview and the inventory's own (the client lights the GUI differently). */
export const WORLD_LIGHTS: Lights = { ambient: 0.4, l1: norm([0.2, 1, -0.7]), i1: 0.6, l2: norm([-0.2, 1, 0.7]), i2: 0.6 };
export const GUI_LIGHTS: Lights = { ambient: 0.45, l1: norm([-0.5, 0.8, 1]), i1: 0.65, l2: [0, 1, 0], i2: 0 };

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error('WebGL : création du shader impossible.');
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`WebGL : shader refusé (${gl.getShaderInfoLog(s) ?? ''}).`);
  return s;
}

export interface DrawOptions {
  readonly texture: WebGLTexture | null;
  readonly lit: boolean;
  readonly alpha: number;
  readonly cull: boolean;
  readonly depthWrite: boolean;
}

/** The program and its locations, looked up once. */
export class Gl {
  readonly gl: WebGLRenderingContext;
  private readonly program: WebGLProgram;
  private readonly loc: {
    readonly pos: number; readonly uv: number; readonly col: number; readonly nor: number;
    readonly mvp: WebGLUniformLocation | null; readonly model: WebGLUniformLocation | null;
    readonly useTex: WebGLUniformLocation | null; readonly lit: WebGLUniformLocation | null; readonly alpha: WebGLUniformLocation | null;
    readonly l1: WebGLUniformLocation | null; readonly l2: WebGLUniformLocation | null; readonly light: WebGLUniformLocation | null;
  };

  constructor(gl: WebGLRenderingContext) {
    this.gl = gl;
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`WebGL : programme refusé (${gl.getProgramInfoLog(p) ?? ''}).`);
    this.program = p;
    this.loc = {
      pos: gl.getAttribLocation(p, 'aPos'), uv: gl.getAttribLocation(p, 'aUv'), col: gl.getAttribLocation(p, 'aCol'), nor: gl.getAttribLocation(p, 'aNor'),
      mvp: gl.getUniformLocation(p, 'uMvp'), model: gl.getUniformLocation(p, 'uModel'),
      useTex: gl.getUniformLocation(p, 'uUseTex'), lit: gl.getUniformLocation(p, 'uLit'), alpha: gl.getUniformLocation(p, 'uAlpha'),
      l1: gl.getUniformLocation(p, 'uL1'), l2: gl.getUniformLocation(p, 'uL2'), light: gl.getUniformLocation(p, 'uLight'),
    };
    gl.useProgram(p);
    gl.uniform1i(gl.getUniformLocation(p, 'uTex'), 0);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  mesh(data: MeshData): GpuMesh {
    const gl = this.gl;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.verts, gl.STATIC_DRAW);
    return { buffer, count: data.verts.length / VERTEX, lines: data.lines };
  }

  texture(img: RgbaImage): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, img.width, img.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  freeMesh(m: GpuMesh): void {
    this.gl.deleteBuffer(m.buffer);
  }

  freeTexture(t: WebGLTexture): void {
    this.gl.deleteTexture(t);
  }

  lights(l: Lights): void {
    const gl = this.gl;
    gl.uniform3f(this.loc.l1, l.l1[0], l.l1[1], l.l1[2]);
    gl.uniform3f(this.loc.l2, l.l2[0], l.l2[1], l.l2[2]);
    gl.uniform3f(this.loc.light, l.ambient, l.i1, l.i2);
  }

  /** Draws a mesh with its matrices (model-view-projection, model for the normals). No allocation. */
  draw(m: GpuMesh, mvp: Float32Array, model: Float32Array, o: DrawOptions): void {
    const gl = this.gl;
    const L = this.loc;
    gl.bindBuffer(gl.ARRAY_BUFFER, m.buffer);
    const stride = VERTEX * 4;
    gl.enableVertexAttribArray(L.pos);
    gl.vertexAttribPointer(L.pos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(L.uv);
    gl.vertexAttribPointer(L.uv, 2, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(L.col);
    gl.vertexAttribPointer(L.col, 4, gl.FLOAT, false, stride, 20);
    gl.enableVertexAttribArray(L.nor);
    gl.vertexAttribPointer(L.nor, 3, gl.FLOAT, false, stride, 36);
    gl.uniformMatrix4fv(L.mvp, false, mvp);
    gl.uniformMatrix4fv(L.model, false, model);
    gl.uniform1f(L.useTex, o.texture ? 1 : 0);
    if (o.texture) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, o.texture);
    }
    gl.uniform1f(L.lit, o.lit && !m.lines ? 1 : 0);
    gl.uniform1f(L.alpha, o.alpha);
    if (o.cull && !m.lines) {
      gl.enable(gl.CULL_FACE);
      // A mirrored matrix turns the winding over; keep the outside faces (the client draws front faces).
      gl.frontFace(det3(model) < 0 ? gl.CW : gl.CCW);
    } else gl.disable(gl.CULL_FACE);
    gl.depthMask(o.depthWrite);
    gl.drawArrays(m.lines ? gl.LINES : gl.TRIANGLES, 0, m.count);
    gl.depthMask(true);
  }
}

/** Determinant of a matrix's 3 × 3 part (negative = mirrored). */
export function det3(m: ArrayLike<number>): number {
  const a = m[0] ?? 0, b = m[4] ?? 0, c = m[8] ?? 0;
  const d = m[1] ?? 0, e = m[5] ?? 0, f = m[9] ?? 0;
  const g = m[2] ?? 0, h = m[6] ?? 0, i = m[10] ?? 0;
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}
