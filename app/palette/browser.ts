// Browser side of the palette store: the old palette page's canvas calls, kept as they were so the same
// file gives the same pixels and the same PNG bytes.
// - decode: an <img> element (the page read a data URL; a blob URL decodes the same bytes the same way),
//   its natural size checked with the page's `sizeRefusal` before anything is drawn, then drawn on a
//   plain 2D canvas (no context options, smoothing off) and read back with getImageData;
// - PNG output: putImageData on a plain 2D canvas, then toDataURL('image/png'), as the page exported.
import { sizeRefusal } from '../../src/rules/palette/limits';
import type { RgbaImage } from '../../src/rules/textures/strip';
import type { Decoded } from './store';

function canvas2d(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canevas 2D indisponible dans ce navigateur');
  return ctx;
}

export async function decodeImage(bytes: Uint8Array, type: string): Promise<Decoded> {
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
    if (sizeRefusal(w, h) !== null) return { kind: 'refused', width: w, height: h };
    const ctx = canvas2d(w, h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h);
    return { kind: 'ok', image: { width: w, height: h, data: d.data } };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function encodePng(img: RgbaImage): Promise<Uint8Array | null> {
  const ctx = canvas2d(img.width, img.height);
  const data = ctx.createImageData(img.width, img.height);
  data.data.set(img.data);
  ctx.putImageData(data, 0, 0);
  const url = ctx.canvas.toDataURL('image/png');
  const comma = url.indexOf(',');
  if (!url.startsWith('data:image/png') || comma < 0) return Promise.resolve(null);
  const bin = atob(url.slice(comma + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return Promise.resolve(out);
}
