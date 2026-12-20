// Unit tests of the texture rules on their own: happy path, edges, errors, hostile input.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { indexZip } from '../../core/zip-read';
import { demoItem, demoItemName } from './demo';
import {
  advanceLoop, applyPreset, autoSelectHeadColors, buildTargetMask, DEFAULT_EFFECTS, DEFAULT_ITEM_NAME, extractPalette, generateFrames, liveFitScale,
  mulberry32, PRESETS, selectAllButOutline, stripBadges, stripDisplayScale,
} from './effects';
import { delayInfo, delayInfoText, forgeMcmeta, framesPerSecond, fromDelays, McmetaError, stringifyCompact, ticksFromDelayMs } from './mcmeta';
import {
  baseName, category, effectiveNameMode, entryFolder, exportProblem, exportProblemText, folderHint, forgeExportNames, gifExportNames, idAfterCategoryChange,
  idProblem, idProblemText, itemNameFromFile, nonSquareWarning, sanitizeId, suggestedId, TextureNameError, textureName,
} from './names';
import { blend, frameLabel, PLAYER_START, PlayerError, playerTick, playerView } from './player';
import { blankImage, checkImage, compositeGif, drawScaledNearest, frameGeometry, gifSummary, gifSummaryText, gifToStrip, stackFrames, StripError, type GifFrame, type RgbaImage } from './strip';
import { NOTHING_TO_VERIFY, pickVerifyFiles, sequenceLabel, validateMcmeta, verdictCounts, verifyPreviewScale, verifySummaryText, withImageStatus } from './validate';
import { pageZip, PageZipError, textureEntryZip } from './zip';

const codes = (r: { messages: readonly { code: string }[] }): string[] => r.messages.map((m) => m.code);
const PUBLIC_LEAK = /\/content|plugins\/|\.java|https?:|github/i;

describe('names', () => {
  it('categories and identifiers', () => {
    expect(category('ores')?.numbered).toBe(false);
    expect(category('items')?.numbered).toBe(true);
    expect(category('__proto__')).toBeNull();
    expect(sanitizeId('Fée Ailes')).toBe('fee_ailes');
    expect(sanitizeId('  --Épée!!  ')).toBe('--epee');
    expect(sanitizeId('')).toBe('');
    expect(idProblem('wings', 'fee_ailes')).toBeNull();
    expect(idProblem('wings', 'fairy-wings.v2')).toBeNull();
    expect(idProblem('wings', 'Fairy Wings')).toEqual({ code: 'invalid-id', id: 'Fairy Wings' });
    expect(idProblem('ores', '')).toEqual({ code: 'missing-host' });
    expect(idProblem('items', '')).toEqual({ code: 'missing-id' });
    expect(idProblem('ores', 'smooth_stone')).toBeNull();
    expect(idProblem('ores', 'ruby')?.code).toBe('unknown-host');
    expect(idProblem('nope', 'x')).toEqual({ code: 'unknown-category', category: 'nope' });
  });

  it('messages never carry server, path or source names', () => {
    const problems = [idProblem('nope', 'x'), idProblem('ores', ''), idProblem('items', ''), idProblem('items', 'A B'), idProblem('ores', 'ruby')];
    for (const p of problems) {
      if (!p) throw new Error('expected a problem');
      expect(idProblemText(p)).not.toMatch(PUBLIC_LEAK);
    }
  });

  it('texture names', () => {
    expect(textureName()).toBe('texture.png');
    expect(textureName('')).toBe('texture.png');
    expect(textureName(3)).toBe('texture_3.png');
    expect(textureName(' 2 ')).toBe('texture_2.png');
    expect(textureName('2.0')).toBe('texture_2.png');
    expect(() => textureName(0)).toThrow(TextureNameError);
    expect(() => textureName(0)).toThrow('entier ≥ 1');
    expect(() => textureName('1.5')).toThrow(TextureNameError);
    expect(() => textureName(Infinity)).toThrow(TextureNameError);
  });

  it('folder hint and entry folder', () => {
    expect(entryFolder('wings', '')).toBe('wings/<id>/');
    expect(folderHint('ores', 'smooth_stone', 'texture.png')).toContain('ores/smooth_stone/texture.png + texture.png.mcmeta');
    expect(folderHint('items', 'x', 'texture_2.png')).toContain('texture_<n>');
  });

  it('export names follow the mode and the category', () => {
    expect(gifExportNames('wings', 'gif', '', 'anim')).toEqual({ png: 'anim_spritesheet.png', mcmeta: 'anim_spritesheet.png.mcmeta', bc: 'texture.png' });
    expect(gifExportNames('wings', 'numbered', '3', 'a')).toEqual({ png: 'texture_3.png', mcmeta: 'texture_3.png.mcmeta', bc: 'texture_3.png' });
    expect(gifExportNames('ores', 'numbered', '3', 'a').bc).toBe('texture.png');
    expect(gifExportNames('wings', 'numbered', '0', 'a')).toEqual({ png: null, mcmeta: null, bc: null });
    expect(forgeExportNames('items', 'item', '', 'pioche_sanguinaire').png).toBe('pioche_sanguinaire.png');
    expect(forgeExportNames('items', 'numbered', '2', 'x').bc).toBe('texture_2.png');
    expect(() => gifExportNames('nope', 'texture', '', 'a')).toThrow(TextureNameError);
    expect(effectiveNameMode('ores', 'numbered')).toBe('texture');
    expect(effectiveNameMode('items', 'numbered')).toBe('numbered');
  });

  it('export problem: identifier first, then the number', () => {
    const bad = gifExportNames('wings', 'numbered', '0', 'a');
    expect(exportProblem('wings', 'A B', bad)?.code).toBe('invalid-id');
    const p = exportProblem('wings', 'ok', bad);
    expect(p).toEqual({ code: 'bad-number' });
    if (p) expect(exportProblemText(p)).toBe('Numéro <n> : entier ≥ 1 attendu.');
    expect(exportProblem('wings', 'ok', gifExportNames('wings', 'texture', '', 'a'))).toBeNull();
  });

  it('file names, suggestions and warnings', () => {
    expect(baseName('a.b.gif')).toBe('a.b');
    expect(baseName('noext')).toBe('noext');
    expect(itemNameFromFile('')).toBe('item_anime');
    expect(itemNameFromFile('Large Item.png')).toBe('Large Item');
    expect(suggestedId('items', 'Large Item', 'old')).toBe('large_item');
    expect(suggestedId('ores', 'Large Item', 'old')).toBe('old');
    expect(idAfterCategoryChange('ores', 'pioche')).toEqual({ id: '', cleared: true });
    expect(idAfterCategoryChange('ores', 'oak_wood')).toEqual({ id: 'oak_wood', cleared: false });
    expect(idAfterCategoryChange('items', 'pioche')).toEqual({ id: 'pioche', cleared: false });
    expect(nonSquareWarning(16, 16)).toBeNull();
    expect(nonSquareWarning(16, 8)).toContain('16×8 non carrée');
  });
});

describe('zip', () => {
  it('writes a readable archive of the entry', () => {
    const { fileName, entries } = textureEntryZip('wings', 'fee_ailes', 'texture.png', new Uint8Array([1, 2]), '{}');
    expect(fileName).toBe('fee_ailes.zip');
    const idx = indexZip(pageZip(entries));
    expect([...idx.keys()]).toEqual(['wings/fee_ailes/texture.png', 'wings/fee_ailes/texture.png.mcmeta']);
    expect(idx.get('wings/fee_ailes/texture.png.mcmeta')?.size).toBe(2);
  });

  it('refuses nothing to zip, unsafe paths and duplicates before writing', () => {
    expect(() => pageZip([])).toThrow(PageZipError);
    expect(() => pageZip([])).toThrow('Rien à mettre');
    for (const name of ['', '/a', 'a\\b', 'a/../b', '..']) expect(() => pageZip([{ name, data: 'x' }])).toThrow('Chemin de fichier invalide');
    expect(() => pageZip([{ name: 'a', data: 'x' }, { name: 'a', data: 'y' }])).toThrow('Fichier en double');
  });

  it('same input, same bytes (no clock read)', () => {
    const e = [{ name: 'a', data: 'x' }];
    expect(pageZip(e)).toEqual(pageZip(e));
  });
});

describe('mcmeta', () => {
  it('ticks from GIF delays', () => {
    expect([0, 10, 20, 30, 40, 50, 70, 80, 100, 1000].map((d) => ticksFromDelayMs(d))).toEqual([1, 1, 1, 1, 1, 1, 1, 2, 2, 20]);
    expect(ticksFromDelayMs(NaN)).toBe(1);
    expect(ticksFromDelayMs(-500)).toBe(1);
  });

  it('constant and varying delays', () => {
    expect(stringifyCompact(fromDelays([50, 50], false))).toBe('{"animation":{"frametime":1}}');
    expect(stringifyCompact(fromDelays([20], false))).toBe('{"animation":{"frametime":1}}');
    expect(stringifyCompact(fromDelays([100, 100, 100], false))).toBe('{"animation":{"frametime":2}}');
    expect(fromDelays([100, 50], true)).toEqual({ animation: { frames: [{ index: 0, time: 2 }, { index: 1, time: 1 }], interpolate: true } });
    expect(fromDelays([100, 200, 30, 80, 100], false).animation.frames?.map((f) => f.time)).toEqual([2, 4, 1, 2, 2]);
    expect(() => fromDelays([], false)).toThrow(McmetaError);
    expect(() => fromDelays([], false)).toThrow('Aucune frame');
  });

  it('every generated mcmeta passes the checker', async () => {
    await fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 2000 }), { minLength: 1, maxLength: 8 }), fc.boolean(), (d, i) => {
      const r = validateMcmeta({ pngName: 'texture.png', mcmetaName: 'texture.png.mcmeta', mcmetaText: stringifyCompact(fromDelays(d, i)), width: 16, height: 16 * d.length });
      expect(r.ok).toBe(true);
    }), { numRuns: 200 });
  });

  it('forge mcmeta, delay line and speed', () => {
    expect(JSON.parse(forgeMcmeta(2, false))).toEqual({ animation: { frametime: 2, interpolate: false } });
    expect(forgeMcmeta(2, false)).toContain('\n  ');
    expect(delayInfo([])).toBeNull();
    const same = delayInfo([100, 100]);
    expect(same).toEqual({ kind: 'same', cs: 10, ticks: 2 });
    if (same) expect(delayInfoText(same)).toBe('Délais du GIF : 10 cs par frame → frametime 2 (100 ms, arrondi au tick de 50 ms).');
    const vary = delayInfo([100, 200]);
    if (vary) expect(delayInfoText(vary)).toBe('Délais variables (10, 20 cs) → frames [{index, time}] en ticks : 2, 4.');
    expect(framesPerSecond(2)).toBe(10);
    expect(framesPerSecond(3)).toBe(6.7);
  });
});

describe('mcmeta checker', () => {
  const base = { pngName: 'texture.png', mcmetaName: 'texture.png.mcmeta', width: 16, height: 64 };

  it('accepts a plain animation and gives the sequence', () => {
    const r = validateMcmeta({ ...base, mcmetaText: '{"animation":{"frametime":2}}' });
    expect(r.ok).toBe(true);
    expect(r.frameCount).toBe(4);
    expect(r.sequence).toEqual([0, 1, 2, 3].map((index) => ({ index, time: 2 })));
    expect(r.animated).toBe(true);
    expect(sequenceLabel(r.sequence ?? [])).toBe('Séquence : 0(2t) → 1(2t) → 2(2t) → 3(2t)');
  });

  it('refuses what the client or the build refuses', () => {
    for (const t of ['{"animation":{"frametime":0}}', '{"animation":{"frametime":"2"}}', '{"animation":{"frames":[0,5]}}', '{"animation":{"frames":[{"time":2}]}}',
      '{"animation":{"frames":[{"index":-1}]}}', '{"animation":{"frames":{"0":1}}}', '{"animation":[]}', '{"animation":{"frametime":2,}', '{"animation":{"interpolate":{}}}']) {
      expect([t, validateMcmeta({ ...base, mcmetaText: t }).ok]).toEqual([t, false]);
    }
    expect(validateMcmeta({ ...base, mcmetaText: '{"animation":{"frametime":2,}' }).messages.map((m) => m.code)).toContain('json-unreadable');
    const two = validateMcmeta({ mcmetaName: 'texture_2.png.mcmeta', mcmetaText: '{"animation":{"frames":[0,7]}}' });
    expect(two.errors).toHaveLength(0);
  });

  it('naming of the pair', () => {
    const meta = '{"animation":{}}';
    const r = (pngName: string, mcmetaName: string, category?: string): string[] => codes(validateMcmeta({ pngName, mcmetaName, mcmetaText: meta, width: 16, height: 32, category }));
    expect(r('epee.png', 'epee.png.mcmeta')).toContain('name-ignored');
    expect(r('textures.png', 'textures.png.mcmeta')).toContain('name-pattern');
    expect(r('texture.png', 'texture_1.png.mcmeta')).toContain('mcmeta-mismatch');
    expect(r('texture_2.png', 'texture_2.png.mcmeta', 'ores')).toContain('name-ore-only');
    expect(r('texture_2.png', 'texture_2.png.mcmeta', 'items')).toContain('items-numbered');
  });

  it('hostile input never throws and never leaks', async () => {
    const hostile = fc.oneof(fc.string({ maxLength: 30 }), fc.jsonValue({ maxDepth: 3 }).map((v) => JSON.stringify(v)),
      fc.constantFrom('{"__proto__":{"animation":{"frametime":1}}}', '{"animation":{"frametime":1e400}}', '{"animation":{"frames":[1e30]}}', '\u0000', '{"animation":{"frames":[' + '0,'.repeat(2000) + '0]}}'));
    await fc.assert(fc.property(hostile, fc.integer({ min: -5, max: 5000 }), fc.integer({ min: -5, max: 5000 }), (t, w, h) => {
      const r = validateMcmeta({ pngName: 'texture.png', mcmetaName: 'texture.png.mcmeta', mcmetaText: t, width: w, height: h });
      for (const m of r.messages) expect(m.text).not.toMatch(PUBLIC_LEAK);
      expect(r.ok).toBe(r.errors.length === 0);
    }), { numRuns: 300 });
    expect(({} as Record<string, unknown>)['animation']).toBeUndefined();
  });

  it('image status, verdict and file picking', () => {
    const r = validateMcmeta({ ...base, mcmetaText: '{"animation":{}}' });
    const bad = withImageStatus(r, { name: 'texture.png', given: true, readable: false });
    expect(bad.messages[0]?.code).toBe('image-unreadable');
    expect(bad.ok).toBe(false);
    expect(bad.sequence).toBeNull();
    expect(withImageStatus(r, { name: undefined, given: false, readable: false }).messages.at(-1)?.code).toBe('add-png');
    expect(withImageStatus(r, { name: 'a', given: true, readable: true })).toBe(r);
    expect(verifySummaryText(verdictCounts([{ level: 'error' }, { level: 'warn' }]))).toContain('1 erreur(s)');
    expect(verifySummaryText({ errors: 0, warnings: 2 })).toContain('2 avertissement(s)');
    expect(verifySummaryText({ errors: 0, warnings: 0 })).toMatch(/^✅/);
    expect(NOTHING_TO_VERIFY).toMatch(/^❌/);
    expect(pickVerifyFiles(['a.txt', 'B.PNG', 'texture.png.mcmeta', 'c.png'])).toEqual({ png: 1, mcmeta: 2 });
    expect(pickVerifyFiles([])).toEqual({ png: -1, mcmeta: -1 });
    expect(verifyPreviewScale(16, 64)).toBe(3);
    expect(verifyPreviewScale(0, 0)).toBe(192);
    expect(verifyPreviewScale(1000, 10)).toBe(1);
  });
});

describe('player', () => {
  const seq = [{ index: 0, time: 2 }, { index: 1, time: 1 }];

  it('interpolated playback, tick by tick', () => {
    let st = PLAYER_START;
    const states: number[][] = [];
    for (let t = 0; t < 5; t++) {
      st = playerTick(seq, st);
      const v = playerView(seq, true, st);
      states.push([v.index, v.next, v.tick, v.d0]);
    }
    expect(states).toEqual([[0, 1, 1, 0.5], [1, 0, 0, 1], [0, 1, 0, 1], [0, 1, 1, 0.5], [1, 0, 0, 1]]);
    expect(frameLabel(playerView(seq, true, { step: 0, tick: 1 }), 2)).toBe('étape 1/2 · frame 0 · tick 1 · mélange 50 % vers 1');
    expect(frameLabel(playerView(seq, false, { step: 0, tick: 1 }), 2)).toBe('étape 1/2 · frame 0 · tick 1');
  });

  it('state is a value: ticking never mutates', () => {
    const st = { step: 0, tick: 0 };
    playerTick(seq, st);
    expect(st).toEqual({ step: 0, tick: 0 });
  });

  it('errors', () => {
    expect(() => playerView([], false, PLAYER_START)).toThrow(PlayerError);
    expect(() => playerTick([], PLAYER_START)).toThrow('Séquence vide.');
    expect(() => playerView(seq, false, { step: 7, tick: 0 })).toThrow(PlayerError);
  });

  it('blend', () => {
    expect([...blend(new Uint8ClampedArray([200, 100, 0, 255]), new Uint8ClampedArray([0, 0, 200, 10]), 0.75)]).toEqual([150, 75, 50, 255]);
    const a = new Uint8ClampedArray([1, 2, 3, 4]);
    expect(blend(a, a, 1)).not.toBe(a);
    expect(() => blend(new Uint8ClampedArray(4), new Uint8ClampedArray(8), 0.5)).toThrow(PlayerError);
    expect(() => blend(new Uint8ClampedArray(3), new Uint8ClampedArray(3), 0.5)).toThrow(PlayerError);
  });
});

describe('strip', () => {
  it('geometry of an 8x4 GIF', () => {
    expect(frameGeometry('', '', 'free', 8, 4)).toEqual({ frameW: 8, frameH: 4, dx: 0, dy: 0, dw: 8, dh: 4 });
    expect(frameGeometry('', '', 'pad', 8, 4)).toEqual({ frameW: 8, frameH: 8, dx: 0, dy: 2, dw: 8, dh: 4 });
    expect(frameGeometry('', '', 'stretch', 8, 4)).toEqual({ frameW: 8, frameH: 8, dx: 0, dy: 0, dw: 8, dh: 8 });
    expect(frameGeometry('16px', '-1', 'free', 8, 4)).toEqual({ frameW: 16, frameH: 4, dx: 0, dy: 0, dw: 16, dh: 4 });
    const s = gifSummary(2, 8, 4, frameGeometry('', '', 'pad', 8, 4));
    expect(gifSummaryText(s)).toBe('2 frame(s) · 8×4 px → sortie 8×16 px');
    expect(s.squareWarning).toBe(false);
    expect(gifSummary(2, 8, 4, frameGeometry('', '', 'free', 8, 4)).squareWarning).toBe(true);
    expect(gifSummary(0, 8, 4, frameGeometry('', '', 'free', 8, 4)).squareWarning).toBe(false);
  });

  const px = (r: number, a = 255): number[] => [r, 0, 0, a];
  const frame = (o: Partial<Omit<GifFrame, 'patch'>> & { patch: number[] }): GifFrame => ({ left: 0, top: 0, width: 1, height: 1, disposalType: 0, delay: 100, ...o, patch: new Uint8ClampedArray(o.patch) });

  it('compositing honours disposal 1, 2 and 3', () => {
    const frames = [
      frame({ width: 2, patch: [...px(10), ...px(20)], disposalType: 1 }),
      frame({ left: 1, patch: px(30), disposalType: 3 }),
      frame({ patch: px(0, 0), disposalType: 2 }),
      frame({ left: 1, patch: px(0, 0) }),
    ];
    const out = compositeGif(frames, 2, 1).map((f) => [f.data[0], f.data[4]]);
    expect(out).toEqual([[10, 20], [10, 30], [10, 20], [0, 20]]);
  });

  it('compositing refuses inconsistent frames and sizes', () => {
    expect(() => compositeGif([], 0, 1)).toThrow(StripError);
    expect(() => compositeGif([frame({ width: 2, patch: px(1) })], 2, 1)).toThrow(StripError);
    expect(compositeGif([frame({ left: -5, top: 9, patch: px(1) })], 2, 1)[0]?.data.every((b) => b === 0)).toBe(true);
  });

  it('a pixel centre that lands exactly on a source pixel edge takes the lower pixel, as the page canvas did', () => {
    // 8 -> 5 px: destination x = 2 samples (2.5 * 8) / 5 = 4.0 exactly. The old page's canvas (drawImage,
    // smoothing off) took source pixel 3 there; Math.floor took 4, so its strips differed from the old page.
    const src: RgbaImage = { width: 8, height: 4, data: new Uint8ClampedArray(8 * 4 * 4) };
    for (let i = 0; i < 32; i++) { src.data[i * 4] = i; src.data[i * 4 + 3] = 255; } // opaque, red = source index (y * 8 + x)
    const dst = blankImage(5, 3);
    drawScaledNearest(dst, src, 0, 0, 5, 3);
    // x: 0.8, 2.4, 4.0, 5.6, 7.2 -> 0, 2, 3, 5, 7 ; y: 0.67, 2.0, 3.33 -> 0, 1, 3
    const sampled = Array.from({ length: 15 }, (_, i) => dst.data[i * 4]);
    expect(sampled).toEqual([0, 2, 3, 5, 7, 8, 10, 11, 13, 15, 24, 26, 27, 29, 31]);
  });

  it('scaling, strip and stacking', () => {
    const src: RgbaImage = { width: 2, height: 1, data: new Uint8ClampedArray([...px(1), ...px(2)]) };
    const dst = blankImage(4, 2);
    drawScaledNearest(dst, src, 0, 0, 4, 2);
    expect([0, 1, 2, 3].map((x) => dst.data[x * 4])).toEqual([1, 1, 2, 2]);
    drawScaledNearest(dst, src, 0, 0, 0, 2);
    const strip = gifToStrip([frame({ width: 2, patch: [...px(1), ...px(2)] }), frame({ patch: px(9) })], 2, 1, frameGeometry('', '', 'pad', 2, 1));
    expect([strip.width, strip.height]).toEqual([2, 4]);
    expect(stackFrames([blankImage(2, 2), blankImage(2, 2)]).height).toBe(4);
    expect(() => stackFrames([])).toThrow(StripError);
    expect(() => stackFrames([blankImage(2, 2), blankImage(2, 3)])).toThrow(StripError);
    expect(() => { checkImage({ width: 2, height: 2, data: new Uint8ClampedArray(3) }, 'x'); }).toThrow(StripError);
    expect(() => { checkImage({ width: 1.5, height: 2, data: new Uint8ClampedArray(12) }, 'x'); }).toThrow(StripError);
  });
});

describe('forge', () => {
  it('demo items', () => {
    for (const k of ['pickaxe', 'sword'] as const) {
      const img = demoItem(k);
      expect([img.width, img.height, img.data.length]).toEqual([32, 32, 4096]);
      expect(img.data.some((b) => b !== 0)).toBe(true);
    }
    expect(demoItemName('pickaxe')).toBe(DEFAULT_ITEM_NAME);
    expect(demoItemName('sword')).toBe('epee_sanguinaire');
  });

  it('palette, selection and mask', () => {
    const img: RgbaImage = { width: 3, height: 1, data: new Uint8ClampedArray([0, 0, 0, 255, 126, 34, 206, 255, 200, 200, 200, 10]) };
    const pal = extractPalette(img);
    expect([...pal.keys()]).toEqual(['#000000', '#7E22CE']);
    expect([...autoSelectHeadColors(pal)]).toEqual(['#7E22CE']);
    expect([...selectAllButOutline(pal)]).toEqual(['#7E22CE']);
    const m = { maskMode: 'color', geoDirection: 'top_right', geoThreshold: 52, geoExcludeDark: true };
    expect([...buildTargetMask(img, m, new Set(['#7E22CE']))]).toEqual([0, 1, 0]);
    expect([...buildTargetMask(img, { ...m, maskMode: 'all' }, new Set())]).toEqual([1, 1, 0]);
    expect([...buildTargetMask(img, { ...m, maskMode: 'other' }, new Set())]).toEqual([0, 0, 0]);
    expect(autoSelectHeadColors(new Map()).size).toBe(0);
  });

  it('frames: count clamped, deterministic, base untouched', () => {
    const img = demoItem('pickaxe');
    const before = new Uint8ClampedArray(img.data);
    const targeted = autoSelectHeadColors(extractPalette(img));
    const a = generateFrames(img, DEFAULT_EFFECTS, targeted);
    const b = generateFrames(img, DEFAULT_EFFECTS, targeted);
    expect(a.frames).toHaveLength(10);
    expect([a.strip.width, a.strip.height]).toEqual([32, 320]);
    expect(a.strip.data).toEqual(b.strip.data);
    expect(img.data).toEqual(before);
    expect(generateFrames(img, { ...DEFAULT_EFFECTS, frameCount: 1 }, targeted).frames).toHaveLength(2);
    expect(generateFrames(img, { ...DEFAULT_EFFECTS, frameCount: 500 }, targeted).frames).toHaveLength(64);
    expect(() => generateFrames({ width: 2, height: 2, data: new Uint8ClampedArray(5) }, DEFAULT_EFFECTS, targeted)).toThrow(StripError);
  });

  it('presets, random draws, display helpers and loop', () => {
    expect(applyPreset(DEFAULT_EFFECTS, 'sanguine_drips').particleMode).toBe('drips');
    expect(applyPreset(DEFAULT_EFFECTS, '__proto__')).toBe(DEFAULT_EFFECTS);
    expect(Object.keys(PRESETS)).toEqual(['glint_sparkles', 'sanguine_drips', 'rising_embers', 'cryo_orbit']);
    const r1 = mulberry32(1337), r2 = mulberry32(1337);
    for (let i = 0; i < 5; i++) {
      const v = r1();
      expect(v).toBe(r2());
      expect(v >= 0 && v < 1).toBe(true);
    }
    expect([stripDisplayScale(32), stripDisplayScale(64), stripDisplayScale(65)]).toEqual([3, 2, 1]);
    expect(liveFitScale(32, 32)).toBe(8);
    expect(liveFitScale(560, 280)).toBe(0.5);
    expect(stripBadges(32, 32, 10)).toEqual({ single: '32×32 px', strip: '32×320 px', summary: '10 frames de 32×32' });
    expect(advanceLoop({ frame: 0, lastTick: 0 }, 50, 2, 10)).toEqual({ frame: 0, lastTick: 0 });
    expect(advanceLoop({ frame: 9, lastTick: 0 }, 120, 2, 10)).toEqual({ frame: 0, lastTick: 100 });
    expect(advanceLoop({ frame: 0, lastTick: 0 }, 500, 2, 10)).toEqual({ frame: 1, lastTick: 500 });
    expect(advanceLoop({ frame: 0, lastTick: 0 }, 500, 2, 0)).toEqual({ frame: 0, lastTick: 0 });
  });
});
