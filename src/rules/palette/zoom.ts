// Display zoom of the palette page's three canvases. The canvas always keeps the image's native
// size; only its CSS size changes. A zoom of null means "Auto" (fit the scroll area).

/** CSS scale of a canvas: the zoom when it is a positive number, else the fit (whole steps above 1). */
export function displayScale(width: number, height: number, zoom: number | null, boxWidth: number, boxHeight: number): number {
  if (typeof zoom === 'number' && zoom > 0) return zoom;
  const availW = Math.max(60, boxWidth - 32);
  const availH = Math.max(60, boxHeight - 32);
  const fit = Math.min(availW / width, availH / height);
  return fit >= 1 ? Math.max(1, Math.floor(fit)) : fit;
}

/** CSS size in px of the canvas for a scale (never below 1 px). */
export function cssSize(width: number, height: number, scale: number): { width: number; height: number } {
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * The scale the zoom buttons start from: the zoom if set, else the displayed scale measured from
 * the canvas (CSS width / native width, 2 decimals), else 4.
 */
export function currentScale(zoom: number | null, canvasWidth: number, clientWidth: number): number {
  if (typeof zoom === 'number') return zoom;
  return canvasWidth > 0 && clientWidth > 0 ? Math.round((clientWidth / canvasWidth) * 100) / 100 : 4;
}

/** "+": half steps below 2, then whole steps of 2, capped at 32. */
export function zoomIn(cur: number): number {
  return Math.min(32, cur < 2 ? cur + 0.5 : Math.round(cur + 2));
}

/** "-": half steps up to 2, then steps of 2; never below 0.5 (or below the current scale if smaller). */
export function zoomOut(cur: number): number {
  return Math.max(Math.min(0.5, cur), cur <= 2 ? cur - 0.5 : Math.round(cur - 2));
}

/** The zoom label: "Auto" or the scale followed by x. */
export function zoomLabel(zoom: number | null): string {
  return zoom === null ? 'Auto' : `${String(zoom)}x`;
}
