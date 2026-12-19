// Constants and data shapes of the item rules: the six 1.8 display contexts, the entry categories and
// the limits the content plugin enforces when it assembles the pack.
import type { Vec3 } from './common';

/** The six 1.8 display contexts, in the order the plugin writes them. */
export const CONTEXTS = ['thirdperson', 'firstperson', 'head', 'gui', 'ground', 'fixed'] as const;
export type Context = (typeof CONTEXTS)[number];

/** Categories whose entries carry a model placed on a support. */
export const CATEGORIES = ['wings', 'auras', 'motes', 'blocks', 'items'] as const;
export type Category = (typeof CATEGORIES)[number];

export const COMPONENTS = ['rotation', 'translation', 'scale'] as const;
export type Component = (typeof COMPONENTS)[number];

export const LIMITS = Object.freeze({
  /** Largest |translation| the 1.8 client keeps. */
  MAX_TRANSLATION: 24,
  /** Largest scale the 1.8 client keeps. */
  MAX_SCALE: 4,
  /** Inventory slot size, in pixels. */
  SLOT_SIZE: 16,
  /** Largest `fit`, in pixels (two slots). */
  MAX_FIT: 32,
  /** Model units per block. */
  MODEL_UNITS: 16,
  /** Pixels per block in the inventory view. */
  GUI_PIXELS_PER_BLOCK: 10,
  /** Rotation imposed by `front`. */
  GUI_FRONT_ROTATION: Object.freeze([-30, 135, 0] as const),
  /** Centre of the model, the pivot of `turn` and of the fitted bounds. */
  PIVOT: 8,
  MIN_COORDINATE: -16,
  MAX_COORDINATE: 32,
  /** Element rotation angles the 1.8 client accepts. */
  ALLOWED_ANGLES: Object.freeze([-45, -22.5, 0, 22.5, 45] as const),
  FACE_ROTATIONS: Object.freeze([0, 90, 180, 270] as const),
});

/** Entry identifiers: folder name and marker value. */
export const ID_PATTERN = /^[a-z0-9_.-]+$/;

/** Output folders used when pack.json names none. */
export const DEFAULT_FOLDERS: Readonly<Partial<Record<string, string>>> = Object.freeze({
  auras: 'beltaria/auras',
  motes: 'beltaria/motes',
});
export const DEFAULT_ORES_FOLDER = 'beltaria/minerais';

export interface Transform {
  readonly rotation: Vec3;
  readonly translation: Vec3;
  readonly scale: Vec3;
}

export type ElementAxis = 'x' | 'y' | 'z';

export interface ElementRotation {
  readonly origin: Vec3;
  readonly axis: ElementAxis;
  readonly angle: number;
  readonly rescale: boolean;
}

export type Uv = readonly [number, number, number, number];

export interface Face {
  readonly texture: string;
  readonly uv: Uv;
  readonly rotation: number;
}

export const FACE_DIRECTIONS = ['north', 'south', 'east', 'west', 'up', 'down'] as const;
export type FaceDirection = (typeof FACE_DIRECTIONS)[number];

export interface Element {
  readonly from: Vec3;
  readonly to: Vec3;
  readonly rotation: ElementRotation | null;
  readonly faces: Readonly<Partial<Record<FaceDirection, Face>>>;
}

export type Display = Readonly<Partial<Record<Context, Transform>>>;

export interface Model {
  readonly textures: Readonly<Record<string, string>>;
  readonly elements: readonly Element[];
  readonly display: Display;
}

/** One context's settings from pack.json. */
export interface SlotFit {
  readonly rotation: Vec3 | null;
  readonly translation: Vec3 | null;
  readonly scale: Vec3 | null;
  /** 0 when absent. */
  readonly fit: number;
  readonly front: boolean;
  readonly turns: readonly Vec3[];
}

export interface Fits {
  readonly shift: Vec3;
  readonly hasShift: boolean;
  readonly slots: Readonly<Partial<Record<Context, SlotFit>>>;
}

export interface Entry {
  readonly category: string;
  readonly id: string;
  readonly material: string | null;
  readonly folder: string | null;
  readonly marker: boolean;
  readonly fits: Fits;
  /** Ores only: the host block the key names. */
  readonly host?: string;
}

export function isContext(v: string): v is Context {
  return (CONTEXTS as readonly string[]).includes(v);
}

export function isCategory(v: string): v is Category {
  return (CATEGORIES as readonly string[]).includes(v);
}
