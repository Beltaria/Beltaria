// The screen's French wording, computed from the rules' results: labels, notes, preview texts, forms and costs.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assemble, type AssembleInput, type Assembly } from '../../src/rules/glyphs/assemble';
import type { RgbaImage } from '../../src/rules/glyphs/atlas';
import { PIECES } from '../../src/rules/glyphs/level-checks';
import { NAMETAG_PREFIX_MAX } from '../../src/rules/glyphs/placeholders';
import { iconWarnings, selectSubject, subjects } from '../../src/rules/glyphs/report';
import { demoImages } from './demo';
import { EMPTY_WORKSPACE, type Workspace } from './workspace';
import {
  cellsLabel, charLabel, charsStateLine, FONT_BUILDER_NOTE, filesLines, INPUT_NOTE, ITEMS_NOTE, notesFor, previewNotes,
  reportLines, subjectLabel, subjectTexts, tagInfo, useBlock, warningLine,
} from './wording';

function band(w: number, h: number, from: number, to: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = from; x <= to; x++) data[(y * w + x) * 4 + 3] = 255;
  return { width: w, height: h, data };
}
const solid = (w: number, h: number) => band(w, h, 0, w - 1);

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('expected a value');
  return value;
}

function run(images: Record<string, RgbaImage | null>, extra: Partial<AssembleInput> = {}): Assembly {
  const folders = Object.entries(images).map(([id, image]) => ({ id, hasTexture: image !== null, image, unreadable: null }));
  return assemble({ folders, packJson: null, charsJson: null, assetPaths: [], vanillaSizes: null, ...extra });
}

function subjectOf(result: Assembly, key: string) {
  const list = subjects(result, [...result.glyphs.keys()]);
  return list.find((s) => s.key === key);
}

describe('wording: icon chips', () => {
  it('names one character, or the first and last with an en dash', () => {
    const r = run({ vip: solid(16, 16), admin: band(48, 16, 1, 47) });
    expect(charLabel(must(r.glyphs.get('admin')))).toBe('U+F900\u2013U+F902');
    expect(charLabel(must(r.glyphs.get('vip')))).toBe('U+F903');
    expect(cellsLabel(1)).toBe('1 case');
    expect(cellsLabel(3)).toBe('3 cases');
  });

  it('turns every warning of the rules into one French line', () => {
    const odd = iconWarnings(band(7, 16, 0, 6), true).warnings;
    expect(odd.map((w) => warningLine(w).text).join(' ')).toContain('largeur impaire');
    const gap = iconWarnings(solid(25, 16), false).warnings;
    expect(gap.map((w) => warningLine(w).text).join(' ')).toContain('Dernière case large de 9 px');
    const margins = iconWarnings(band(20, 16, 2, 17), false).warnings;
    expect(margins.map((w) => warningLine(w).text)).toEqual(['Marges transparentes retirées par BeltariaContent : 2 px à gauche, 2 px à droite.']);
  });

  it('keeps the builder text verbatim beside a friendly reading', () => {
    const r = run({ neuf: solid(51, 9) });
    const lines = notesFor(r, 'neuf');
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      expect(l.text.length).toBeGreaterThan(0);
      if (l.raw !== undefined) expect(r.notes.map((n) => n.text)).toContain(l.raw);
    }
    expect(lines.map((l) => l.raw ?? l.text).join(' ')).toContain('glyphs/neuf : image haute de 9');
  });
});

describe('wording: preview texts and forms', () => {
  it('gives the glyph forms with their costs, the raw tag prefix and the notes', () => {
    const r = run({ admin: band(48, 16, 1, 47) });
    const s = subjectOf(r, 'g:admin');
    const block = must(useBlock(r, s, '475'));
    expect(block.rows.map((x) => x.form)).toEqual(['%beltariacontent_glyph_admin%', '%beltariacontent_glyph_raw_admin%', '\\uF900\\uFAFF\\uFAFE\\uF901\\uFAFF\\uFAFE\\uF902']);
    expect(block.rows.map((x) => x.cost)).toEqual(['9', '7', '7']);
    expect(block.snippets.join('\n')).toContain('tagprefix: "%beltariacontent_glyph_raw_admin% &c"');
    expect(block.notes.map((n) => n.text)).toEqual(expect.arrayContaining([ITEMS_NOTE, INPUT_NOTE]));
    const texts = must(subjectTexts(r, s, '475'));
    expect(tagInfo(texts)).toMatchObject({ length: 10, over: false });
  });

  it('gives the level form and cost, and says when PlaceholderAPI leaves it as is', () => {
    const images: Record<string, RgbaImage> = {};
    for (const p of PIECES) images['or_' + p] = band(p === 'left' || p === 'right' ? 4 : 8, 16, 0, 3);
    const r = run(images);
    const s = subjectOf(r, 'l:or');
    expect(s && subjectLabel(s)).toBe('badge or');
    const block = must(useBlock(r, s, '475'));
    expect(block.rows[0]).toMatchObject({ form: '%beltariacontent_level_or_475%', cost: '15' });
    expect(tagInfo(must(subjectTexts(r, s, '475'))).length).toBe(15);
    expect(previewNotes(subjectTexts(r, s, '12k'), false)[0]).toContain('laisse le placeholder tel quel');
    expect(must(useBlock(r, s, '12k')).rows[0]?.cost).toBe('—');
  });

  it('flags a tag prefix over the 1.8 limit (property: over exactly when longer than the limit)', async () => {
    await fc.assert(fc.property(fc.string({ maxLength: 40 }), (prefix) => {
      const info = tagInfo({ kind: 'level', alone: '', chat: [], tab: '', tagPrefix: prefix, tagName: '', board: [], lore: [], resolved: true, level: '1', id: 'x' });
      return info.over === (prefix.length > NAMETAG_PREFIX_MAX) && info.length === prefix.length;
    }));
  });

  it('has nothing to show without a subject', () => {
    const r = run({});
    expect(selectSubject(subjects(r, []), '')).toBe('');
    expect(subjectTexts(r, undefined, '1')).toBeNull();
    expect(useBlock(r, undefined, '1')).toBeNull();
    expect(previewNotes(null, false)[0]).toContain('Ajoutez une icône valide');
  });
});

describe('wording: files, report and memory file', () => {
  it('says what the prediction rests on', () => {
    const ws: Workspace = { ...EMPTY_WORKSPACE, ignored: 2 };
    const text = filesLines(ws).map((l) => l.text);
    expect(text[0]).toBe('Icônes : aucune');
    expect(text.join('\n')).toContain('chars.json : absent');
    expect(text.join('\n')).toContain('2 fichier(s) ignoré(s)');
  });

  it('reads a collision and keeps the builder sentence', () => {
    const r = run({ vip: solid(16, 16) }, { assetPaths: ['assets/minecraft/font/glyph_sizes.bin'] });
    const lines = reportLines(r, true);
    expect(lines[0]?.tone).toBe('error');
    expect(lines[0]?.raw).toContain('Chemin deja present dans le pack : assets/minecraft/font/glyph_sizes.bin');
    expect(reportLines(run({}), false)[0]?.text).toContain('Aucune icône');
  });

  it('names each state of the memory file', () => {
    expect(charsStateLine(run({})).text).toContain('Rien à écrire');
    expect(charsStateLine(run({ vip: solid(16, 16) })).text).toContain('premier assemblage');
    const changed = run({ vip: solid(16, 16), admin: solid(16, 16) }, { charsJson: '{ "vip": { "char": "F900", "cells": 1 } }' });
    expect(charsStateLine(changed).text).toContain('BeltariaContent le réécrirait');
    const same = run({ vip: solid(16, 16) }, { charsJson: '{\n  "vip": { "char": "F900", "cells": 1 }\n}\n' });
    expect(charsStateLine(same).text).toContain('ne le réécrirait pas');
    expect(charsStateLine(run({ vip: solid(16, 16) }, { charsJson: '{' })).tone).toBe('error');
  });

  it('never names a server command or a server path', () => {
    for (const text of [FONT_BUILDER_NOTE, ITEMS_NOTE, INPUT_NOTE]) {
      expect(text).not.toContain('/content');
      expect(text).not.toContain('plugins/');
    }
    expect(FONT_BUILDER_NOTE).toContain('glyph_sizes.bin');
  });
});

describe('demo set', () => {
  it('paints 14 icons that the rules accept, the "or" badge complete', () => {
    const images = demoImages();
    expect(images).toHaveLength(14);
    const r = run(Object.fromEntries(images.map((d) => [d.path.split('/')[1] ?? '', d.image])));
    expect(r.glyphs.size).toBe(14);
    expect(charLabel(must(r.glyphs.get('admin')))).toBe('U+F900\u2013U+F902');
    expect(must(useBlock(r, subjectOf(r, 'l:or'), '475')).notes[0]?.text).toContain('Style complet');
  });
});
