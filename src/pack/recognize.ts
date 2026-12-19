import { PACK_DIR, PACK_MARKER } from './layout';
import type { PackSource } from './source';

/**
 * Why an opened folder was refused:
 * - `pack-src`: the user picked the `pack-src` folder itself (it holds `pack.json`, or bears that name);
 * - `unrelated`: no `pack-src/pack.json` and no sign of a `pack-src` folder.
 */
export type Refusal = 'pack-src' | 'unrelated';

/** A folder is a BeltariaContent project root when it holds `pack-src/pack.json`; otherwise says why not. */
export async function recognize(source: PackSource): Promise<Refusal | null> {
  if (await source.exists(PACK_MARKER)) return null;
  if (source.name === PACK_DIR || (await source.exists('pack.json'))) return 'pack-src';
  return 'unrelated';
}
