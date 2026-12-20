// What the preview shows for a state, as plain data: the item's meshes and textures, the item matrix of
// the context, the mannequin, the armor stand and the scenery baked into world vertices, the camera,
// the handle's place and axes, the inventory's measure. Pure and built once per change: the render loop
// only multiplies matrices it already holds.
import type { Mat4, Vec3 } from '../../../src/rules/items/common';
import type { Context, Transform } from '../../../src/rules/items/constants';
import type { BuildResult } from '../../../src/rules/items/build-entry';
import { currentDisplay } from '../../../src/rules/items/folder';
import { bakeQuads, bbox, quadPoints, type BakedQuad } from '../../../src/rules/items/geometry';
import { gizmoFrame } from '../../../src/rules/items/gizmo';
import { mannequinBoxes, mannequinBoxMatrix, modelBoxQuads } from '../../../src/rules/items/mannequin';
import type { RgbaImage } from '../../../src/rules/items/pixels';
import { apply, chain, contextMatrix, headSupport, m4S, partBoxMatrix, RIDER_OFFSET, STAND_PARTS, standMatrix, type HeadSupport } from '../../../src/rules/items/render-chain';
import { anchorOf, AXES, axisOf } from '../gesture';
import type { Selection } from '../selection';
import { boxMesh, boxQuadsMesh, flatItemMesh, modelMesh, rectMesh, rgb, VERTEX, wireBoxMesh, type MeshData, type Rgb } from './meshes';

export type TextureKey = 'skin' | 'armor1' | 'armor2';

export interface ItemPart {
  readonly mesh: MeshData;
  /** The face texture; null = the client's missing texture (or a flat item's vertex colours). */
  readonly texture: RgbaImage | null;
  readonly textured: boolean;
}

export interface WorldPart {
  readonly label: string;
  readonly mesh: MeshData;
  readonly texture: TextureKey | null;
  readonly alpha: number;
  readonly depthWrite: boolean;
  readonly lit: boolean;
}

export type Camera =
  | { readonly kind: 'orbit'; readonly target: Vec3; readonly offset: Vec3 }
  | { readonly kind: 'first' }
  | { readonly kind: 'gui' };

export interface GizmoPlace {
  readonly anchor: Vec3;
  readonly axes: readonly [Vec3, Vec3, Vec3];
}

export interface SceneInput {
  readonly ctx: Context;
  readonly build: BuildResult | null;
  readonly selection: Selection | null;
  readonly showPlayer: boolean;
  readonly showItem: boolean;
  readonly pose: 'debout' | 'bras';
  readonly armor: { readonly layer1: RgbaImage; readonly layer2: RgbaImage } | null;
  readonly gizmoMode: 'translate' | 'rotate' | 'scale' | 'shift' | 'off';
  /** Why the handle is unavailable ('' when it is). */
  readonly blocked: string;
}

export interface Scene {
  readonly ctx: Context;
  readonly support: HeadSupport;
  readonly item: readonly ItemPart[];
  /** Flat items are drawn unlit in the inventory. */
  readonly flat: boolean;
  /** The world item matrix at age 0 (null = nothing to draw or not drawn in this context). */
  readonly itemMatrix: Mat4 | null;
  readonly guiMatrix: Mat4 | null;
  readonly world: readonly WorldPart[];
  readonly playerVisible: boolean;
  /** "Montrer l'item": the 16 px slot shows the real render even when it is off. */
  readonly showItem: boolean;
  /** Box matrices of the mannequin's parts (px in the part's frame → scene), for the probes. */
  readonly parts: Readonly<Record<string, Mat4>>;
  readonly camera: Camera;
  readonly background: string;
  readonly gizmo: GizmoPlace | null;
  readonly measure: { readonly w: number; readonly h: number; readonly cx: number; readonly cy: number; readonly fit: number | null } | null;
}

/** Camera target and offset per view (centre of the player or the support; free orbit from there). */
export const CAMERAS: Readonly<Record<string, { readonly target: Vec3; readonly offset: Vec3 }>> = {
  thirdperson: { target: [-0.3, 0.95, 0.3], offset: [-2.2, 0.6, 2.4] },
  head_rider: { target: [0, 1.5, -0.3], offset: [2.6, 0.9, -3.4] },
  head_block: { target: [0, 0.7, 0], offset: [1.9, 1.1, 2.6] },
  head_stand: { target: [0, 1.6, 0], offset: [1.9, 0.8, 2.6] },
  head_player: { target: [0, 1.6, 0], offset: [1.6, 0.6, 2.2] },
  ground: { target: [0, 0.3, 0], offset: [0.9, 0.7, 1.3] },
  fixed: { target: [0, 0, -0.45], offset: [0.35, 0.15, 1.2] },
};

const SKY = 'linear-gradient(to bottom, #6f9cf0, #b8d0ff)';
const BACKGROUND: Readonly<Partial<Record<Context, string>>> = { firstperson: '#111111', gui: '#c6c6c6' };

/** A face's texture: '#0' → textures['0'] = './texture[_n]' → the file; else null (the client's checker). */
export function textureFor(ref: string, build: BuildResult, sel: Selection | null): RgbaImage | null {
  if (!sel || !build.model) return null;
  let v: string | undefined = ref;
  for (let i = 0; i < 8 && v !== undefined && v.startsWith('#'); i++) v = build.model.textures[v.slice(1)];
  const m = /^\.\/texture(_\d+)?$/.exec(v ?? '');
  if (m) return sel.textures[m[1] ?? '']?.image ?? null;
  // An ore item: './<host>' is the ore's texture.png copied beside the rule.
  if (sel.category === 'ores' && build.entry?.host !== undefined && v === `./${build.entry.host}`) return sel.textures['']?.image ?? null;
  return null;
}

function itemParts(build: BuildResult | null, sel: Selection | null): { parts: ItemPart[]; flat: boolean } {
  if (build?.merged) {
    const groups = new Map<RgbaImage | null, BakedQuad[]>();
    for (const q of bakeQuads(build.merged.elements)) {
      const t = textureFor(q.texture, build, sel);
      const list = groups.get(t);
      if (list) list.push(q);
      else groups.set(t, [q]);
    }
    return { parts: [...groups].map(([texture, qs]) => ({ mesh: modelMesh(qs), texture, textured: true })), flat: false };
  }
  if (build?.flat && sel?.flatImage) return { parts: [{ mesh: flatItemMesh(sel.flatImage.image), texture: null, textured: false }], flat: true };
  return { parts: [], flat: false };
}

/** A mesh with its vertices moved by a matrix (positions, and normals by its 3 × 3 part). */
export function bake(mesh: MeshData, m: Mat4): MeshData {
  const v = new Float32Array(mesh.verts);
  const at = (i: number): number => m[i] ?? 0;
  for (let o = 0; o < v.length; o += VERTEX) {
    const x = v[o] ?? 0, y = v[o + 1] ?? 0, z = v[o + 2] ?? 0;
    v[o] = at(0) * x + at(4) * y + at(8) * z + at(12);
    v[o + 1] = at(1) * x + at(5) * y + at(9) * z + at(13);
    v[o + 2] = at(2) * x + at(6) * y + at(10) * z + at(14);
    const nx = v[o + 9] ?? 0, ny = v[o + 10] ?? 0, nz = v[o + 11] ?? 0;
    const a = at(0) * nx + at(4) * ny + at(8) * nz;
    const b = at(1) * nx + at(5) * ny + at(9) * nz;
    const c = at(2) * nx + at(6) * ny + at(10) * nz;
    const l = Math.hypot(a, b, c) || 1;
    v[o + 9] = a / l;
    v[o + 10] = b / l;
    v[o + 11] = c / l;
  }
  return { verts: v, lines: mesh.lines };
}

function merge(meshes: readonly MeshData[]): MeshData {
  const total = meshes.reduce((n, m) => n + m.verts.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const m of meshes) {
    out.set(m.verts, o);
    o += m.verts.length;
  }
  return { verts: out, lines: meshes[0]?.lines ?? false };
}

const same6 = (c: Rgb): [Rgb, Rgb, Rgb, Rgb, Rgb, Rgb] => [c, c, c, c, c, c];

function mannequin(ctx: Context, pose: 'debout' | 'bras', armor: boolean): { world: WorldPart[]; parts: Record<string, Mat4> } {
  const third = ctx === 'thirdperson';
  const boxes = mannequinBoxes(third ? 'debout' : pose, third, armor);
  const head = ctx === 'head';
  const groups = new Map<string, { layer: TextureKey; isHead: boolean; meshes: MeshData[]; labels: string[] }>();
  const parts: Record<string, Mat4> = {};
  for (const b of boxes) {
    const isHead = b.part === 'head' || b.part === 'headwear';
    const m = mannequinBoxMatrix(b);
    if (b.layer === 'skin' && !(b.part in parts)) parts[b.part] = m;
    const key = `${b.layer}|${isHead ? 'h' : ''}`;
    const g = groups.get(key) ?? { layer: b.layer, isHead, meshes: [], labels: [] };
    g.meshes.push(bake(boxQuadsMesh(modelBoxQuads(b.box, b.inflate, b.mirror, b.tex)), m));
    const label = `${b.part}:${b.layer}`;
    if (!g.labels.includes(label)) g.labels.push(label);
    groups.set(key, g);
  }
  // The head (and what it wears) goes last in the head view: translucent, it must not hide the item.
  const world = [...groups.values()]
    .sort((a, b) => Number(a.isHead && head) - Number(b.isHead && head))
    .map((g) => ({
      label: g.labels.join(' '),
      mesh: merge(g.meshes),
      texture: g.layer,
      alpha: g.isHead && head ? 0.35 : 1,
      depthWrite: !(g.isHead && head),
      lit: true,
    }));
  return { world, parts };
}

function scenery(ctx: Context, support: HeadSupport): WorldPart[] {
  const part = (label: string, mesh: MeshData, lit = true): WorldPart => ({ label, mesh, texture: null, alpha: 1, depthWrite: true, lit });
  const out: WorldPart[] = [];
  if (ctx === 'head' && support !== 'player') {
    const y = support === 'rider' ? RIDER_OFFSET : support === 'block' ? 0 : 0.5;
    const wire = rgb(0xffd27f);
    out.push(part('stand', merge(STAND_PARTS.map((p) => bake(wireBoxMesh([0, 0, 0], [1, 1, 1], wire), partBoxMatrix(standMatrix(y), p)))), false));
  }
  if (ctx === 'head' && support === 'block') {
    out.push(part('block', wireBoxMesh([-0.5, 0, -0.5], [0.5, 1, 0.5], rgb(0xffffff)), false));
    out.push(part('floor', boxMesh([-1.5, -0.05, -1.5], [1.5, 0, 1.5], same6(rgb(0x5d9b3a)))));
  }
  if (ctx === 'ground') {
    const side = rgb(0x7a5a3a);
    out.push(part('grass', boxMesh([-1.5, -1, -1.5], [1.5, 0, 1.5], [side, side, rgb(0x5d9b3a), rgb(0x6b4a2e), side, side])));
  }
  if (ctx === 'fixed') {
    out.push(part('wall', boxMesh([-1.5, -1.5, -1.5], [1.5, 1.5, -0.5], same6(rgb(0x7d7d7d)))));
    const b = 6 / 16, l = 5 / 16;
    out.push(part('frame', boxMesh([-b, -b, -0.5], [b, b, -0.5 + 1 / 32], same6(rgb(0x8a5a2b)))));
    out.push(part('leather', rectMesh(-l, -l, 2 * l, 2 * l, -0.5 + 1 / 16 + 0.001, rgb(0xa0764a))));
  }
  return out;
}

/** Where the handle sits and its three axes, or null when it is hidden. */
function gizmoPlace(i: SceneInput, t: Transform | null, gui3d: boolean, support: HeadSupport): GizmoPlace | null {
  if (i.gizmoMode === 'off' || i.blocked !== '' || !t || !i.build?.merged) return null;
  const opts = { gui3d, support, age: 0 };
  const frame = gizmoFrame(i.ctx, t, opts);
  const g = { mode: i.gizmoMode, frame };
  const axes = AXES.map((a) => axisOf(g, a)) as [Vec3, Vec3, Vec3];
  return { anchor: anchorOf(i.gizmoMode, i.ctx, t, opts, i.build.merged.bounds), axes };
}

export function buildScene(i: SceneInput): Scene {
  const category = i.selection?.category ?? 'items';
  const support = headSupport(category);
  const { parts: item, flat } = itemParts(i.build, i.selection);
  const cd = i.build ? currentDisplay(i.build, flat) : null;
  const t = cd ? cd.display[i.ctx] : null;
  const opts = { gui3d: cd?.gui3d ?? true, support, age: 0 };
  const itemMatrix = cd && t && i.ctx !== 'gui' && item.length ? contextMatrix(i.ctx, t, opts) : null;
  const guiMatrix = cd && item.length ? chain(m4S(1, -1, 1), contextMatrix('gui', cd.display.gui, { gui3d: cd.gui3d })) : null;
  const playerVisible = i.showPlayer && (i.ctx === 'thirdperson' || (i.ctx === 'head' && (support === 'rider' || support === 'player')));
  const man = playerVisible ? mannequin(i.ctx, i.pose, i.armor !== null) : { world: [], parts: {} };
  const camKey = i.ctx === 'head' ? `head_${support}` : i.ctx;
  const cam = CAMERAS[camKey];
  const camera: Camera = i.ctx === 'firstperson' ? { kind: 'first' } : i.ctx === 'gui' ? { kind: 'gui' } : cam ? { kind: 'orbit', target: cam.target, offset: cam.offset } : { kind: 'first' };
  let measure: Scene['measure'] = null;
  if (cd && i.build) {
    const pts = i.build.merged ? quadPoints(bakeQuads(i.build.merged.elements)) : ([[0, 0, 7.5 / 16], [1, 1, 8.5 / 16]] as Vec3[]);
    const b = bbox(contextMatrix('gui', cd.display.gui, { gui3d: cd.gui3d }), pts);
    const slot = i.build.entry?.fits.slots.gui;
    const fit = slot && slot.fit > 0 ? slot.fit : null;
    measure = { w: b.max[0] - b.min[0], h: b.max[1] - b.min[1], cx: (b.min[0] + b.max[0]) / 2, cy: (b.min[1] + b.max[1]) / 2, fit };
  }
  return {
    ctx: i.ctx,
    support,
    item,
    flat,
    itemMatrix,
    guiMatrix,
    world: [...scenery(i.ctx, support), ...man.world],
    playerVisible,
    showItem: i.showItem,
    parts: man.parts,
    camera,
    background: BACKGROUND[i.ctx] ?? SKY,
    gizmo: gizmoPlace(i, t, opts.gui3d, support),
    measure,
  };
}

/** A point of a mannequin part (px in its frame) in the scene. */
export function partPoint(scene: Scene, part: string, p: Vec3): Vec3 | null {
  const m = scene.parts[part];
  return m ? apply(m, p) : null;
}
