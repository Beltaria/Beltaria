// Building a vertical strip of square frames: output geometry, GIF frame compositing (disposal
// methods), nearest-neighbour scaling and stacking. Pixels are plain RGBA bytes; decoding the GIF
// and encoding the PNG stay outside (a library and the browser).

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  /** width * height * 4 bytes, RGBA, rows top to bottom. */
  readonly data: Uint8ClampedArray;
}

export class StripError extends Error {
  override readonly name = 'StripError';
}

/** Refuses an image whose byte count does not match its size (untrusted input). */
export function checkImage(img: RgbaImage, what: string): void {
  if (!Number.isInteger(img.width) || !Number.isInteger(img.height) || img.width < 0 || img.height < 0) {
    throw new StripError(`${what} : dimensions invalides ${String(img.width)}×${String(img.height)}.`);
  }
  if (img.data.length !== img.width * img.height * 4) {
    throw new StripError(`${what} : ${String(img.data.length)} octets pour ${String(img.width)}×${String(img.height)} px.`);
  }
}

export function blankImage(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** How the GIF is fitted: "free" keeps the size, "pad" centres it in a square, "stretch" squashes it square. */
export type FrameMode = 'free' | 'pad' | 'stretch' | (string & {});

export interface FrameGeometry {
  readonly frameW: number;
  readonly frameH: number;
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

/**
 * Output frame size and where the GIF goes in it. The typed width and height are read with parseInt
 * (as the page does); a value that is not > 0 falls back to the GIF's own size.
 */
export function frameGeometry(widthText: string, heightText: string, mode: FrameMode, originalW: number, originalH: number): FrameGeometry {
  const pw = parseInt(widthText);
  const ph = parseInt(heightText);
  const w = pw > 0 ? pw : originalW;
  const h = ph > 0 ? ph : originalH;
  if (mode === 'pad') {
    const sq = Math.max(w, h);
    return { frameW: sq, frameH: sq, dx: Math.floor((sq - w) / 2), dy: Math.floor((sq - h) / 2), dw: w, dh: h };
  }
  if (mode === 'stretch') return { frameW: w, frameH: w, dx: 0, dy: 0, dw: w, dh: w };
  return { frameW: w, frameH: h, dx: 0, dy: 0, dw: w, dh: h };
}

export interface GifSummary {
  readonly frames: number;
  readonly originalW: number;
  readonly originalH: number;
  readonly outW: number;
  readonly outH: number;
  /** The "frames are not square" warning is shown. */
  readonly squareWarning: boolean;
}

export function gifSummary(frames: number, originalW: number, originalH: number, g: FrameGeometry): GifSummary {
  return { frames, originalW, originalH, outW: g.frameW, outH: g.frameH * frames, squareWarning: !(frames === 0 || g.frameW === g.frameH) };
}

export function gifSummaryText(x: GifSummary): string {
  return `${String(x.frames)} frame(s) · ${String(x.originalW)}×${String(x.originalH)} px → sortie ${String(x.outW)}×${String(x.outH)} px`;
}

/** One decoded GIF frame: a patch placed at (left, top), and what to do with it before the next frame. */
export interface GifFrame {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** RGBA of the patch, width * height * 4 bytes. */
  readonly patch: Uint8ClampedArray;
  /** 2: clear the patch's rectangle; 3: restore the canvas as it was before this frame; other: keep. */
  readonly disposalType: number;
  /** Delay in ms. */
  readonly delay: number;
}

function clearRect(img: RgbaImage, x: number, y: number, w: number, h: number): void {
  const x0 = Math.max(0, x), y0 = Math.max(0, y);
  const x1 = Math.min(img.width, x + w), y1 = Math.min(img.height, y + h);
  for (let yy = y0; yy < y1; yy++) img.data.fill(0, (yy * img.width + x0) * 4, (yy * img.width + x1) * 4);
}

/**
 * Source-over of one pixel, non-premultiplied. GIF patches only hold alpha 0 or 255, for which this
 * is exact (skip or replace); partial alpha is an approximation of the browser's premultiplied canvas.
 */
function over(dst: Uint8ClampedArray, di: number, src: Uint8ClampedArray, si: number): void {
  const sa = (src[si + 3] as number) / 255;
  if (sa === 0) return;
  if (sa === 1) {
    dst.set(src.subarray(si, si + 4), di);
    return;
  }
  const da = (dst[di + 3] as number) / 255;
  const oa = sa + da * (1 - sa);
  for (let c = 0; c < 3; c++) {
    dst[di + c] = Math.round(((src[si + c] as number) * sa + (dst[di + c] as number) * da * (1 - sa)) / oa);
  }
  dst[di + 3] = Math.round(oa * 255);
}

/**
 * Composites the GIF frames into full canvases, in order, applying the previous frame's disposal
 * before drawing the next patch (2: clear its rectangle, 3: restore the canvas saved before it).
 * Returns one full image per frame (the state the page scales into the strip).
 */
export function compositeGif(frames: readonly GifFrame[], width: number, height: number): RgbaImage[] {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new StripError(`GIF : dimensions invalides ${String(width)}×${String(height)}.`);
  }
  const temp = blankImage(width, height);
  let previous = blankImage(width, height);
  const out: RgbaImage[] = [];
  frames.forEach((frame, i) => {
    if (!Number.isInteger(frame.width) || !Number.isInteger(frame.height) || !Number.isInteger(frame.left) || !Number.isInteger(frame.top)
      || frame.width < 0 || frame.height < 0 || frame.patch.length !== frame.width * frame.height * 4) {
      throw new StripError(`GIF : frame ${String(i)} incohérente (${String(frame.width)}×${String(frame.height)}, ${String(frame.patch.length)} octets).`);
    }
    const prev = i > 0 ? frames[i - 1] : undefined;
    if (prev && prev.disposalType === 2) clearRect(temp, prev.left, prev.top, prev.width, prev.height);
    if (prev && prev.disposalType === 3) temp.data.set(previous.data);
    else previous = { width, height, data: new Uint8ClampedArray(temp.data) };
    for (let y = 0; y < frame.height; y++) {
      const ty = frame.top + y;
      if (ty < 0 || ty >= height) continue;
      for (let x = 0; x < frame.width; x++) {
        const tx = frame.left + x;
        if (tx < 0 || tx >= width) continue;
        over(temp.data, (ty * width + tx) * 4, frame.patch, (y * frame.width + x) * 4);
      }
    }
    out.push({ width, height, data: new Uint8ClampedArray(temp.data) });
  });
  return out;
}

/**
 * Draws `src` scaled into the rectangle (dx, dy, dw, dh) of `dst`, nearest neighbour (smoothing off),
 * sampling each destination pixel centre. A centre landing exactly on the edge between two source pixels
 * takes the lower one, as the page canvas (drawImage) does: ceil(v) - 1 equals floor(v) everywhere else.
 * Ties are exact in floating point here ((n + 0.5) * size is exact, and an integer quotient is exact).
 * Pixels outside `dst` are dropped. Writes into `dst`.
 */
export function drawScaledNearest(dst: RgbaImage, src: RgbaImage, dx: number, dy: number, dw: number, dh: number): void {
  if (dw <= 0 || dh <= 0 || src.width === 0 || src.height === 0) return;
  for (let y = 0; y < dh; y++) {
    const ty = dy + y;
    if (ty < 0 || ty >= dst.height) continue;
    const sy = Math.min(src.height - 1, Math.max(0, Math.ceil(((y + 0.5) * src.height) / dh) - 1));
    for (let x = 0; x < dw; x++) {
      const tx = dx + x;
      if (tx < 0 || tx >= dst.width) continue;
      const sx = Math.min(src.width - 1, Math.max(0, Math.ceil(((x + 0.5) * src.width) / dw) - 1));
      over(dst.data, (ty * dst.width + tx) * 4, src.data, (sy * src.width + sx) * 4);
    }
  }
}

/** GIF to strip: composite, then each frame scaled into its slot, frames stacked top to bottom. */
export function gifToStrip(frames: readonly GifFrame[], originalW: number, originalH: number, g: FrameGeometry): RgbaImage {
  const full = compositeGif(frames, originalW, originalH);
  const strip = blankImage(g.frameW, g.frameH * full.length);
  full.forEach((img, i) => {
    drawScaledNearest(strip, img, g.dx, i * g.frameH + g.dy, g.dw, g.dh);
  });
  return strip;
}

/** Frames of the same size stacked vertically with no gap: width x (height * n). */
export function stackFrames(frames: readonly RgbaImage[]): RgbaImage {
  const first = frames[0];
  if (!first) throw new StripError('Aucune frame à empiler.');
  for (const [i, f] of frames.entries()) {
    checkImage(f, `frame ${String(i)}`);
    if (f.width !== first.width || f.height !== first.height) {
      throw new StripError(`frame ${String(i)} : ${String(f.width)}×${String(f.height)} au lieu de ${String(first.width)}×${String(first.height)}.`);
    }
  }
  const out = new Uint8ClampedArray(first.data.length * frames.length);
  frames.forEach((f, i) => { out.set(f.data, i * f.data.length); });
  return { width: first.width, height: first.height * frames.length, data: out };
}
