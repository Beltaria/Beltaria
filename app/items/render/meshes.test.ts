// Vertex data of the preview: layout (VERTEX floats per vertex), counts, normals, the flat item's
// extrusion as the client does it, the voxel cubes and the handle's arrows.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '../../../src/rules/items/pixels';
import { AXIS_COLORS, boxMesh, flatItemMesh, gizmoMesh, quadNormal, rectMesh, rgb, squareLinesMesh, VERTEX, voxelMesh, wireBoxMesh, type MeshData, type Rgb } from './meshes';

type V3 = [number, number, number];
interface Vertex { readonly p: V3; readonly c: [number, number, number, number]; readonly n: V3 }

const vertexCount = (m: MeshData): number => m.verts.length / VERTEX;
function vertex(m: MeshData, i: number): Vertex {
  const at = (k: number): number => m.verts[i * VERTEX + k] ?? NaN;
  return { p: [at(0), at(1), at(2)], c: [at(5), at(6), at(7), at(8)], n: [at(9), at(10), at(11)] };
}
const vertices = (m: MeshData, from = 0, to = vertexCount(m)): Vertex[] => Array.from({ length: to - from }, (_, k) => vertex(m, from + k));
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function image(w: number, h: number, opaque: (x: number, y: number) => boolean): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = (y * w + x) * 4;
    data[k] = 255; data[k + 1] = 0; data[k + 2] = 0; data[k + 3] = opaque(x, y) ? 255 : 0;
  }
  return { width: w, height: h, data };
}

const six = (c: Rgb): [Rgb, Rgb, Rgb, Rgb, Rgb, Rgb] => [c, c, c, c, c, c];
const sorted = (s: Iterable<number>): number[] => [...new Set(s)].sort((a, b) => a - b);

describe('meshes', () => {
  it('rgb splits a hex colour into 0..1 channels', () => {
    expect(rgb(0xff8000)).toEqual([1, 128 / 255, 0]);
    expect(rgb(0x000000)).toEqual([0, 0, 0]);
  });

  it('quadNormal follows the corners\' winding', () => {
    expect(quadNormal([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]])).toEqual([0, 0, 1]);
    expect(quadNormal([[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]])).toEqual([0, 0, -1]);
    // degenerate quad: no NaN
    expect(quadNormal([[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]).every(Number.isFinite)).toBe(true);
  });

  it('a box is 6 faces × 2 triangles, each vertex carrying its face colour and outward normal', () => {
    const m = boxMesh([0, 0, 0], [1, 2, 3], six(rgb(0xff0000)));
    expect(m.lines).toBe(false);
    expect(vertexCount(m)).toBe(36);
    const center: V3 = [0.5, 1, 1.5];
    for (const v of vertices(m)) {
      expect(v.c).toEqual([1, 0, 0, 1]);
      // the normal points out of the box
      expect(dot([v.p[0] - center[0], v.p[1] - center[1], v.p[2] - center[2]], v.n)).toBeGreaterThan(0);
    }
  });

  it('rectMesh is one quad facing +z at its depth', () => {
    const m = rectMesh(1, 2, 3, 4, 0.5, rgb(0xffffff));
    expect(vertexCount(m)).toBe(6);
    for (const v of vertices(m)) {
      expect(v.p[2]).toBe(0.5);
      expect(v.n).toEqual([0, 0, 1]);
    }
    expect(sorted(vertices(m).map((v) => v.p[0]))).toEqual([1, 4]);
    expect(sorted(vertices(m).map((v) => v.p[1]))).toEqual([2, 6]);
  });

  it('wire box: 12 unit edges as line segments; square: 4', () => {
    const w = wireBoxMesh([0, 0, 0], [1, 1, 1], rgb(0xffffff));
    expect(w.lines).toBe(true);
    expect(vertexCount(w)).toBe(24);
    for (let i = 0; i < 24; i += 2) expect(dist(vertex(w, i).p, vertex(w, i + 1).p)).toBe(1);
    expect(vertexCount(squareLinesMesh(rgb(0xffffff)))).toBe(8);
  });

  it('flat item: one opaque pixel is a 1/16 slab from z 7.5 to 8.5 px with its 6 faces', () => {
    const m = flatItemMesh(image(16, 16, (x, y) => x === 3 && y === 5));
    expect(vertexCount(m)).toBe(36);
    const vs = vertices(m);
    for (const v of vs) expect(v.c).toEqual([1, 0, 0, 1]);
    expect(sorted(vs.map((v) => Math.round(v.p[2] * 16 * 1000) / 1000))).toEqual([7.5, 8.5]);
    expect(sorted(vs.map((v) => v.p[0]))).toEqual([Math.fround(3 / 16), Math.fround(4 / 16)]);
    // image rows go down, the model's Y goes up: row 5 spans 1 - 6/16 .. 1 - 5/16
    expect(sorted(vs.map((v) => v.p[1]))).toEqual([Math.fround(1 - 6 / 16), Math.fround(1 - 5 / 16)]);
  });

  it('flat item: a pixel under alpha 26 is not drawn; two neighbours share no inner side', () => {
    const faint = image(4, 4, () => false);
    faint.data[3] = 25;
    expect(vertexCount(flatItemMesh(faint))).toBe(0);
    faint.data[3] = 26;
    expect(vertexCount(flatItemMesh(faint))).toBe(36);
    expect(vertexCount(flatItemMesh(image(4, 4, (x, y) => y === 0 && x < 2)))).toBe(2 * 36 - 2 * 6);
  });

  it('property: a flat item has 2 faces per opaque pixel plus one side per exposed edge', async () => {
    await fc.assert(fc.property(fc.array(fc.boolean(), { minLength: 16, maxLength: 16 }), (bits) => {
      const at = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < 4 && y < 4 && bits[y * 4 + x] === true;
      let faces = 0;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        if (!at(x, y)) continue;
        faces += 2;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) if (!at(x + dx, y + dy)) faces++;
      }
      expect(vertexCount(flatItemMesh(image(4, 4, at)))).toBe(faces * 6);
    }));
  });

  it('voxel: one cube per cell, centred on the cell, of the given depth', () => {
    const m = voxelMesh([{ x: 2, y: -1, color: 0x00ff00 }, { x: 0, y: 0, color: 0x0000ff }], 0.5);
    expect(vertexCount(m)).toBe(72);
    const first = vertices(m, 0, 36);
    expect(sorted(first.map((v) => v.p[0]))).toEqual([1.5, 2.5]);
    expect(sorted(first.map((v) => v.p[1]))).toEqual([-1.5, -0.5]);
    expect(sorted(first.map((v) => v.p[2]))).toEqual([-0.25, 0.25]);
    expect(first[0]?.c).toEqual([0, 1, 0, 1]);
    expect(vertex(m, 36).c).toEqual([0, 0, 1, 1]);
  });

  it('handle: three unit arrows in red, green, blue, each with 4 head lines', () => {
    const m = gizmoMesh();
    expect(m.lines).toBe(true);
    expect(vertexCount(m)).toBe(3 * 5 * 2);
    for (let k = 0; k < 3; k++) {
      const end: V3 = [0, 0, 0];
      end[k] = 1;
      expect(vertex(m, k * 10).p).toEqual([0, 0, 0]);
      expect(vertex(m, k * 10 + 1).p).toEqual(end);
      const color = AXIS_COLORS[k] ?? [NaN, NaN, NaN];
      expect(vertex(m, k * 10).c).toEqual([...color.map(Math.fround), 1]);
      // the head lines start at the tip
      for (let s = 1; s <= 4; s++) expect(vertex(m, k * 10 + s * 2).p).toEqual(end);
    }
  });
});
