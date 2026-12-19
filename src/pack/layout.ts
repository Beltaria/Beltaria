// Layout of a BeltariaContent project, as far as the Studio reads it: the pack sources under
// `pack-src/` and four yml files. Nothing else of the project is ever opened.

export const PACK_DIR = 'pack-src';
/** The file whose presence makes a folder a BeltariaContent project root. */
export const PACK_MARKER = `${PACK_DIR}/pack.json`;

export const YML_FILES = [
  'src/main/resources/config.yml',
  'src/main/resources/items.yml',
  'src/main/resources/lang.yml',
  'src/main/resources/ores.yml',
] as const;

/**
 * Counts what one direct subfolder of a content folder holds: `dir` is its name, `files` the names of the
 * files directly inside it. Files lying directly in the content folder and deeper folders are never counted.
 */
export type CountRule = (dir: string, files: ReadonlySet<string>) => number;

const folderWith =
  (...anyOf: readonly string[]): CountRule =>
  (_dir, files) =>
    anyOf.some((f) => files.has(f)) ? 1 : 0;

export interface ContentType {
  /** Folder under `pack-src/`; also the type's key. */
  readonly folder: string;
  readonly count: CountRule;
}

export const CONTENT_TYPES = [
  /** One item: a folder holding `texture.png` (flat or with `model.json`) or `bow_standby.png` (a bow). */
  { folder: 'items', count: folderWith('texture.png', 'bow_standby.png') },
  /** One armor set: a folder holding its worn layers, `layer_1.png` or the single `layer.png`. */
  { folder: 'armor', count: folderWith('layer_1.png', 'layer.png') },
  /** One pair of wings: a folder holding `model.json`. */
  { folder: 'wings', count: folderWith('model.json') },
  /** One aura: a folder holding `model.json`, like wings. */
  { folder: 'auras', count: folderWith('model.json') },
  /** One trail model: a folder holding `model.json`. */
  { folder: 'motes', count: folderWith('model.json') },
  /** One block or crate: a folder holding `model.json`. */
  { folder: 'blocks', count: folderWith('model.json') },
  /** One ore: a host folder holding `texture.png` or the first of several faces, `texture_1.png`. */
  { folder: 'ores', count: folderWith('texture.png', 'texture_1.png') },
  /** One text icon: a folder holding `texture.png`. */
  { folder: 'glyphs', count: folderWith('texture.png') },
  /** One monster or NPC: a folder `<model>` holding `<model>.bbmodel`. */
  { folder: 'monsters', count: (dir, files) => (files.has(`${dir}.bbmodel`) ? 1 : 0) },
  /** One sound: an `.ogg` file in a folder of `sounds/` (one folder per creature or group). */
  { folder: 'sounds', count: (_dir, files) => [...files].filter((f) => f.endsWith('.ogg')).length },
] as const satisfies readonly ContentType[];

export type ContentFolder = (typeof CONTENT_TYPES)[number]['folder'];

/** The paths an import keeps: the pack sources, the four yml files, and a top-level `pack.json` (to spot a picked `pack-src`). */
export function isReadPath(path: string): boolean {
  return path.startsWith(`${PACK_DIR}/`) || path === 'pack.json' || (YML_FILES as readonly string[]).includes(path);
}
