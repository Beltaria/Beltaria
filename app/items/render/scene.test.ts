// What the preview shows for a state, as plain data: per context the camera, the scenery, the
// mannequin, the item and inventory matrices, the handle and the measure. Built from the real entry
// (the legacy page's test pack), plus properties of bake.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Mat4 } from '../../../src/rules/items/common';
import type { Context } from '../../../src/rules/items/constants';
import { gizmoFrame } from '../../../src/rules/items/gizmo';
import { PACK, WING_MODEL } from '../../../src/rules/testing/item-fixtures';
import type { OfferedFile } from '../files';
import { ItemStore } from '../store';
import { boxMesh, rgb, VERTEX } from './meshes';
import { bake, buildScene, CAMERAS, partPoint, textureFor, type SceneInput } from './scene';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const IMAGE = { width: 16, height: 32, data: new Uint8ClampedArray(16 * 32 * 4).fill(200) };
const decode = (): Promise<typeof IMAGE> => Promise.resolve(IMAGE);
const files: OfferedFile[] = [
  { name: 'pack.json', path: 'pack-src/pack.json', read: () => Promise.resolve(enc(PACK)) },
  { name: 'model.json', path: 'pack-src/wings/test_wings/model.json', read: () => Promise.resolve(enc(JSON.stringify(WING_MODEL))) },
  { name: 'texture.png', path: 'pack-src/wings/test_wings/texture.png', read: () => Promise.resolve(enc('png')) },
];

async function input(ctx: Context, patch: Partial<SceneInput> = {}): Promise<SceneInput> {
  const store = new ItemStore({ decode });
  expect(await store.loadFiles(files)).toBe('done');
  const s = store.getState();
  if (!s.computed) throw new Error('no entry');
  return { ctx, build: s.computed.build, selection: s.selection, showPlayer: true, showItem: true, pose: 'debout', armor: null, gizmoMode: 'translate', blocked: '', ...patch };
}

describe('buildScene', () => {
  it('head of wings: the rider camera, the stand, the visible player, the item and the handle', async () => {
    const i = await input('head');
    const s = buildScene(i);
    expect(s.support).toBe('rider');
    expect(s.camera).toEqual({ kind: 'orbit', ...CAMERAS.head_rider });
    expect(s.world.map((w) => w.label)[0]).toBe('stand');
    expect(s.playerVisible).toBe(true);
    expect(s.item.length).toBeGreaterThan(0);
    const texture = i.selection?.textures['']?.image;
    expect(texture).toEqual(IMAGE);
    expect(s.item.every((p) => p.textured && p.texture === texture)).toBe(true);
    expect(s.itemMatrix).not.toBeNull();
    expect(s.guiMatrix).not.toBeNull();
    // the head (and its wear) is translucent and drawn last, so it never hides the item
    const last = s.world[s.world.length - 1];
    expect(last?.label).toContain('head:');
    expect(last?.alpha).toBe(0.35);
    expect(last?.depthWrite).toBe(false);
    // the handle sits on the frame's anchor of the drawn transform
    const t = i.build?.merged?.display.head;
    if (!t || !s.gizmo) throw new Error('no handle');
    expect(s.gizmo.anchor).toEqual(gizmoFrame('head', t, { gui3d: true, support: 'rider', age: 0 }).anchor);
    expect(s.gizmo.axes).toHaveLength(3);
  });

  it('no handle when the mode is off or the handle is refused', async () => {
    expect(buildScene(await input('head', { gizmoMode: 'off' })).gizmo).toBeNull();
    expect(buildScene(await input('head', { blocked: 'refusé' })).gizmo).toBeNull();
  });

  it('the inventory: its own camera, no world matrix, the measure with fit 20', async () => {
    const s = buildScene(await input('gui'));
    expect(s.camera).toEqual({ kind: 'gui' });
    expect(s.background).toBe('#c6c6c6');
    expect(s.itemMatrix).toBeNull();
    expect(s.guiMatrix).not.toBeNull();
    expect(s.measure?.fit).toBe(20);
    expect(s.measure && s.measure.w > 0 && s.measure.h > 0).toBe(true);
    expect(s.playerVisible).toBe(false);
  });

  it('first person, ground, fixed: camera, background and scenery of each', async () => {
    const first = buildScene(await input('firstperson'));
    expect(first.camera).toEqual({ kind: 'first' });
    expect(first.background).toBe('#111111');
    expect(first.world).toEqual([]);
    expect(buildScene(await input('ground')).world.map((w) => w.label)).toEqual(['grass']);
    expect(buildScene(await input('fixed')).world.map((w) => w.label)).toEqual(['wall', 'frame', 'leather']);
  });

  it('third person: the standing player with its probe parts; hidden when "Montrer le joueur" is off', async () => {
    const s = buildScene(await input('thirdperson', { pose: 'bras' }));
    expect(s.playerVisible).toBe(true);
    expect(Object.keys(s.parts)).toEqual(expect.arrayContaining(['head', 'body']));
    expect(partPoint(s, 'head', [0, 0, 0])).not.toBeNull();
    expect(partPoint(s, 'nope', [0, 0, 0])).toBeNull();
    const hidden = buildScene(await input('thirdperson', { showPlayer: false }));
    expect(hidden.playerVisible).toBe(false);
    expect(hidden.parts).toEqual({});
  });

  it('without an entry: nothing to draw, no measure, no handle', () => {
    const s = buildScene({ ctx: 'head', build: null, selection: null, showPlayer: false, showItem: true, pose: 'debout', armor: null, gizmoMode: 'translate', blocked: '' });
    expect(s.item).toEqual([]);
    expect(s.itemMatrix).toBeNull();
    expect(s.guiMatrix).toBeNull();
    expect(s.measure).toBeNull();
    expect(s.gizmo).toBeNull();
    expect(s.support).toBe('player');
  });

  it('textureFor follows #refs to ./texture, and gives null (the client checker) otherwise', async () => {
    const i = await input('head');
    if (!i.build) throw new Error('no build');
    const texture = i.selection?.textures['']?.image;
    expect(texture).toBeDefined();
    expect(textureFor('#0', i.build, i.selection)).toBe(texture);
    expect(textureFor('#particle', i.build, i.selection)).toBe(texture);
    expect(textureFor('#missing', i.build, i.selection)).toBeNull();
    expect(textureFor('#0', i.build, null)).toBeNull();
  });
});

describe('bake', () => {
  const cube = boxMesh([0, 0, 0], [1, 1, 1], [rgb(0xff0000), rgb(0xff0000), rgb(0xff0000), rgb(0xff0000), rgb(0xff0000), rgb(0xff0000)]);

  it('keeps the source mesh untouched and moves positions by the matrix', () => {
    const before = Float32Array.from(cube.verts);
    const m: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 3, 4, 1];
    const out = bake(cube, m);
    expect(cube.verts).toEqual(before);
    for (let o = 0; o < out.verts.length; o += VERTEX) {
      expect(out.verts[o]).toBe((before[o] ?? 0) + 2);
      expect(out.verts[o + 1]).toBe((before[o + 1] ?? 0) + 3);
      expect(out.verts[o + 2]).toBe((before[o + 2] ?? 0) + 4);
    }
  });

  it('property: normals stay unit length under any scale and rotation', async () => {
    const angle = fc.double({ min: -Math.PI, max: Math.PI, noNaN: true });
    const scale = fc.double({ min: 0.1, max: 10, noNaN: true });
    await fc.assert(fc.property(angle, scale, scale, scale, (a, sx, sy, sz) => {
      const c = Math.cos(a), s = Math.sin(a);
      const m: Mat4 = [c * sx, 0, -s * sx, 0, 0, sy, 0, 0, s * sz, 0, c * sz, 0, 0, 0, 0, 1];
      const out = bake(cube, m);
      for (let o = 0; o < out.verts.length; o += VERTEX) {
        expect(Math.hypot(out.verts[o + 9] ?? 0, out.verts[o + 10] ?? 0, out.verts[o + 11] ?? 0)).toBeCloseTo(1, 5);
      }
    }));
  });
});
