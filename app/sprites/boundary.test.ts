import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { forgeExportNames, gifExportNames, ID_RE } from '../../src/rules/textures/names';
import { forgeMcmeta, fromDelays, stringifyCompact } from '../../src/rules/textures/mcmeta';
import {
  dotsIdProblem,
  entryProblemText,
  fileSizeProblem,
  imageSizeProblem,
  LIMITS,
  mcmetaText,
  McmetaWriteError,
  pngSize,
  stripSizeProblem,
} from './boundary';

const names = gifExportNames('items', 'texture', '', 'anim');

describe('entryProblemText', () => {
  it('refuses an id made only of dots before it names a folder or a zip entry (old page: items/./texture.png)', () => {
    for (const id of ['.', '..', '...']) {
      expect(ID_RE.test(id)).toBe(true); // the rules accept it: the boundary must refuse it
      expect(entryProblemText('items', id, names)).toContain('dossier spécial (items/' + id + '/)');
      expect(entryProblemText('wings', id, forgeExportNames('wings', 'item', '', 'x'))).toContain('wings/' + id + '/');
    }
  });

  it('keeps the rules for everything else', () => {
    expect(entryProblemText('items', 'a.b', names)).toBeNull();
    expect(entryProblemText('items', '.a', names)).toBeNull();
    expect(entryProblemText('items', 'Fairy Wings', names)).toContain('identifiant invalide');
    expect(entryProblemText('ores', 'stone', names)).toContain('aucun bloc hôte');
    expect(entryProblemText('items', 'ok', gifExportNames('items', 'numbered', '0', 'a'))).toContain('entier ≥ 1');
  });

  it('never lets an accepted id be "." or ".." or contain a slash', async () => {
    await fc.assert(fc.property(fc.stringMatching(/^[a-z0-9_./\\-]{0,6}$/), (id) => {
      if (entryProblemText('items', id, names) !== null) return true;
      return id !== '' && !/^\.+$/.test(id) && !id.includes('/') && !id.includes('\\');
    }));
  });

  it('dotsIdProblem ignores empty and mixed ids', () => {
    expect(dotsIdProblem('items', '')).toBeNull();
    expect(dotsIdProblem('items', 'a.')).toBeNull();
  });
});

describe('sizes', () => {
  it('reads PNG header sizes and refuses other bytes', () => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0, 0, 0, 0, 64]);
    expect(pngSize(png)).toEqual({ width: 256, height: 64 });
    expect(pngSize(png.subarray(0, 20))).toBeNull();
    expect(pngSize(new TextEncoder().encode('GIF89a------------------'))).toBeNull();
  });

  it('bounds files, images and strips with a French message', () => {
    expect(fileSizeProblem('a.gif', LIMITS.maxFileBytes)).toBeNull();
    expect(fileSizeProblem('a.gif', LIMITS.maxFileBytes + 1)).toContain('au plus 32 Mo');
    expect(imageSizeProblem('i.png', 512, 512, 512)).toBeNull();
    expect(imageSizeProblem('i.png', 513, 1, 512)).toContain('513×1 px, au plus 512 px de côté');
    expect(imageSizeProblem('i.png', 5000, 5000, 16384, 1000)).toContain('1000 pixels');
    expect(stripSizeProblem(16, 16 * 512)).toBeNull();
    expect(stripSizeProblem(4096, 8192)).toBe('Erreur : SpriteSheet trop grand (4096x8192 px). Réduisez la taille.');
    expect(stripSizeProblem(1, 20000)).not.toBeNull();
  });
});

describe('mcmetaText', () => {
  it('writes the same text as the old pages', async () => {
    await fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 100000 }), { minLength: 1, maxLength: 20 }), fc.boolean(), (delays, i) => {
      const o = fromDelays(delays, i);
      return mcmetaText(o, false) === stringifyCompact(o);
    }));
    expect(mcmetaText({ animation: { frametime: 3, interpolate: true } }, true)).toBe(forgeMcmeta(3, true));
  });

  it('never writes a non-finite number', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(() => mcmetaText({ animation: { frametime: bad, interpolate: false } }, true)).toThrow(McmetaWriteError);
      expect(() => mcmetaText({ animation: { frames: [{ index: 0, time: bad }] } }, false)).toThrow(/frames\.0\.time/);
    }
    // A NaN GIF delay (frame without control block) still gives a finite frametime.
    expect(mcmetaText(fromDelays([NaN, NaN], false), false)).toBe('{"animation":{"frametime":1}}');
  });
});
