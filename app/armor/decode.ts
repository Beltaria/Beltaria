// Browser side of the armour screen's image reads. Decoding runs off the main thread (createImageBitmap)
// with the browser's default options, then goes through a 2D canvas, as both old pages do: pixels come
// back exactly as their canvases handed them out (a semi-transparent channel goes through the canvas's
// premultiplied storage, e.g. red 200 at alpha 128 reads back as 199), so the recolour gives the same
// bytes as before.
import type { Pixels } from '../../src/rules/fusion/palette';

export class UnreadableImage extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'UnreadableImage';
  }
}

export async function decodePixels(bytes: Uint8Array): Promise<Pixels> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  } catch (e) {
    throw new UnreadableImage(e instanceof Error ? e.message : String(e));
  }
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canevas 2D indisponible dans ce navigateur');
    ctx.drawImage(bitmap, 0, 0);
    const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: img.width, height: img.height, data: img.data };
  } finally {
    bitmap.close();
  }
}
