// The 1.8.9 mannequin: the player model (64x64 skin) and the biped armor model on top of it. Pure
// geometry: boxes, UVs and matrices; drawing them is the screen's job.
import type { Vec3 } from './common';
import { chain, m4S, partMatrix, playerMatrix } from './render-chain';

export type Box6 = readonly [number, number, number, number, number, number];

export interface BipedPart {
  readonly point: Vec3;
  readonly box: Box6;
  readonly uv: readonly [number, number];
  /** Extra inflation of the part (the hat layer). */
  readonly extra?: number;
  /** Left limbs mirror the right ones' texture. */
  readonly mirror?: boolean;
}

export type BipedName = 'head' | 'headwear' | 'body' | 'rightArm' | 'leftArm' | 'rightLeg' | 'leftLeg';

/** Biped parts on a 64x32 texture; legs sit 0.1 px forward at rest. */
export const BIPED_PARTS: Readonly<Record<BipedName, BipedPart>> = Object.freeze({
  head: { point: [0, 0, 0], box: [-4, -8, -4, 8, 8, 8], uv: [0, 0] },
  headwear: { point: [0, 0, 0], box: [-4, -8, -4, 8, 8, 8], uv: [32, 0], extra: 0.5 },
  body: { point: [0, 0, 0], box: [-4, 0, -2, 8, 12, 4], uv: [16, 16] },
  rightArm: { point: [-5, 2, 0], box: [-3, -2, -2, 4, 12, 4], uv: [40, 16] },
  leftArm: { point: [5, 2, 0], box: [-1, -2, -2, 4, 12, 4], uv: [40, 16], mirror: true },
  rightLeg: { point: [-1.9, 12, 0.1], box: [-2, 0, -2, 4, 12, 4], uv: [0, 16] },
  leftLeg: { point: [1.9, 12, 0.1], box: [-2, 0, -2, 4, 12, 4], uv: [0, 16], mirror: true },
});

export interface SkinPart {
  readonly name: Exclude<BipedName, 'headwear'>;
  readonly uv: readonly [number, number];
  readonly wear: readonly [number, number];
  readonly wearExtra: number;
}

/** Wide-arm player model on a 64x64 skin: second layer inflated by 0.25 (hat 0.5); the left limbs have their own area. */
export const SKIN_PARTS: readonly SkinPart[] = Object.freeze([
  { name: 'head', uv: [0, 0], wear: [32, 0], wearExtra: 0.5 },
  { name: 'body', uv: [16, 16], wear: [16, 32], wearExtra: 0.25 },
  { name: 'rightArm', uv: [40, 16], wear: [40, 32], wearExtra: 0.25 },
  { name: 'leftArm', uv: [32, 48], wear: [48, 48], wearExtra: 0.25 },
  { name: 'rightLeg', uv: [0, 16], wear: [0, 32], wearExtra: 0.25 },
  { name: 'leftLeg', uv: [16, 48], wear: [0, 48], wearExtra: 0.25 },
]);

export interface ArmorPiece {
  readonly slot: number;
  readonly name: 'helmet' | 'chestplate' | 'leggings' | 'boots';
  readonly layer: 1 | 2;
  readonly size: number;
  readonly parts: readonly BipedName[];
}

/** Leggings on layer 2 inflated by 0.5, the rest on layer 1 inflated by 1; drawn in this order. */
export const ARMOR_PIECES: readonly ArmorPiece[] = Object.freeze([
  { slot: 4, name: 'helmet', layer: 1, size: 1.0, parts: ['head', 'headwear'] },
  { slot: 3, name: 'chestplate', layer: 1, size: 1.0, parts: ['body', 'rightArm', 'leftArm'] },
  { slot: 2, name: 'leggings', layer: 2, size: 0.5, parts: ['body', 'rightLeg', 'leftLeg'] },
  { slot: 1, name: 'boots', layer: 1, size: 1.0, parts: ['rightLeg', 'leftLeg'] },
]);

/** "bras" is a helper pose (arms 1.2 rad apart) to see the back; not a game pose. */
export const POSES = Object.freeze({ debout: { label: 'Debout' }, bras: { label: 'Bras écartés' } });

/** Rest angles (radians): arms +-0.1 on Z; holding an item raises the right arm by pi/10. */
export function poseAngles(pose: string, holding: boolean): Readonly<Record<BipedName, Vec3>> {
  const spread = pose === 'bras' ? 1.2 : 0;
  return {
    head: [0, 0, 0],
    headwear: [0, 0, 0],
    body: [0, 0, 0],
    rightArm: [holding ? -Math.PI / 10 : 0, 0, 0.1 + spread],
    leftArm: [0, 0, -0.1 - spread],
    rightLeg: [0, 0, 0],
    leftLeg: [0, 0, 0],
  };
}

export interface BoxQuad {
  readonly face: 'x2' | 'x1' | 'top' | 'bottom' | 'front' | 'back';
  /** Four vertices in pixels, in the part's frame. */
  readonly pos: readonly Vec3[];
  /** Four UVs, 0..1. */
  readonly uv: readonly (readonly [number, number])[];
}

/**
 * The six faces of a model box: vertices and UVs, mirrored faces reversed.
 * box: [x, y, z, w, h, d]; tex: [u, v, texture width, texture height].
 */
export function modelBoxQuads(box: Box6, inflate: number, mirror: boolean, tex: readonly [number, number, number, number]): BoxQuad[] {
  const [x, y, z, w, h, d] = box;
  const [u, v, tw, th] = tex;
  let x1 = x - inflate;
  let x2 = x + w + inflate;
  const y1 = y - inflate;
  const y2 = y + h + inflate;
  const z1 = z - inflate;
  const z2 = z + d + inflate;
  if (mirror) {
    const s = x2;
    x2 = x1;
    x1 = s;
  }
  const P7: Vec3 = [x1, y1, z1];
  const P0: Vec3 = [x2, y1, z1];
  const P1: Vec3 = [x2, y2, z1];
  const P2: Vec3 = [x1, y2, z1];
  const P3: Vec3 = [x1, y1, z2];
  const P4: Vec3 = [x2, y1, z2];
  const P5: Vec3 = [x2, y2, z2];
  const P6: Vec3 = [x1, y2, z2];
  const quad = (face: BoxQuad['face'], verts: readonly Vec3[], u1: number, v1: number, u2: number, v2: number): BoxQuad => {
    const uv: [number, number][] = [
      [u2 / tw, v1 / th],
      [u1 / tw, v1 / th],
      [u1 / tw, v2 / th],
      [u2 / tw, v2 / th],
    ];
    const pos = verts.map((p): Vec3 => [p[0], p[1], p[2]]);
    if (mirror) {
      pos.reverse();
      uv.reverse();
    }
    return { face, pos, uv };
  };
  return [
    quad('x2', [P4, P0, P1, P5], u + d + w, v + d, u + d + w + d, v + d + h),
    quad('x1', [P7, P3, P6, P2], u, v + d, u + d, v + d + h),
    quad('top', [P4, P3, P7, P0], u + d, v, u + d + w, v + d),
    quad('bottom', [P1, P2, P6, P5], u + d + w, v + d, u + d + w + w, v),
    quad('front', [P0, P7, P2, P1], u + d, v + d, u + d + w, v + d + h),
    quad('back', [P3, P4, P5, P6], u + d + w + d, v + d, u + d + w + d + w, v + d + h),
  ];
}

export interface MannequinBox {
  readonly part: BipedName;
  readonly layer: 'skin' | 'armor1' | 'armor2';
  readonly piece: 'skin' | 'skinwear' | ArmorPiece['name'];
  readonly box: Box6;
  readonly mirror: boolean;
  readonly point: Vec3;
  readonly angles: Vec3;
  readonly inflate: number;
  readonly tex: readonly [number, number, number, number];
}

/** The mannequin's boxes for a pose: skin, then armor when `armor` is set. */
export function mannequinBoxes(pose: string, holding: boolean, armor: boolean): MannequinBox[] {
  const ang = poseAngles(pose, holding);
  const out: MannequinBox[] = [];
  SKIN_PARTS.forEach((s) => {
    const b = BIPED_PARTS[s.name];
    const base = { part: s.name, layer: 'skin', piece: 'skin', box: b.box, mirror: false, point: b.point, angles: ang[s.name] } as const;
    out.push({ ...base, inflate: 0, tex: [s.uv[0], s.uv[1], 64, 64] });
    out.push({ ...base, part: s.name === 'head' ? 'headwear' : s.name, piece: 'skinwear', inflate: s.wearExtra, tex: [s.wear[0], s.wear[1], 64, 64] });
  });
  if (armor) {
    ARMOR_PIECES.forEach((a) => {
      a.parts.forEach((name) => {
        const b = BIPED_PARTS[name];
        out.push({
          part: name,
          layer: a.layer === 1 ? 'armor1' : 'armor2',
          piece: a.name,
          box: b.box,
          inflate: a.size + (b.extra ?? 0),
          mirror: b.mirror === true,
          tex: [b.uv[0], b.uv[1], 64, 32],
          point: b.point,
          angles: ang[name],
        });
      });
    });
  }
  return out;
}

/** Part pixels to scene: the player's matrix, the part's frame, then 1/16. */
export function mannequinBoxMatrix(b: { readonly point: Vec3; readonly angles: Vec3 }): number[] {
  return chain(playerMatrix(), partMatrix(b), m4S(1 / 16, 1 / 16, 1 / 16));
}
