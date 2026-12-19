// The previews' geometry: the old page's canvas sizes, hole and marker; the shadow's pixels.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { advanceOf } from '../../src/rules/ranks/geometry';
import { gameLayout, shadowOf, zoomLayout } from './preview';

describe('gameLayout', () => {
  it('"A" (12 px, advance 9) at scale 3: 9*3+3+16 wide', () => {
    const l = gameLayout(12, advanceOf(12).gui, 3);
    expect(l.canvasWidth).toBe(9 * 3 + 3 + 16);
    expect(l.canvasHeight).toBe(8 * 3 + 3 + 16);
    expect(l.drawWidth).toBe(18);
    expect(l.markerX).toBe(8 + 27);
    expect(l.markerWidth).toBe(1.5);
  });

  it('property: the canvas holds the badge, its shadow and the marker', async () => {
    await fc.assert(fc.property(fc.integer({ min: 1, max: 512 }), fc.constantFrom(2, 3, 4), (w, gui) => {
      const l = gameLayout(w, advanceOf(w).gui, gui);
      expect(l.canvasWidth).toBeGreaterThanOrEqual(8 + l.drawWidth + gui);
      expect(l.canvasWidth).toBeGreaterThanOrEqual(l.markerX + gui);
      expect(l.canvasHeight).toBe(8 * gui + gui + 16);
      expect(l.markerWidth).toBe(Math.max(1, gui / 2));
    }));
  });
});

describe('zoomLayout', () => {
  it('x8 with the hole after the badge, cuts on half pixels', () => {
    expect(zoomLayout(12, 4, [])).toEqual({ canvasWidth: 128, canvasHeight: 128, imageWidth: 96, gapWidth: 32, cutXs: [] });
    expect(zoomLayout(40, 0, [16, 32]).cutXs).toEqual([128.5, 256.5]);
  });
});

describe('shadowOf', () => {
  it('quarters every colour channel and keeps alpha, without touching the source', () => {
    const src = { width: 2, height: 1, data: new Uint8ClampedArray([255, 128, 7, 200, 3, 4, 5, 0]) };
    const s = shadowOf(src);
    expect([...s.data]).toEqual([63, 32, 1, 200, 0, 1, 1, 0]);
    expect([...src.data]).toEqual([255, 128, 7, 200, 3, 4, 5, 0]);
  });
});
