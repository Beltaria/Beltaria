// The 1.8.9 client's render chain as 4x4 matrices (column-major, as OpenGL): where a model drawn in a
// given display context ends up, in blocks (world), pixels (inventory) or camera space (first person).
// Each step mirrors one GlStateManager call; the first call is the leftmost matrix.
import { at, type Mat4, type Vec3 } from './common';
import type { Transform } from './constants';

export function m4id(): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function m4mul(a: Mat4, b: Mat4): number[] {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += at(a, k * 4 + r) * at(b, c * 4 + k);
      o[c * 4 + r] = s;
    }
  }
  return o;
}

export function m4T(x: number, y: number, z: number): number[] {
  const m = m4id();
  m[12] = x;
  m[13] = y;
  m[14] = z;
  return m;
}

export function m4S(x: number, y: number, z: number): number[] {
  const m = m4id();
  m[0] = x;
  m[5] = y;
  m[10] = z;
  return m;
}

/** glRotatef: angle in degrees around (x, y, z). */
export function m4R(deg: number, x: number, y: number, z: number): number[] {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  return [
    t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0,
    t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0,
    t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0,
    0, 0, 0, 1,
  ];
}

/** Product of the matrices in call order (first call leftmost). */
export function chain(...ms: readonly Mat4[]): number[] {
  return ms.reduce<number[]>((acc, m) => m4mul(acc, m), m4id());
}

/** Transforms a point. */
export function apply(m: Mat4, p: Vec3 | readonly number[]): Vec3 {
  const x = at(p, 0);
  const y = at(p, 1);
  const z = at(p, 2);
  const row = (r: number): number => at(m, r) * x + at(m, 4 + r) * y + at(m, 8 + r) * z + at(m, 12 + r);
  return [row(0), row(1), row(2)];
}

const clampf = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** A display transform as the client applies it: translation clamped to ±1.5 blocks, scale to ±4; T, Ry, Rx, Rz, S. */
export function displayMatrix(t: Transform): number[] {
  const tr = t.translation.map((v) => clampf(v * 0.0625, -1.5, 1.5));
  const sc = t.scale.map((v) => clampf(v, -4, 4));
  return chain(
    m4T(at(tr, 0), at(tr, 1), at(tr, 2)),
    m4R(t.rotation[1], 0, 1, 0),
    m4R(t.rotation[0], 1, 0, 0),
    m4R(t.rotation[2], 0, 0, 1),
    m4S(at(sc, 0), at(sc, 1), at(sc, 2)),
  );
}

/** Scale 0.5 then translate -0.5: the model's centre goes to the origin. */
export function renderItemMatrix(): number[] {
  return chain(m4S(0.5, 0.5, 0.5), m4T(-0.5, -0.5, -0.5));
}

/** Every item carried by an entity (first and third person, head) is doubled, 3D model or flat item alike. */
function entityItemScale(): number[] {
  return m4S(2, 2, 2);
}

/** The player: yaw 0, feet at the origin, 0.9375 scale. */
export function playerMatrix(): number[] {
  return chain(m4R(180, 0, 1, 0), m4S(-1, -1, 1), m4S(0.9375, 0.9375, 0.9375), m4T(0, -1.5078125, 0));
}

/** An armor stand standing `y` blocks up. */
export function standMatrix(y: number): number[] {
  return chain(m4T(0, y, 0), m4R(180, 0, 1, 0), m4S(-1, -1, 1), m4T(0, -1.5078125, 0));
}

/** Height of a rider on a player: 1.8 x 0.75. */
export const RIDER_OFFSET = 1.8 * 0.75;

export interface ModelPart {
  readonly name: string;
  /** Pivot, in pixels. */
  readonly point: Vec3;
  /** X, Y, Z angles, in radians. */
  readonly angles: Vec3;
  /** [x, y, z, width, height, depth] in pixels. */
  readonly box: readonly [number, number, number, number, number, number];
  readonly color: number;
}

/** The player's parts at rest holding an item (right arm X = -pi/10, Z = 0.1). */
export const PLAYER_PARTS: readonly ModelPart[] = Object.freeze([
  { name: 'head', point: [0, 0, 0], angles: [0, 0, 0], box: [-4, -8, -4, 8, 8, 8], color: 0xb4845a },
  { name: 'body', point: [0, 0, 0], angles: [0, 0, 0], box: [-4, 0, -2, 8, 12, 4], color: 0x2f9e9e },
  { name: 'rightArm', point: [-5, 2, 0], angles: [-Math.PI / 10, 0, 0.1], box: [-3, -2, -2, 4, 12, 4], color: 0xb4845a },
  { name: 'leftArm', point: [5, 2, 0], angles: [0, 0, -0.1], box: [-1, -2, -2, 4, 12, 4], color: 0xb4845a },
  { name: 'rightLeg', point: [-1.9, 12, 0], angles: [0, 0, 0], box: [-2, 0, -2, 4, 12, 4], color: 0x3b3a8f },
  { name: 'leftLeg', point: [1.9, 12, 0], angles: [0, 0, 0], box: [-2, 0, -2, 4, 12, 4], color: 0x3b3a8f },
]);

/** The armor stand's parts; its head pivots at (0, 1, 0). */
export const STAND_PARTS: readonly ModelPart[] = Object.freeze([
  { name: 'head', point: [0, 1, 0], angles: [0, 0, 0], box: [-1, -7, -1, 2, 7, 2], color: 0xa07a4a },
  { name: 'body', point: [0, 0, 0], angles: [0, 0, 0], box: [-6, 0, -1.5, 12, 3, 3], color: 0xa07a4a },
  { name: 'rightSide', point: [0, 0, 0], angles: [0, 0, 0], box: [-3, 3, -1, 2, 7, 2], color: 0xa07a4a },
  { name: 'leftSide', point: [0, 0, 0], angles: [0, 0, 0], box: [1, 3, -1, 2, 7, 2], color: 0xa07a4a },
  { name: 'waist', point: [0, 0, 0], angles: [0, 0, 0], box: [-4, 10, -1, 8, 2, 2], color: 0xa07a4a },
  { name: 'rightLeg', point: [-1.9, 12, 0], angles: [0, 0, 0], box: [-1, 0, -1, 2, 11, 2], color: 0xa07a4a },
  { name: 'leftLeg', point: [1.9, 12, 0], angles: [0, 0, 0], box: [-1, 0, -1, 2, 11, 2], color: 0xa07a4a },
]);

export const DEG = 180 / Math.PI;

/** A part's own frame: translate(point / 16), then rotate Z, Y, X. */
export function partMatrix(part: { readonly point: Vec3; readonly angles: Vec3 }): number[] {
  const [px, py, pz] = part.point;
  const [ax, ay, az] = part.angles;
  return chain(m4T(px / 16, py / 16, pz / 16), m4R(az * DEG, 0, 0, 1), m4R(ay * DEG, 0, 1, 0), m4R(ax * DEG, 1, 0, 0));
}

/** Unit cube [0;1]^3 to a part's box, in the world. base: playerMatrix() or standMatrix(y). */
export function partBoxMatrix(base: Mat4, part: ModelPart): number[] {
  const [x, y, z, w, h, d] = part.box;
  return chain(base, partMatrix(part), m4T(x / 16, y / 16, z / 16), m4S(w / 16, h / 16, d / 16));
}

/** An item worn on the head: translate(0, -0.25, 0), rotate 180 Y, scale(0.625, -0.625, -0.625). */
export function headItemMatrix(): number[] {
  return chain(m4T(0, -0.25, 0), m4R(180, 0, 1, 0), m4S(0.625, -0.625, -0.625));
}

export type HeadSupport = 'rider' | 'block' | 'stand' | 'player';

/** What carries the "head" context for a category: an armor stand riding the player, a block stand... */
export function headSupport(category: string): HeadSupport {
  if (category === 'wings' || category === 'auras') return 'rider';
  if (category === 'blocks') return 'block';
  if (category === 'motes') return 'stand';
  return 'player';
}

export interface ContextOptions {
  /** A model made of elements (always for a plugin model); false for a flat item. */
  readonly gui3d?: boolean;
  /** Who carries the head context. */
  readonly support?: HeadSupport;
  /** Ticks on the ground. */
  readonly age?: number;
}

/**
 * Everything the client applies BEFORE the display transform. contextMatrix = contextPrefix .
 * displayMatrix(t) . renderItemMatrix(). Only "ground" depends on t (raised by 0.25 x scale.y).
 */
export function contextPrefix(ctx: string, t: Transform, opts?: ContextOptions | null): number[] {
  const o = opts ?? {};
  const gui3d = o.gui3d !== false;
  switch (ctx) {
    case 'firstperson':
      return chain(m4T(0.56, -0.52, -0.71999997), m4R(45, 0, 1, 0), m4S(0.4, 0.4, 0.4), entityItemScale());
    case 'thirdperson':
      return chain(playerMatrix(), partMatrix(PLAYER_PARTS[2] as ModelPart), m4T(-0.0625, 0.4375, 0.0625), entityItemScale());
    case 'head': {
      const support = o.support ? o.support : 'player';
      const base =
        support === 'player'
          ? chain(playerMatrix(), partMatrix(PLAYER_PARTS[0] as ModelPart))
          : chain(standMatrix(support === 'rider' ? RIDER_OFFSET : 0), partMatrix(STAND_PARTS[0] as ModelPart));
      return chain(base, headItemMatrix(), entityItemScale());
    }
    case 'gui':
      return chain(
        m4T(8, 8, 0),
        m4S(1, 1, -1),
        m4S(0.5, 0.5, 0.5),
        gui3d ? chain(m4S(40, 40, 40), m4R(210, 1, 0, 0), m4R(-135, 0, 1, 0)) : chain(m4S(64, 64, 64), m4R(180, 1, 0, 0)),
      );
    case 'ground': {
      // Falsy ages (0, NaN) mean "no age", as in the legacy page.
      const age = o.age ? o.age : 0;
      const bob = Math.sin(age / 10) * 0.1 + 0.1;
      const spin = (age / 20) * DEG;
      return chain(m4T(0, bob + 0.25 * t.scale[1], 0), m4R(spin, 0, 1, 0), gui3d ? m4S(0.5, 0.5, 0.5) : m4id());
    }
    case 'fixed':
      return chain(m4R(180, 0, 1, 0), m4T(0, 0, 0.4375), m4S(0.5, 0.5, 0.5), gui3d ? m4id() : chain(m4R(180, 0, 1, 0), m4S(2, 2, 2)));
    default:
      throw new Error(`Contexte inconnu : ${ctx}`);
  }
}

/**
 * Final matrix of the model (model coordinates in blocks, [0;1]^3 for 0..16 px) in a context's scene.
 * World in blocks, Y up, player facing +Z; inventory in pixels, Y down (screen); first person in camera space.
 */
export function contextMatrix(ctx: string, t: Transform, opts?: ContextOptions | null): number[] {
  return chain(contextPrefix(ctx, t, opts), displayMatrix(t), renderItemMatrix());
}

/** A preview draws the inventory in a Y-up scene: the inventory frame is flipped in Y. */
export const GUI_TO_SCENE: Mat4 = Object.freeze(m4S(1, -1, 1));

/** The model's matrix in a Y-up preview scene (= contextMatrix, except "gui" flipped in Y). */
export function sceneMatrix(ctx: string, t: Transform, opts?: ContextOptions | null): number[] {
  return ctx === 'gui' ? chain(GUI_TO_SCENE, contextMatrix(ctx, t, opts)) : contextMatrix(ctx, t, opts);
}

export function scenePrefix(ctx: string, t: Transform, opts?: ContextOptions | null): number[] {
  return ctx === 'gui' ? chain(GUI_TO_SCENE, contextPrefix(ctx, t, opts)) : contextPrefix(ctx, t, opts);
}
