// The geometry of the Grades tab's two previews, as the old page drew them. Pure numbers and pixels;
// the canvas drawing lives in draw.ts.
//
// In the text: the badge 8 interface px high at the chosen scale, the client's text shadow (the same
// image at a quarter of its brightness, one interface px right and down) under it, and a marker where
// the client puts the next character. Enlarged: the image x8, the hole the client leaves after a too
// wide last cell, and (optionally) the cuts between cells or pieces.
import type { BadgeImage } from '../../src/rules/ranks/badge';
import { HEIGHT } from '../../src/rules/ranks/geometry';

/** Margin around the badge on the in-game canvas, in screen px. */
export const GAME_MARGIN = 8;
export const ZOOM = 8;

export interface GameLayout {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  /** The badge's drawn size on screen. */
  readonly drawWidth: number;
  readonly drawHeight: number;
  /** The shadow's offset from the badge: one interface px. */
  readonly shadowOffset: number;
  readonly markerX: number;
  readonly markerWidth: number;
}

/** `nextGui`: interface px from the badge's start to the next character; `gui`: interface scale. */
export function gameLayout(width: number, nextGui: number, gui: number): GameLayout {
  const unit = (gui * 8) / HEIGHT;
  const drawWidth = Math.round(width * unit);
  const drawHeight = 8 * gui;
  const next = gui * nextGui;
  return {
    canvasWidth: Math.max(drawWidth + gui, next + gui) + 2 * GAME_MARGIN,
    canvasHeight: drawHeight + gui + 2 * GAME_MARGIN,
    drawWidth, drawHeight, shadowOffset: gui,
    markerX: GAME_MARGIN + next, markerWidth: Math.max(1, gui / 2),
  };
}

export interface ZoomLayout {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly imageWidth: number;
  /** The hole after the badge, in screen px (0: none). */
  readonly gapWidth: number;
  /** Screen x of each cut line (the old page's half-pixel offset for a crisp 1 px line). */
  readonly cutXs: readonly number[];
}

export function zoomLayout(width: number, gap: number, cuts: readonly number[]): ZoomLayout {
  const g = Math.max(0, gap);
  return {
    canvasWidth: (width + g) * ZOOM, canvasHeight: HEIGHT * ZOOM, imageWidth: width * ZOOM, gapWidth: g * ZOOM,
    cutXs: cuts.map((x) => x * ZOOM + 0.5),
  };
}

/** The client's text shadow of an image: each colour channel shifted right by 2, alpha kept. */
export function shadowOf(image: BadgeImage): BadgeImage {
  const data = new Uint8ClampedArray(image.data);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (data[i] ?? 0) >> 2;
    data[i + 1] = (data[i + 1] ?? 0) >> 2;
    data[i + 2] = (data[i + 2] ?? 0) >> 2;
  }
  return Object.freeze({ width: image.width, height: image.height, data });
}
