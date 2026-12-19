// Browser side of the loader: turns image bytes into RGBA pixels (no colour or alpha conversion, like
// the pack builder's ImageIO read) and yields to the event loop between files so a large drop keeps the
// page responsive and its progress visible.
import { imageIoFormat } from '../../src/rules/glyphs/files';
import type { Decoded } from './workspace';

export async function decodeImage(bytes: Uint8Array): Promise<Decoded> {
  const format = imageIoFormat(bytes);
  if (!format) return { image: null, unreadable: { kind: 'format', detail: 'format inconnu' } };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch {
    return { image: null, unreadable: { kind: 'io', detail: 'décodage ' + format.toUpperCase() + ' impossible' } };
  }
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canevas 2D indisponible dans ce navigateur');
    ctx.drawImage(bitmap, 0, 0);
    const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { image: { width: img.width, height: img.height, data: img.data }, unreadable: null };
  } finally {
    bitmap.close();
  }
}

/** One macrotask: lets the browser paint the progress and handle input between two files. */
export function pauseForPaint(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
