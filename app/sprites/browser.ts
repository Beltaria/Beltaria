// Browser side of the sprites store: image decoding and PNG encoding through the page's canvas, the
// same paths as the old pages so the same input gives the same pixels and bytes:
// - forge import: an <img> element drawn on a canvas (the old forge did this through a data URL; a blob
//   URL decodes the same bytes the same way), its size checked before anything is drawn;
// - checker: createImageBitmap with default options drawn on a canvas, as the old checker read it, its
//   size checked before the canvas is made;
// - PNG output: putImageData then canvas.toBlob, as the old forge exported its strip.
import type { RgbaImage } from '../../src/rules/textures/strip';
import type { ImageRead, OfferedFile } from './store';

function canvas2d(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canevas 2D indisponible dans ce navigateur');
  return ctx;
}

export async function readImage(bytes: Uint8Array, type: string, maxSide: number): Promise<ImageRead> {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  try {
    const img = new Image();
    const loaded = await new Promise<boolean>((resolve) => {
      img.onload = () => { resolve(true); };
      img.onerror = () => { resolve(false); };
      img.src = url;
    });
    if (!loaded) return { kind: 'unreadable' };
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return { kind: 'empty' };
    if (w > maxSide || h > maxSide) return { kind: 'too-large', width: w, height: h };
    const ctx = canvas2d(w, h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h);
    return { kind: 'ok', image: { width: w, height: h, data: d.data } };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function readPng(bytes: Uint8Array, maxSide: number, maxPixels: number): Promise<ImageRead> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
  } catch {
    return { kind: 'unreadable' }; // the checker reports "image illisible"
  }
  try {
    const w = bitmap.width, h = bitmap.height;
    // The store checks a PNG header before decoding; any other format the browser decodes (a JPEG or
    // WebP named .png) is only known here, so its size is checked before the canvas is made.
    if (w > maxSide || h > maxSide || w * h > maxPixels) return { kind: 'too-large', width: w, height: h };
    const ctx = canvas2d(w, h);
    ctx.drawImage(bitmap, 0, 0);
    const d = ctx.getImageData(0, 0, w, h);
    return { kind: 'ok', image: { width: w, height: h, data: d.data } };
  } finally {
    bitmap.close();
  }
}

export async function encodePng(img: RgbaImage): Promise<Uint8Array | null> {
  const ctx = canvas2d(img.width, img.height);
  const data = ctx.createImageData(img.width, img.height);
  data.data.set(img.data);
  ctx.putImageData(data, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => { ctx.canvas.toBlob(resolve, 'image/png'); });
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

export function offered(file: File): OfferedFile {
  return { name: file.name, type: file.type, size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) };
}

/** Copies the picked files out of the input and resets it, so the same file can be picked again. */
export function takePicked(input: HTMLInputElement): OfferedFile[] {
  const files = [...(input.files ?? [])].map(offered);
  input.value = '';
  return files;
}

export function pauseForPaint(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function copyText(text: string): Promise<void> {
  return navigator.clipboard.writeText(text);
}
