// The relief viewer ("Texture en relief"): an item texture as one cube per opaque pixel. One image is a
// single item, or a vertical strip of square frames; several images are a sequence sorted by name.
// The frames' cells are computed once here, never in the render loop.
import { sortFrameFiles, voxelCells, voxelFrameCount, voxelFrameHeight, type VoxelCell } from '../../src/rules/items/pixels';
import { checkpoint, type OfferedFile } from './files';
import type { Decode } from './selection';

export interface VoxelSet {
  readonly frames: readonly (readonly VoxelCell[])[];
  /** Width of the first image: the in-game preview scales a 32 px item like a 16 px one. */
  readonly baseSize: number;
  /** The status line, in the legacy page's words. */
  readonly info: string;
}

async function decodeNamed(f: OfferedFile, decode: Decode, signal: AbortSignal) {
  let img;
  try {
    img = await decode(await f.read());
  } catch (e) {
    checkpoint(signal);
    throw new Error(`Image illisible : ${f.name}`, { cause: e });
  }
  checkpoint(signal);
  return img;
}

export async function loadVoxel(picked: readonly OfferedFile[], decode: Decode, signal: AbortSignal): Promise<VoxelSet> {
  const order = sortFrameFiles(picked.map((f) => f.name));
  const files = order.map((n) => picked.find((f) => f.name === n)).filter((f): f is OfferedFile => f !== undefined);
  const first = files[0];
  if (!first) throw new Error('Aucune image choisie.');
  if (files.length === 1) {
    const img = await decodeNamed(first, decode, signal);
    const count = voxelFrameCount(img.width, img.height);
    const fh = voxelFrameHeight(img.width, img.height);
    const frames = Array.from({ length: count }, (_, i) => voxelCells(img, 0, i * fh, img.width, fh));
    const info = count > 1 ? `Spritesheet : ${String(count)} frames.` : `Item simple : ${String(img.width)}x${String(img.height)}`;
    return { frames, baseSize: img.width, info };
  }
  const frames: VoxelCell[][] = [];
  let baseSize = 16;
  for (const [i, f] of files.entries()) {
    const img = await decodeNamed(f, decode, signal);
    if (i === 0) baseSize = img.width;
    frames.push(voxelCells(img, 0, 0, img.width, img.height));
  }
  return { frames, baseSize, info: `Séquence de ${String(files.length)} fichiers.` };
}
