// Draws the Grades tab's previews on canvases, from the layouts of preview.ts. Pixels go through a
// scratch canvas (putImageData) and are scaled without smoothing, as the old page did.
import type { BadgeImage } from '../../src/rules/ranks/badge';
import { GAME_MARGIN, gameLayout, shadowOf, zoomLayout } from './preview';
import type { PreviewInput } from './view';

const MARKER = '#ffcf66';
const GAP_FILL = 'rgba(255, 112, 112, 0.45)';
const CUT = '#00ffcc';

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Aperçu : contexte 2D indisponible');
  return g;
}

function sourceOf(image: BadgeImage): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = image.width;
  c.height = image.height;
  context(c).putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  return c;
}

export function drawGame(canvas: HTMLCanvasElement, p: PreviewInput, gui: number): void {
  const l = gameLayout(p.image.width, p.nextGui, gui);
  canvas.width = l.canvasWidth;
  canvas.height = l.canvasHeight;
  const g = context(canvas);
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.drawImage(sourceOf(shadowOf(p.image)), GAME_MARGIN + l.shadowOffset, GAME_MARGIN + l.shadowOffset, l.drawWidth, l.drawHeight);
  g.drawImage(sourceOf(p.image), GAME_MARGIN, GAME_MARGIN, l.drawWidth, l.drawHeight);
  g.fillStyle = MARKER;
  g.fillRect(l.markerX, GAME_MARGIN, l.markerWidth, l.drawHeight);
}

export function drawZoom(canvas: HTMLCanvasElement, p: PreviewInput, showCuts: boolean): void {
  const l = zoomLayout(p.image.width, p.gap, p.cuts);
  canvas.width = l.canvasWidth;
  canvas.height = l.canvasHeight;
  const g = context(canvas);
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.drawImage(sourceOf(p.image), 0, 0, l.imageWidth, l.canvasHeight);
  if (l.gapWidth > 0) {
    g.fillStyle = GAP_FILL;
    g.fillRect(l.imageWidth, 0, l.gapWidth, l.canvasHeight);
  }
  if (!showCuts) return;
  g.strokeStyle = CUT;
  g.setLineDash([6, 4]);
  for (const x of l.cutXs) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, l.canvasHeight);
    g.stroke();
  }
}
