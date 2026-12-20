// Vertex data of everything the preview draws, built once per change (never per frame). Pure: the
// output is an interleaved Float32Array, VERTEX floats per vertex: position (3), uv (2), colour
// rgba (4), normal (3). Triangles, or line segments for the wire parts.
import type { Vec3 } from '../../../src/rules/items/common';
import type { BakedQuad } from '../../../src/rules/items/geometry';
import type { BoxQuad } from '../../../src/rules/items/mannequin';
import type { RgbaImage, VoxelCell } from '../../../src/rules/items/pixels';

export const VERTEX = 12;

export interface MeshData {
  readonly verts: Float32Array;
  readonly lines: boolean;
}

export type Rgb = readonly [number, number, number];

export const rgb = (hex: number): Rgb => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

const WHITE: Rgb = [1, 1, 1];

class Builder {
  private data: number[] = [];

  vertex(p: Vec3, uv: readonly [number, number], c: Rgb, n: Vec3, alpha = 1): void {
    this.data.push(p[0], p[1], p[2], uv[0], uv[1], c[0], c[1], c[2], alpha, n[0], n[1], n[2]);
  }

  /** A quad a b c d as two triangles. */
  quad(ps: readonly Vec3[], uvs: readonly (readonly [number, number])[], c: Rgb, n: Vec3): void {
    for (const i of [0, 1, 2, 0, 2, 3]) this.vertex(ps[i] as Vec3, uvs[i] ?? [0, 0], c, n);
  }

  line(a: Vec3, b: Vec3, c: Rgb): void {
    this.vertex(a, [0, 0], c, [0, 1, 0]);
    this.vertex(b, [0, 0], c, [0, 1, 0]);
  }

  done(lines = false): MeshData {
    return { verts: new Float32Array(this.data), lines };
  }
}

/** The normal of a quad from its first three corners. */
export function quadNormal(p: readonly Vec3[]): Vec3 {
  const a = p[0] as Vec3, b = p[1] as Vec3, c = p[2] as Vec3;
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
  const n: Vec3 = [(u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0), (u[2] ?? 0) * (v[0] ?? 0) - (u[0] ?? 0) * (v[2] ?? 0), (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0)];
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / len, n[1] / len, n[2] / len];
}

/** Baked model quads (block units, v down), textured. */
export function modelMesh(quads: readonly BakedQuad[]): MeshData {
  const b = new Builder();
  for (const q of quads) b.quad(q.pos, q.uv, WHITE, quadNormal(q.pos));
  return b.done();
}

/** Mannequin box faces (pixels in the part's frame), textured. */
export function boxQuadsMesh(quads: readonly BoxQuad[]): MeshData {
  const b = new Builder();
  for (const q of quads) b.quad(q.pos, q.uv, WHITE, quadNormal(q.pos));
  return b.done();
}

/** A flat item as the client extrudes it: a slab of opaque pixels (alpha ≥ 26) from z 7.5 to 8.5 px, sides at the edges. */
export function flatItemMesh(img: RgbaImage): MeshData {
  const { width: w, height: h, data } = img;
  const b = new Builder();
  const opaque = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && (data[(y * w + x) * 4 + 3] ?? 0) >= 26;
  const z0 = 7.5 / 16, z1 = 8.5 / 16;
  const uv: readonly (readonly [number, number])[] = [[0, 0], [0, 0], [0, 0], [0, 0]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!opaque(x, y)) continue;
      const i = (y * w + x) * 4;
      const c: Rgb = [(data[i] ?? 0) / 255, (data[i + 1] ?? 0) / 255, (data[i + 2] ?? 0) / 255];
      const x0 = x / w, x1 = (x + 1) / w, y0 = 1 - (y + 1) / h, y1 = 1 - y / h;
      b.quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], uv, c, [0, 0, 1]);
      b.quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], uv, c, [0, 0, -1]);
      if (!opaque(x - 1, y)) b.quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], uv, c, [-1, 0, 0]);
      if (!opaque(x + 1, y)) b.quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], uv, c, [1, 0, 0]);
      if (!opaque(x, y - 1)) b.quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], uv, c, [0, 1, 0]);
      if (!opaque(x, y + 1)) b.quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], uv, c, [0, -1, 0]);
    }
  }
  return b.done();
}

/** Faces of an axis-aligned box: +x, -x, +y, -y, +z, -z colours. */
export function boxMesh(min: Vec3, max: Vec3, colors: readonly [Rgb, Rgb, Rgb, Rgb, Rgb, Rgb]): MeshData {
  const b = new Builder();
  addBox(b, min, max, colors);
  return b.done();
}

function addBox(b: Builder, min: Vec3, max: Vec3, colors: readonly Rgb[], alpha = 1): void {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const faces: readonly [readonly Vec3[], Vec3][] = [
    [[[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0]],
    [[[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0]],
    [[[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0]],
    [[[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0]],
    [[[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]],
    [[[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1]],
  ];
  faces.forEach(([ps, n], i) => {
    for (const k of [0, 1, 2, 0, 2, 3]) b.vertex(ps[k] as Vec3, [0, 0], colors[i] ?? WHITE, n, alpha);
  });
}

/** A flat rectangle facing +z at depth z. */
export function rectMesh(x: number, y: number, w: number, h: number, z: number, c: Rgb): MeshData {
  const b = new Builder();
  b.quad([[x, y, z], [x + w, y, z], [x + w, y + h, z], [x, y + h, z]], [[0, 0], [0, 0], [0, 0], [0, 0]], c, [0, 0, 1]);
  return b.done();
}

/** The 12 edges of a box. */
export function wireBoxMesh(min: Vec3, max: Vec3, c: Rgb): MeshData {
  const b = new Builder();
  addWireBox(b, min, max, c);
  return b.done(true);
}

function addWireBox(b: Builder, min: Vec3, max: Vec3, c: Rgb): void {
  const p = (i: number): Vec3 => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]];
  for (const [i, j] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]] as const) b.line(p(i), p(j), c);
}

/** A unit square outline centred on the origin (scaled by its matrix). */
export function squareLinesMesh(c: Rgb): MeshData {
  const b = new Builder();
  const pts: Vec3[] = [[-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0]];
  for (let i = 0; i < 4; i++) b.line(pts[i] as Vec3, pts[(i + 1) % 4] as Vec3, c);
  return b.done(true);
}

/** One 1 × 1 × depth cube per voxel cell (cells are already centred on the frame, Y up). */
export function voxelMesh(cells: readonly VoxelCell[], depth: number): MeshData {
  const b = new Builder();
  for (const cell of cells) {
    const c = rgb(cell.color);
    addBox(b, [cell.x - 0.5, cell.y - 0.5, -depth / 2], [cell.x + 0.5, cell.y + 0.5, depth / 2], [c, c, c, c, c, c]);
  }
  return b.done();
}

export const AXIS_COLORS: readonly [Rgb, Rgb, Rgb] = [rgb(0xff3b30), rgb(0x34c759), rgb(0x2f7bff)];

/** The handle: three axis arrows from the origin, unit length (placed by its matrix). */
export function gizmoMesh(): MeshData {
  const b = new Builder();
  for (let k = 0; k < 3; k++) {
    const c = AXIS_COLORS[k] as Rgb;
    const end: [number, number, number] = [0, 0, 0];
    end[k] = 1;
    b.line([0, 0, 0], end, c);
    // arrow head: four short lines back from the tip
    for (let s = 0; s < 4; s++) {
      const back: [number, number, number] = [0, 0, 0];
      back[k] = 0.82;
      back[(k + 1 + (s & 1)) % 3] = s < 2 ? 0.06 : -0.06;
      b.line(end, back, c);
    }
  }
  return b.done(true);
}
