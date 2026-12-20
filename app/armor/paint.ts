// Canvas side of the armour preview: paints the mannequin, the worn layers and the enchantment glow onto
// the 64x64 skin exactly as the old preview's 2D pass does (same rectangles, same order, smoothing off),
// and the flat front and back views read from that skin.
import type { Pixels } from '../../src/rules/fusion/palette';
import { LAYER1_BLITS, LAYER2_BLITS, MANNEQUIN, skinScale, type Blit, type ViewPart } from './skin';

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canevas 2D indisponible dans ce navigateur');
  return ctx;
}

/** A canvas holding `image` as is. */
export function pixelsCanvas(image: Pixels): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  context(canvas).putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  return canvas;
}

function drawBlit(ctx: CanvasRenderingContext2D, layer: HTMLCanvasElement, b: Blit): void {
  const s = layer.width / 64;
  if (!b.flip) {
    ctx.drawImage(layer, b.sx * s, b.sy * s, b.sw * s, b.sh * s, b.dx, b.dy, b.dw, b.dh);
    return;
  }
  ctx.save();
  ctx.translate(b.dx + b.dw, b.dy);
  ctx.scale(-1, 1);
  ctx.drawImage(layer, b.sx * s, b.sy * s, b.sw * s, b.sh * s, 0, 0, b.dw, b.dh);
  ctx.restore();
}

function prepare(canvas: HTMLCanvasElement, scale: number): CanvasRenderingContext2D {
  canvas.width = canvas.height = 64 * scale;
  const ctx = context(canvas);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingEnabled = false;
  return ctx;
}

function paintGlow(ctx: CanvasRenderingContext2D, wave: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(110, 30, 200, 0.45)';
  ctx.fillRect(0, 0, 64, 64);
  ctx.translate(wave - 64, wave - 64);
  const grad = ctx.createLinearGradient(0, 0, 128, 128);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
  grad.addColorStop(0.4, 'rgba(255, 255, 255, 0)');
  grad.addColorStop(0.5, 'rgba(220, 180, 255, 0.8)');
  grad.addColorStop(0.6, 'rgba(255, 255, 255, 0)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  ctx.restore();
}

/**
 * Paints the dressed mannequin into `skin` (resized to 64 x the largest layer scale). `wave` is the glow
 * position, or null without the enchantment.
 */
export function paintSkin(skin: HTMLCanvasElement, layer1: Pixels | null, layer2: Pixels | null, wave: number | null): void {
  const l1 = layer1 ? pixelsCanvas(layer1) : null;
  const l2 = layer2 ? pixelsCanvas(layer2) : null;
  const scale = skinScale([l1, l2].filter((c): c is HTMLCanvasElement => c !== null).map((c) => c.width));
  const armor = document.createElement('canvas');
  const actx = prepare(armor, scale);
  const ctx = prepare(skin, scale);
  ctx.clearRect(0, 0, 64, 64);
  for (const r of MANNEQUIN) {
    ctx.fillStyle = r.color;
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }
  if (l2) for (const b of LAYER2_BLITS) drawBlit(actx, l2, b);
  if (l1) for (const b of LAYER1_BLITS) drawBlit(actx, l1, b);
  if (wave !== null && (l1 || l2)) paintGlow(actx, wave);
  ctx.drawImage(armor, 0, 0, 64, 64);
}

/** One flat view (16x32 skin units) read from the painted skin. */
export function paintView(target: HTMLCanvasElement, skin: HTMLCanvasElement, parts: readonly ViewPart[]): void {
  const s = skin.width / 64;
  target.width = 16 * s;
  target.height = 32 * s;
  const ctx = context(target);
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, target.width, target.height);
  for (const p of parts) ctx.drawImage(skin, p.sx * s, p.sy * s, p.w * s, p.h * s, p.dx * s, p.dy * s, p.w * s, p.h * s);
}
