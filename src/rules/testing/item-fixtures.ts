// Synthetic fixtures of the item rule tests and of the Items screen tests. PARITY_CASES and the inputs
// below come from the public browser tests of the legacy page (tests/item-model.spec.js); nothing here is
// taken from a real pack.

type V3 = [number, number, number];

const face = (uv: number[], extra?: Record<string, unknown>) => ({ uv, texture: '#0', ...(extra ?? {}) });

/** A two-plane wing model with an element rotation, a rotated face and two display contexts. */
export const WING_MODEL = {
  credit: 'Blockbench',
  textures: { 0: './texture', particle: './texture' },
  elements: [
    { from: [-8, 0, 8], to: [8, 16, 8], rotation: { origin: [8, 8, 8], axis: 'y', angle: 22.5 },
      faces: { north: face([0, 0, 8, 16]), south: face([8, 0, 0, 16]) } },
    { from: [8, 0, 8], to: [24, 16, 8], faces: { north: face([8, 0, 16, 16]), south: face([16, 0, 8, 16], { rotation: 90 }) } },
  ],
  display: {
    head: { rotation: [-7, 0, 0], translation: [0, -40, 2], scale: [2, 2, 2] },
    gui: { rotation: [30, -180, 0], translation: [0, -7, 0], scale: [0.5, 0.5, 0.5] },
  },
};

/** A pack.json with odd spacing, neighbour keys and entries that a rewrite must keep byte for byte. */
export const PACK = `{
  "description": "§6Test - cosmetiques 1.8.8",
  "marker-key": "beltaria:id",
  "base-item": "stone",
  "folders": { "wings": "beltaria/cosmetiques", "items": "beltaria/gear", "blocks": "beltaria/blocs" },
  "wings": {
    "other_wings": {   "head" : {"scale":[1,1,1]} , "weird":  true },
    "test_wings": {
      "shift": [0, -4, 0],
      "head": { "translation": [0, -23, 0] },
      "gui": { "front": true, "fit": 20 },
      "source": "blockbench"
    }
  },
  "items": {
    "temoin": { "material": "dirt", "marker": false },
    "flat_sword": { "material": "diamond_sword", "gui": { "fit": 12 } }
  },
  "zzz_unknown": [1, 2, {"a": "b"}]
}
`;

export const parsePack = (): Record<string, Record<string, Record<string, unknown>>> =>
  JSON.parse(PACK) as Record<string, Record<string, Record<string, unknown>>>;

export interface ParityCase {
  readonly category: string;
  readonly id: string;
  readonly min: V3;
  readonly max: V3;
  readonly display: Record<string, { rotation: V3; translation: V3; scale: V3 }>;
  readonly entry: Record<string, unknown>;
  /** Display values the content plugin's assembler wrote for this input. */
  readonly built: Record<string, { rotation: V3; translation: V3; scale: V3 }>;
}

/** Three entries with the display values the content plugin's own assembler produced for them. */
export const PARITY_CASES: readonly ParityCase[] = [
  { category: 'wings', id: 'fairy_wings', min: [-13.94759, 4, 9.69759], max: [29.94759, 32, 31.69759],
    display: { thirdperson: { rotation: [69, 180, 0], translation: [0, -1.25, -1.25], scale: [0.275, 0.275, 0.275] }, firstperson: { rotation: [0, 143, 0], translation: [3, 0, 0], scale: [0.2, 0.2, 0.2] }, head: { rotation: [-7, 0, 0], translation: [-1, -76.75, 2.5], scale: [2.4, 2.4, 2.4] }, gui: { rotation: [30, -180, 0], translation: [0, -7, 0], scale: [0.5, 0.5, 0.5] }, ground: { rotation: [0, 0, 0], translation: [0, 3, 0], scale: [0.25, 0.25, 0.25] }, fixed: { rotation: [0, 180, 0], translation: [0, -4.75, 2], scale: [0.5, 0.5, 0.5] } },
    entry: { shift: [0, -10, 0], head: { translation: [0, -23, 0], scale: [2, 2, 2] }, gui: { front: true, fit: 20 } },
    built: { thirdperson: { rotation: [69, 180, 0], translation: [0, -1.25, -1.25], scale: [0.275, 0.275, 0.275] }, firstperson: { rotation: [0, 143, 0], translation: [3, 0, 0], scale: [0.2, 0.2, 0.2] }, head: { rotation: [-7, 0, 0], translation: [0, -23, 0], scale: [2, 2, 2] }, gui: { rotation: [-30, 135, 0], translation: [-2.2865255, -1.86694, 2.2865255], scale: [0.5881242, 0.5881242, 0.5881242] }, ground: { rotation: [0, 0, 0], translation: [0, 3, 0], scale: [0.25, 0.25, 0.25] }, fixed: { rotation: [0, 180, 0], translation: [0, -4.75, 2], scale: [0.5, 0.5, 0.5] } } },
  { category: 'blocks', id: 'crate_goldwood', min: [-1.16694, -0.05, -0.30102], max: [17.16694, 14.26991, 16.30102],
    display: { thirdperson: { rotation: [73.57, 29.1, 2.38], translation: [-1.25, 2.5, 0], scale: [0.375, 0.375, 0.375] }, firstperson: { rotation: [180, 74.5, 180], translation: [2, 2.75, 0], scale: [0.4, 0.4, 0.4] }, head: { rotation: [0, 0, 0], translation: [0, -18.75, 0], scale: [3, 3, 3] }, gui: { rotation: [30, 225, 0], translation: [0, 0.5, 0], scale: [0.625, 0.625, 0.625] }, ground: { rotation: [0, 0, 0], translation: [0, 2.75, 0], scale: [0.7, 0.7, 0.7] }, fixed: { rotation: [-90, 0, 0], translation: [0, 0, -16], scale: [2, 2, 2] } },
    entry: { tuned: true, head: { translation: [0, -8, 0] }, gui: { front: true, fit: 16 }, shift: [0, -0.82, 0] },
    built: { thirdperson: { rotation: [73.57, 29.1, 2.38], translation: [-1.25, 2.5, 0], scale: [0.375, 0.375, 0.375] }, firstperson: { rotation: [180, 74.5, 180], translation: [2, 2.75, 0], scale: [0.4, 0.4, 0.4] }, head: { rotation: [0, 0, 0], translation: [0, -8, 0], scale: [3, 3, 3] }, gui: { rotation: [-30, 135, 0], translation: [-0.27448797, 0.67235583, 0.27448818], scale: [0.90801084, 0.90801084, 0.90801084] }, ground: { rotation: [0, 0, 0], translation: [0, 2.75, 0], scale: [0.7, 0.7, 0.7] }, fixed: { rotation: [-90, 0, 0], translation: [0, 0, -16], scale: [2, 2, 2] } } },
  { category: 'items', id: 'legendary_key', min: [6.95, -7.28921, -6.25], max: [9, 27, 22.25],
    display: { thirdperson: { rotation: [140, 0, 0], translation: [0, 1, -0.5], scale: [0.25, 0.25, 0.25] }, firstperson: { rotation: [102, 0, 0], translation: [0, 0.75, 0], scale: [0.25, 0.25, 0.25] }, head: { rotation: [0, 90, 0], translation: [0, 6, 0], scale: [1, 1, 1] }, gui: { rotation: [-67, 34, 60], translation: [1.75, -1.5, 0], scale: [0.45, 0.45, 0.45] }, ground: { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [0.25, 0.25, 0.25] }, fixed: { rotation: [0, 90, 0], translation: [0, -1.75, -0.75], scale: [0.5, 0.5, 0.5] } },
    entry: { material: 'tripwire_hook', shift: [0, -1.9, 0], thirdperson: { rotation: [0, 90, -35], translation: [0, 1.25, -3.5], scale: [0.85, 0.85, 0.85], turn: [0, 0, -45] }, firstperson: { rotation: [0, -135, 25], translation: [0, 4, 2], scale: [1.4, 1.4, 1.4], turn: [0, 0, -45] }, gui: { front: true, turn: [0, 0, -45], fit: 15 } },
    built: { thirdperson: { rotation: [0, 90, -80], translation: [0, 1.25, -3.5], scale: [0.85, 0.85, 0.85] }, firstperson: { rotation: [0, -135, -20], translation: [0, 4, 2], scale: [1.4, 1.4, 1.4] }, head: { rotation: [0, 90, 0], translation: [0, 6, 0], scale: [1, 1, 1] }, gui: { rotation: [-30, 135, -45], translation: [-0.010907014, 0.0032981457, -0.008214188], scale: [0.5494251, 0.5494251, 0.5494251] }, ground: { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [0.25, 0.25, 0.25] }, fixed: { rotation: [0, 90, 0], translation: [0, -1.75, -0.75], scale: [0.5, 0.5, 0.5] } } },
];

export const PARITY_FOLDERS = { wings: 'beltaria/cosmetiques', blocks: 'beltaria/blocs', items: 'beltaria/gear' };

/** The single-element model of a parity case. */
export function parityModel(c: ParityCase): string {
  const f = { uv: [0, 0, 16, 16], texture: '#0' };
  return JSON.stringify({ textures: { 0: './texture' }, elements: [{ from: c.min, to: c.max, faces: { north: f } }], display: c.display });
}

/** Ore settings of the browser tests. */
export const ORE_SETTINGS: Record<string, Record<string, unknown>> = {
  smooth_stone: { thirdperson: { scale: [0.3, 0.3, 0.3], translation: [0, 2, -2] } },
  smooth_sandstone: { gui: { front: true, fit: 14 }, head: { translation: [0, -4, 0], scale: [1.2, 1.2, 1.2] } },
  smooth_quartz: { thirdperson: { turn: [0, 0, -45] }, ground: { scale: [0.5, 0.5, 0.5] }, fixed: { rotation: [0, 90, 0], translation: [0, 0, -1] } },
  smooth_red_sandstone: { shift: [0, -2, 0], firstperson: { rotation: [0, 45, 0], translation: [1, 2, 3], scale: [0.4, 0.4, 0.4] }, gui: { rotation: [30, 45, 0], fit: 16, turn: [[0, 90, 0], [0, 0, -45]] } },
  oak_wood: { thirdperson: { rotation: [75, 45, 0] } },
  spruce_wood: {},
  birch_wood: { gui: { fit: 10 } },
};

const STONE_TP = { rotation: [10, -45, 170], translation: [0, 1.5, -2.75], scale: [0.375, 0.375, 0.375] };

/** Display values the content plugin's assembler wrote for ORE_SETTINGS. */
export const ORE_BUILT: Record<string, Record<string, { rotation: number[]; translation: number[]; scale: number[] }>> = {
  smooth_stone: { thirdperson: { rotation: [10, -45, 170], translation: [0, 2, -2], scale: [0.3, 0.3, 0.3] } },
  smooth_sandstone: { thirdperson: STONE_TP, head: { rotation: [0, 0, 0], translation: [0, -4, 0], scale: [1.2, 1.2, 1.2] }, gui: { rotation: [-30, 135, 0], translation: [0, 0, 0], scale: [0.8368038, 0.8368038, 0.8368038] } },
  smooth_quartz: { thirdperson: { rotation: [10, -45, 125], translation: [0, 1.5, -2.75], scale: [0.375, 0.375, 0.375] }, ground: { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [0.5, 0.5, 0.5] }, fixed: { rotation: [0, 90, 0], translation: [0, 0, -1], scale: [1, 1, 1] } },
  smooth_red_sandstone: { thirdperson: STONE_TP, firstperson: { rotation: [0, 45, 0], translation: [1, 2, 3], scale: [0.4, 0.4, 0.4] }, gui: { rotation: [37.761, 161.565, 39.232], translation: [0.69575506, 0.56808156, -0.23191835], scale: [0.9276734, 0.9276734, 0.9276734] } },
  oak_wood: { thirdperson: { rotation: [75, 45, 0], translation: [0, 1.5, -2.75], scale: [0.375, 0.375, 0.375] } },
  spruce_wood: { thirdperson: STONE_TP },
  birch_wood: { thirdperson: STONE_TP, gui: { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] } },
};

export const STONE_THIRD_PERSON = STONE_TP;

/** A deep copy, so a test can mutate a fixture. */
export function copy<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
