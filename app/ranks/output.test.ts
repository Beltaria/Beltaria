// The Grades tab's files: the rank PNG and the level zip carry exactly the rules' pixels under the old
// page's names, and the send offers the pieces as glyphs/<id>/texture.png, or refuses a bad id.
import * as fc from 'fast-check';
import { unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { extractZipEntry, indexZip } from '../../src/core/zip-read';
import { PIECE_NAMES, type BadgeImage } from '../../src/rules/ranks/badge';
import { applyEdit, INITIAL_FORM, type RankForm } from './form';
import { downloadOf, levelDownload, rankDownload, RANK_FILE_NAME, sendPlan } from './output';
import { viewOf, type LevelView, type RankView } from './view';

/** Inflates a PNG written by the pure encoder (8-bit RGBA, filter 0 on every row) back to its pixels. */
function decodePng(bytes: Uint8Array): BadgeImage {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8, width = 0, height = 0;
  const idat: number[] = [];
  while (p < bytes.length) {
    const len = view.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    const body = bytes.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { width = view.getUint32(p + 8); height = view.getUint32(p + 12); }
    if (type === 'IDAT') idat.push(...body);
    p += 12 + len;
  }
  const raw = unzlibSync(Uint8Array.from(idat));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    expect(raw[y * (width * 4 + 1)]).toBe(0);
    data.set(raw.subarray(y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1)), y * width * 4);
  }
  return { width, height, data };
}

const rank = (edits: Partial<RankForm> = {}): RankView => {
  const v = viewOf({ ...INITIAL_FORM, ...edits, mode: 'rank' });
  if (v.kind !== 'rank') throw new Error('rank view expected');
  return v;
};
const level = (edits: Partial<RankForm> = {}): LevelView => {
  const v = viewOf({ ...INITIAL_FORM, ...edits, mode: 'level' });
  if (v.kind !== 'level') throw new Error('level view expected');
  return v;
};

describe('rank download', () => {
  it('is texture.png holding the drawn pixels, 16 px high', () => {
    const v = rank();
    const d = rankDownload(v);
    expect(d.name).toBe(RANK_FILE_NAME);
    expect(d.name).toBe('texture.png');
    expect(d.type).toBe('image/png');
    const img = decodePng(d.bytes);
    expect([img.width, img.height]).toEqual([v.badge.width, 16]);
    expect(img.data).toEqual(v.badge.image.data);
  });

  it('property: any text and margin give a PNG equal to the rules pixels, named texture.png', async () => {
    await fc.assert(fc.property(fc.string({ maxLength: 40 }), fc.integer({ min: 0, max: 8 }), (text, padX) => {
      const v = rank({ text, settings: { ...INITIAL_FORM.settings, padX } });
      const d = downloadOf(v);
      expect(d.name).toBe('texture.png');
      const img = decodePng(d.bytes);
      expect(img.width).toBe(v.badge.width);
      expect(img.data).toEqual(v.badge.image.data);
    }), { numRuns: 60 });
  });
});

describe('level download', () => {
  it('is <style>.zip with the twelve pieces in order, each the rules pixels', async () => {
    const v = level({ style: 'Or Pâle' });
    expect(v.style).toBe('or_p_le');
    const d = levelDownload(v);
    expect(d.name).toBe('or_p_le.zip');
    expect(d.type).toBe('application/zip');
    const index = indexZip(d.bytes);
    expect([...index.keys()]).toEqual(PIECE_NAMES.map((p) => `or_p_le_${p}/texture.png`));
    for (const [i, entry] of [...index.values()].entries()) {
      const img = decodePng(await extractZipEntry(d.bytes, entry));
      const piece = v.level.pieces[i];
      expect(img.width).toBe(piece?.width);
      expect(img.height).toBe(16);
      expect(img.width).toBeLessThanOrEqual(8);
      expect(img.width % 2).toBe(0);
      expect(img.data).toEqual(piece?.image.data);
    }
  });

  it('property: whatever the typed style, the archive name and every entry stay one safe folder deep', async () => {
    await fc.assert(fc.property(fc.string({ maxLength: 24 }), (style) => {
      const d = levelDownload(level({ style }));
      expect(d.name).toMatch(/^[a-z0-9_]+\.zip$/);
      for (const name of indexZip(d.bytes).keys()) expect(name).toMatch(/^[a-z0-9_]+_(left|right|\d)\/texture\.png$/);
    }), { numRuns: 60 });
  });
});

describe('send to the Icônes tab', () => {
  it('a rank offers glyphs/<id>/texture.png with the PNG bytes', async () => {
    const plan = sendPlan(rank({ rankId: 'vip' }));
    if ('problem' in plan) throw new Error(plan.problem);
    expect(plan.paths).toEqual(['glyphs/vip/texture.png']);
    expect(plan.files.map((f) => f.name)).toEqual(['texture.png']);
    expect(await plan.files[0]?.read()).toEqual(rankDownload(rank({ rankId: 'vip' })).bytes);
  });

  it('the id is derived from the text when none is typed', () => {
    const plan = sendPlan(rank({ text: 'Fondateur supreme' }));
    expect('paths' in plan && plan.paths).toEqual(['glyphs/fondateur_supreme/texture.png']);
  });

  it('a level offers its twelve pieces as <style>_<piece>', async () => {
    const v = level({ style: 'or' });
    const plan = sendPlan(v);
    if ('problem' in plan) throw new Error(plan.problem);
    expect(plan.paths).toEqual(PIECE_NAMES.map((p) => `glyphs/or_${p}/texture.png`));
    const zip = levelDownload(v).bytes;
    const entries = [...indexZip(zip).values()];
    for (const [i, f] of plan.files.entries()) {
      const entry = entries[i];
      if (!entry) throw new Error('entry ' + String(i));
      expect(await f.read()).toEqual(await extractZipEntry(zip, entry));
    }
  });

  it('refuses an id the pack refuses, and a raw_ style', () => {
    for (const rankId of ['Bad Id', 'raw_x', '<b>x']) {
      expect(sendPlan(rank({ rankId })), rankId).toMatchObject({ problem: expect.stringContaining('Envoi impossible') as unknown });
    }
    expect(sendPlan(level({ style: 'raw_or' }))).toMatchObject({ problem: expect.stringContaining('raw_') as unknown });
  });

  // Old page defect closed at the screen boundary: '.' and '..' pass the pack's id pattern, so the old
  // page named glyphs/../texture.png as the place to save the badge (a special folder).
  it('refuses an id made only of dots, which would name a special folder', () => {
    for (const rankId of ['.', '..', '...']) {
      const plan = sendPlan(rank({ rankId }));
      expect(plan, rankId).toMatchObject({ problem: expect.stringContaining('dossier spécial') as unknown });
    }
  });

  it('property: every path offered is glyphs/<one safe segment>/texture.png', async () => {
    await fc.assert(fc.property(fc.string({ maxLength: 40 }), fc.string({ maxLength: 40 }), (text, rankId) => {
      const plan = sendPlan(rank({ text, rankId }));
      if ('problem' in plan) return;
      for (const p of plan.paths) {
        expect(p).toMatch(/^glyphs\/[a-z0-9_.-]+\/texture\.png$/);
        expect(p).not.toMatch(/^glyphs\/\.+\//);
      }
    }), { numRuns: 200 });
  });

  it('a form reached through edits sends what it shows', () => {
    let form = applyEdit(INITIAL_FORM, { kind: 'preset', value: 'Empereur' });
    form = applyEdit(form, { kind: 'text', field: 'rankId', value: 'empereur' });
    const plan = sendPlan(viewOf(form));
    expect('paths' in plan && plan.paths).toEqual(['glyphs/empereur/texture.png']);
  });
});
