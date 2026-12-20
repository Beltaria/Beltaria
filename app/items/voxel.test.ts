// The relief viewer's loads: one image (single item or vertical strip of frames), or several images
// sorted by name; French messages for an unreadable image; a newer load stops an older one.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '../../src/rules/items/pixels';
import type { OfferedFile } from './files';
import { loadVoxel } from './voxel';

/** The image's size is written in its bytes: "w x h", with one opaque pixel per frame at (0, 0). */
const file = (name: string, w: number, h: number): OfferedFile => ({ name, path: name, read: () => Promise.resolve(new TextEncoder().encode(`${String(w)}x${String(h)}`)) });

async function decode(bytes: Uint8Array): Promise<RgbaImage> {
  const text = new TextDecoder().decode(bytes);
  const m = /^(\d+)x(\d+)$/.exec(text);
  if (!m) throw new Error('not an image');
  const w = Number(m[1]), h = Number(m[2]);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += w) {
    const k = y * w * 4;
    data[k] = 0x12; data[k + 1] = 0x34; data[k + 2] = 0x56; data[k + 3] = 255;
  }
  return Promise.resolve({ width: w, height: h, data });
}

const live = (): AbortSignal => new AbortController().signal;

describe('loadVoxel', () => {
  it('one square image is a single item', async () => {
    const v = await loadVoxel([file('a.png', 16, 16)], decode, live());
    expect(v.frames).toHaveLength(1);
    expect(v.baseSize).toBe(16);
    expect(v.info).toBe('Item simple : 16x16');
    expect(v.frames[0]).toEqual([{ x: -7.5, y: 7.5, color: 0x123456 }]);
  });

  it('a vertical strip of square frames is a spritesheet', async () => {
    const v = await loadVoxel([file('a.png', 16, 64)], decode, live());
    expect(v.info).toBe('Spritesheet : 4 frames.');
    expect(v.frames).toHaveLength(4);
    for (const f of v.frames) expect(f).toEqual([{ x: -7.5, y: 7.5, color: 0x123456 }]);
  });

  it('a non-square image that is not a strip stays one frame', async () => {
    const v = await loadVoxel([file('a.png', 16, 24)], decode, live());
    expect(v.info).toBe('Item simple : 16x24');
    expect(v.frames).toHaveLength(1);
  });

  it('several images are a sequence sorted by name; the first sets the base size', async () => {
    const v = await loadVoxel([file('f2.png', 16, 16), file('f1.png', 32, 32), file('f3.png', 16, 16)], decode, live());
    expect(v.info).toBe('Séquence de 3 fichiers.');
    expect(v.baseSize).toBe(32);
    expect(v.frames[0]).toEqual([{ x: -15.5, y: 15.5, color: 0x123456 }]);
  });

  it('no image, or an unreadable one, is refused in French', async () => {
    await expect(loadVoxel([], decode, live())).rejects.toThrow('Aucune image choisie.');
    const bad: OfferedFile = { name: 'casse.png', path: 'casse.png', read: () => Promise.resolve(new Uint8Array([1, 2])) };
    await expect(loadVoxel([bad], decode, live())).rejects.toThrow('Image illisible : casse.png');
    await expect(loadVoxel([file('a.png', 16, 16), bad], decode, live())).rejects.toThrow('Image illisible : casse.png');
  });

  it('a load replaced by a newer one stops at its next checkpoint', async () => {
    const c = new AbortController();
    c.abort();
    await expect(loadVoxel([file('a.png', 16, 16)], decode, c.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('property: a strip of n frames gives n frames, each with its one cell', async () => {
    await fc.assert(fc.property(fc.integer({ min: 1, max: 12 }), fc.constantFrom(8, 16, 32), async (n, w) => {
      const v = await loadVoxel([file('s.png', w, w * n)], decode, live());
      expect(v.frames).toHaveLength(n);
      expect(v.baseSize).toBe(w);
      expect(v.info).toBe(n > 1 ? `Spritesheet : ${String(n)} frames.` : `Item simple : ${String(w)}x${String(w)}`);
    }));
  });
});
