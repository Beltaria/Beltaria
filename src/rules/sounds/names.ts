// How BeltariaContent names a sound. One `.ogg` file per sound under the pack's `sounds/` folder, at any
// depth. Every folder and the file name (without `.ogg`) take only lowercase letters, digits, `_` and
// `-`: no dot, no capital. The sound's id is its path without `.ogg`, `/` turned into `.`; the game plays
// it as `beltaria.<id>`. The build copies it to `assets/minecraft/sounds/beltaria/<path>.ogg`.

/** The play-name prefix the build gives every pack sound. */
export const PLAY_PREFIX = 'beltaria.';
/** The pack's sound folder, under the pack sources. */
export const SOUNDS_DIR = 'sounds';
/** Where the build writes the sounds, under the pack's assets: a hand-placed file there collides. */
export const OUTPUT_DIR = 'assets/minecraft/sounds/beltaria';
/** The hand-placed sound list the build merges with the declared sounds. */
export const SOUNDS_JSON = 'assets/minecraft/sounds.json';
export const OGG = '.ogg';

const SEGMENT = /^[a-z0-9_-]+$/;

/** The sound volume sliders of the 1.8 client, in its order; `master` when nothing is said. */
export const CATEGORIES = ['master', 'music', 'record', 'weather', 'block', 'hostile', 'neutral', 'player', 'ambient'] as const;
export type Category = (typeof CATEGORIES)[number];
export const DEFAULT_CATEGORY: Category = 'master';

export const isCategory = (value: unknown): value is Category => typeof value === 'string' && (CATEGORIES as readonly string[]).includes(value);

/** True when one folder or file name (without extension) is accepted. */
export const isSegment = (s: string): boolean => SEGMENT.test(s);

/**
 * The id of a sound from its path under `sounds/` (`gob/attack.ogg` → `gob.attack`), or null when the
 * path is not an `.ogg` or one of its names is refused.
 */
export function soundId(path: string): string | null {
  if (!path.endsWith(OGG)) return null;
  const segments = path.slice(0, -OGG.length).split('/');
  return segments.every(isSegment) ? segments.join('.') : null;
}

export const playName = (id: string): string => PLAY_PREFIX + id;

/**
 * The path under `sounds/` of a sound entry: its folder (empty, or names joined by `/`) and file name
 * (with or without `.ogg`). Null when one of the names is refused.
 */
export function entryPath(folder: string, file: string): string | null {
  const name = file.endsWith(OGG) ? file.slice(0, -OGG.length) : file;
  const dirs = folder === '' ? [] : folder.split('/');
  const segments = [...dirs, name];
  return segments.every(isSegment) ? segments.join('/') + OGG : null;
}

/**
 * A file name turned into an accepted one, as a starting point for the entry: extension dropped,
 * lowercase, accents removed, every other refused character turned into `_`. Never empty.
 */
export function suggestName(fileName: string): string {
  const base = fileName.replace(/\.[^.]*$/, '');
  const plain = base.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const cleaned = plain.replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned === '' ? 'son' : cleaned.slice(0, 64);
}
