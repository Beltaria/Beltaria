// Where the worn layers land on a 64x64 player skin, as the old armour preview draws them: the layer
// coordinates stay those of the 64x32 format, multiplied by each image's own scale (HD layers), and the
// skin follows the largest scale. Layer 2 (leggings) is drawn first, layer 1 on top; the left limbs are
// mirrored strips of the right ones. Pure data: canvas painting lives in paint.ts.

/** One copy of a source rectangle (64x32 units) onto the skin (64x64 units), flipped horizontally or not. */
export interface Blit {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
  readonly flip: boolean;
}

const blit = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw = sw, dh = sh, flip = false): Blit =>
  ({ sx, sy, sw, sh, dx, dy, dw, dh, flip });

/** The left limb at (dx, dy) of the 1.8 skin, mirrored from the right limb at column `src` of the layer. */
export function mirrorLimb(src: number, dx: number, dy: number): Blit[] {
  return [
    blit(src + 0, 20, 4, 12, dx + 8, dy + 4, 4, 12, true),
    blit(src + 4, 20, 4, 12, dx + 4, dy + 4, 4, 12, true),
    blit(src + 8, 20, 4, 12, dx + 0, dy + 4, 4, 12, true),
    blit(src + 12, 20, 4, 12, dx + 12, dy + 4, 4, 12, true),
    blit(src + 4, 16, 4, 4, dx + 4, dy + 0, 4, 4, true),
    blit(src + 8, 16, 4, 4, dx + 8, dy + 0, 4, 4, true),
  ];
}

/** Layer 2: leggings body part, right leg, mirrored left leg. */
export const LAYER2_BLITS: readonly Blit[] = Object.freeze([
  blit(16, 16, 24, 16, 16, 32),
  blit(0, 16, 16, 16, 0, 32),
  ...mirrorLimb(0, 0, 48),
]);

/** Layer 1: helmet onto the hat area, chestplate body and arms, boots. */
export const LAYER1_BLITS: readonly Blit[] = Object.freeze([
  blit(0, 0, 32, 16, 32, 0),
  blit(16, 16, 24, 16, 16, 32),
  blit(40, 16, 16, 16, 40, 32),
  ...mirrorLimb(40, 48, 48),
  blit(0, 16, 16, 16, 0, 32),
  ...mirrorLimb(0, 0, 48),
]);

export interface FillRect {
  readonly color: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The bare mannequin under the armour (skin units). */
export const MANNEQUIN: readonly FillRect[] = Object.freeze([
  { color: '#c08c6c', x: 0, y: 0, w: 32, h: 16 },
  { color: '#ffffff', x: 9, y: 12, w: 2, h: 2 },
  { color: '#ffffff', x: 13, y: 12, w: 2, h: 2 },
  { color: '#333333', x: 10, y: 12, w: 1, h: 2 },
  { color: '#333333', x: 13, y: 12, w: 1, h: 2 },
  { color: '#5c3a21', x: 16, y: 16, w: 24, h: 16 },
  { color: '#c08c6c', x: 40, y: 16, w: 16, h: 16 },
  { color: '#c08c6c', x: 32, y: 48, w: 16, h: 16 },
  { color: '#2b2b8c', x: 0, y: 16, w: 16, h: 16 },
  { color: '#2b2b8c', x: 16, y: 48, w: 16, h: 16 },
]);

/** The skin's scale: the largest layer scale (width / 64), at least 1. */
export function skinScale(layerWidths: readonly number[]): number {
  return Math.max(1, ...layerWidths.map((w) => w / 64));
}

/** The glow wave of the enchantment: +3 every 50 ms, back to 0 at 128. */
export const GLOW_STEP = 3;
export const GLOW_PERIOD_MS = 50;
export const nextWave = (wave: number): number => (wave + GLOW_STEP >= 128 ? 0 : wave + GLOW_STEP);

/**
 * Flat views of the worn armour, read from the skin (front and back of each part, 1.8 layout):
 * [source rectangle on the skin, place on a 16x32 figure].
 */
export interface ViewPart {
  readonly sx: number;
  readonly sy: number;
  readonly w: number;
  readonly h: number;
  readonly dx: number;
  readonly dy: number;
}

const part = (sx: number, sy: number, w: number, h: number, dx: number, dy: number): ViewPart => ({ sx, sy, w, h, dx, dy });

/** Front view: head, body, right arm (viewer's left), left arm, right leg, left leg. */
export const FRONT_VIEW: readonly ViewPart[] = Object.freeze([
  part(8, 8, 8, 8, 4, 0), part(40, 8, 8, 8, 4, 0),
  part(20, 20, 8, 12, 4, 8), part(20, 36, 8, 12, 4, 8),
  part(44, 20, 4, 12, 0, 8), part(44, 36, 4, 12, 0, 8),
  part(36, 52, 4, 12, 12, 8), part(52, 52, 4, 12, 12, 8),
  part(4, 20, 4, 12, 4, 20), part(4, 36, 4, 12, 4, 20),
  part(20, 52, 4, 12, 8, 20), part(4, 52, 4, 12, 8, 20),
]);

/** Back view: the same parts seen from behind (left and right swap sides). */
export const BACK_VIEW: readonly ViewPart[] = Object.freeze([
  part(24, 8, 8, 8, 4, 0), part(56, 8, 8, 8, 4, 0),
  part(32, 20, 8, 12, 4, 8), part(32, 36, 8, 12, 4, 8),
  part(52, 20, 4, 12, 12, 8), part(52, 36, 4, 12, 12, 8),
  part(44, 52, 4, 12, 0, 8), part(60, 52, 4, 12, 0, 8),
  part(12, 20, 4, 12, 8, 20), part(12, 36, 4, 12, 8, 20),
  part(28, 52, 4, 12, 4, 20), part(12, 52, 4, 12, 4, 20),
]);
