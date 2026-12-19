/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- the oracle is untyped legacy JavaScript */
// Differential tests: the texture rules against the two legacy texture pages, run as is
// (testing/legacy-textures). Inputs: the Playwright spec's cases, then generated ones.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { classifyColorFamilyForAnimation, clamp, hexToRgb, rgbToHex, rgbToHsl } from '../../core/colour';
import { dosTimestampFromDate } from '../../core/zip-write';
import { FakeImageData, legacyForge, legacyForgeNames, legacyGif, legacyGifScreen, type Legacy } from '../testing/legacy-textures';
import { frameGeometry } from './strip';
import { demoItem } from './demo';
import {
  applyPreset, autoSelectHeadColors, buildTargetMask, DEFAULT_EFFECTS, extractPalette, generateFrames, mulberry32, PRESETS,
  type EffectSettings,
} from './effects';
import { fromDelays, stringifyCompact, ticksFromDelayMs } from './mcmeta';
import { CATEGORIES, category, folderHint, forgeExportNames, gifExportNames, ID_RE, idProblem, idProblemText, ORE_HOSTS, sanitizeId, textureName } from './names';
import { blend, PLAYER_START, playerTick, playerView, type PlayerState } from './player';
import type { RgbaImage } from './strip';
import { validateMcmeta, type McmetaInput } from './validate';
import { pageZip } from './zip';

const RUNS = { numRuns: 300 };
const gif = legacyGif();
const forge = legacyForge();
const copies: [string, Legacy][] = [['gif', gif.BcTex], ['forge', forge.BcTex]];

/** The legacy text without its source citations, which the public port does not carry. */
const unref = (t: string | null): string | null => (t === null ? null : t.replace(/ \([A-Za-z]+\.java:[^)]*\)/g, ''));

function caught(fn: () => unknown): { ok: unknown } | { message: string } {
  try {
    return { ok: fn() };
  } catch (e) {
    return { message: (e as Error).message };
  }
}

const catArb = fc.oneof(fc.constantFrom(...CATEGORIES.map((c) => c.id), '', 'ITEMS', 'item', '__proto__', 'toString'), fc.string({ maxLength: 6 }));
const idArb = fc.oneof(
  fc.constantFrom(...ORE_HOSTS, '', 'fee_ailes', 'Fairy Wings', 'fairy-wings.v2', 'a/b', '..', 'é', ' x '),
  fc.string({ unit: fc.constantFrom(...'abz09_.-A /é'.split('')), maxLength: 10 }),
  fc.string({ maxLength: 10 }),
);

describe('naming rules = BcTex (both page copies)', () => {
  it.each(copies)('%s copy: constants', (_, B) => {
    expect(ID_RE.source).toBe(B.ID_RE.source);
    expect([...ORE_HOSTS]).toEqual(B.ORE_HOSTS);
    expect(CATEGORIES.map((c) => ({ ...c }))).toEqual(B.CATEGORIES);
  });

  it.each(copies)('%s copy: category, sanitizeId, idError, folderHint on generated input', async (_, B) => {
    await fc.assert(
      fc.property(catArb, idArb, fc.string({ maxLength: 16 }), (cat, id, raw) => {
        expect(category(cat)).toEqual(B.category(cat));
        expect(sanitizeId(raw)).toBe(B.sanitizeId(raw));
        expect(sanitizeId(id)).toBe(B.sanitizeId(id));
        const p = idProblem(cat, id);
        expect(p === null ? null : idProblemText(p)).toBe(unref(B.idError(cat, id)));
        for (const png of ['texture.png', 'texture_2.png', 'texture_10.png', 'x_3.png', id]) {
          expect(folderHint(cat, id, png)).toBe(B.folderHint(cat, id, png));
        }
      }),
      RUNS,
    );
  });

  it.each(copies)('%s copy: textureName, value or message', async (_, B) => {
    const nArb = fc.oneof(
      fc.constantFrom<string | number | null | undefined>(undefined, null, '', '0', '1', ' 2 ', '2.0', '0x2', '1e1', '-1', '2.5', 'abc', 3, 0, -2, 1.5, Infinity, NaN),
      fc.integer({ min: -5, max: 40 }),
      fc.string({ maxLength: 5 }),
    );
    await fc.assert(
      fc.property(nArb, (n) => {
        expect(caught(() => textureName(n))).toEqual(caught(() => B.textureName(n)));
      }),
      RUNS,
    );
  });

  it('spec cases', () => {
    for (const B of [gif.BcTex, forge.BcTex]) {
      expect(sanitizeId('Fée Ailes')).toBe(B.sanitizeId('Fée Ailes'));
      expect(sanitizeId('Fée Ailes')).toBe('fee_ailes');
      expect(textureName(3)).toBe(B.textureName(3));
      expect(caught(() => textureName(0))).toEqual(caught(() => B.textureName(0)));
      for (const [cat, id] of [['wings', 'Fairy Wings'], ['wings', 'fairy-wings.v2'], ['ores', 'smooth_stone'], ['ores', 'pioche_rouge'], ['ores', ''], ['items', 'Pioche Rouge'], ['items', '']]) {
        const p = idProblem(cat ?? '', id ?? '');
        expect(p === null ? null : idProblemText(p)).toBe(unref(B.idError(cat, id)));
      }
    }
  });
});

describe('screen computations cut from the page scripts', () => {
  const screen = legacyGifScreen();
  const forgeNames = legacyForgeNames();
  const text = fc.oneof(fc.constantFrom('', '0', '8', '16', ' 16', '16px', '-4', '2.9', 'abc', '0x10', '1e2'), fc.string({ maxLength: 4 }));
  const dim = fc.integer({ min: 1, max: 300 });
  const mode = fc.constantFrom('free', 'pad', 'stretch', 'other');

  it('spec cases: 8x4 GIF in each frame mode', () => {
    for (const m of ['free', 'pad', 'stretch']) {
      for (const [w, h] of [['8', '4'], ['', ''], ['8', '']]) {
        expect({ ...frameGeometry(w ?? '', h ?? '', m, 8, 4) }).toEqual(screen.frameGeometry(w ?? '', h ?? '', m, 8, 4));
      }
    }
  });

  it('output geometry on generated fields', async () => {
    await fc.assert(fc.property(text, text, mode, dim, dim, (w, h, m, ow, oh) => {
      expect({ ...frameGeometry(w, h, m, ow, oh) }).toEqual(screen.frameGeometry(w, h, m, ow, oh));
    }), RUNS);
  });

  const catOk = fc.constantFrom(...CATEGORIES.map((c) => c.id));
  const nText = fc.oneof(fc.constantFrom('', '0', '1', '2', ' 3 ', '2.5', 'x', '-1', '0x2'), fc.string({ maxLength: 3 }));
  const nameMode = fc.constantFrom('texture', 'numbered', 'gif', 'item', 'other');

  it('download names (both pages) on generated fields', async () => {
    await fc.assert(fc.property(catOk, nameMode, nText, fc.string({ maxLength: 8 }), (cat, m, n, base) => {
      expect({ ...gifExportNames(cat, m, n, base) }).toEqual(screen.exportNames(cat, m, n, base));
      expect({ ...forgeExportNames(cat, m, n, base) }).toEqual(forgeNames(cat, m, n, base));
    }), RUNS);
  });

  it('spec cases: names', () => {
    expect({ ...gifExportNames('wings', 'numbered', '3', 'Fée Ailes') }).toEqual(screen.exportNames('wings', 'numbered', '3', 'Fée Ailes'));
    expect({ ...gifExportNames('ores', 'gif', '', 'anim') }).toEqual(screen.exportNames('ores', 'gif', '', 'anim'));
    expect({ ...forgeExportNames('items', 'item', '', 'pioche_sanguinaire') }).toEqual(forgeNames('items', 'item', '', 'pioche_sanguinaire'));
    expect({ ...forgeExportNames('items', 'numbered', '2', 'x') }).toEqual(forgeNames('items', 'numbered', '2', 'x'));
  });
});

describe('.mcmeta from GIF delays = Mcmeta', () => {
  const M = gif.Mcmeta;

  it('spec cases', () => {
    for (const ms of [0, 10, 20, 30, 40, 50, 70, 80, 100, 1000]) expect(ticksFromDelayMs(ms)).toBe(M.ticksFromDelayMs(ms));
    const cases: [number[], boolean][] = [[[50, 50], false], [[20], false], [[100, 50], true], [[100, 100, 100], false], [[100, 200, 30, 80, 100], false]];
    for (const [d, i] of cases) expect(stringifyCompact(fromDelays(d, i))).toBe(M.stringify(M.fromDelays(d, i)));
    expect(caught(() => fromDelays([], false))).toEqual(caught(() => M.fromDelays([], false)));
  });

  it('generated delays give byte-identical text', async () => {
    const delay = fc.oneof(fc.integer({ min: 0, max: 3000 }), fc.constantFrom(-10, 0.5, 24.9, 25, 74.99, 75, NaN, 1e12));
    await fc.assert(
      fc.property(fc.array(delay, { minLength: 1, maxLength: 12 }), fc.boolean(), (d, i) => {
        for (const ms of d) expect(ticksFromDelayMs(ms)).toBe(M.ticksFromDelayMs(ms));
        expect(stringifyCompact(fromDelays(d, i))).toBe(M.stringify(M.fromDelays(d, i)));
      }),
      RUNS,
    );
  });
});

/** Code-to-citation pairs seen across the runs: one citation per code, checked at the end. */
const refsByCode = new Map<string, Set<string>>();

function compareValidate(input: McmetaInput): void {
  const port = validateMcmeta(input);
  const old = gif.Mcmeta.validate(input);
  expect(port.messages.map((m) => ({ level: m.level, text: m.text }))).toEqual(old.messages.map((m: any) => ({ level: m.level, text: unref(m.text) })));
  expect(port.messages.length).toBe(old.messages.length);
  port.messages.forEach((m, i) => {
    const set = refsByCode.get(m.code) ?? new Set<string>();
    set.add(old.messages[i].ref);
    refsByCode.set(m.code, set);
    expect(m.text).not.toMatch(/\.java|pack-src\/[^ ]*\.java/);
  });
  expect(port.errors).toEqual(old.errors.map((t: string) => unref(t)));
  expect({ ok: port.ok, frameCount: port.frameCount, sequence: port.sequence, interpolate: port.interpolate, animated: port.animated })
    .toEqual({ ok: old.ok, frameCount: old.frameCount, sequence: old.sequence, interpolate: old.interpolate, animated: old.animated });
}

const BASE: McmetaInput = { pngName: 'texture.png', mcmetaName: 'texture.png.mcmeta', width: 16, height: 64 };

describe('.mcmeta checker = Mcmeta.validate', () => {
  it('spec cases', () => {
    const texts = [
      '{"animation":{"frametime":2}}',
      '{"animation":{"frames":[0,{"index":3,"time":5},1],"frametime":3,"interpolate":true}}',
      '{"animation":{"frametime":0}}', '{"animation":{"frametime":"2"}}', '{"animation":{"frametime":2.7}}',
      '{"animation":{"frames":[0,5]}}', '{"animation":{"frames":[{"index":1,"time":0}]}}', '{"animation":{"frames":[{"time":2}]}}',
      '{"animation":{"frames":[{"index":-1}]}}', '{"animation":{"frames":["1"]}}', '{"animation":{"frames":[0,null,1]}}',
      '{"animation":{"frames":{"0":1}}}', '{"animation":{"frames":[]}}',
      '{"animation":{"interpolate":"yes"}}', '{"animation":{"interpolate":{}}}',
      '{"animation":[]}', '{"animation":{"frametime":2,}', '{"texture":{"blur":false}}',
    ];
    for (const mcmetaText of texts) compareValidate({ ...BASE, mcmetaText });
    compareValidate({ ...BASE, mcmetaText: '{"animation":{}}', width: 16, height: 16 });
    compareValidate({ ...BASE, mcmetaText: '{"animation":{}}', width: 0 });
    compareValidate({ ...BASE, mcmetaText: '{"animation":{}}', height: 40 });
    compareValidate({ ...BASE, mcmetaText: '{"animation":{}}', width: 32, height: 16 });
    compareValidate({ pngName: 'texture.png', mcmetaText: null, width: 16, height: 64 });
    const meta = '{"animation":{}}';
    const naming: McmetaInput[] = [
      { pngName: 'texture_2.png', mcmetaName: 'texture_2.png.mcmeta' },
      { pngName: 'textures.png', mcmetaName: 'textures.png.mcmeta' },
      { pngName: 'epee.png', mcmetaName: 'epee.png.mcmeta' },
      { pngName: 'texture.png', mcmetaName: 'texture_1.png.mcmeta' },
      { pngName: 'texture_2.png', mcmetaName: 'texture_2.png.mcmeta', category: 'ores' },
      { pngName: 'texture_2.png', mcmetaName: 'texture_2.png.mcmeta', category: 'items' },
    ];
    for (const n of naming) compareValidate({ ...n, mcmetaText: meta, width: 16, height: 32 });
    compareValidate({ mcmetaName: 'texture_2.png.mcmeta', mcmetaText: '{"animation":{"frames":[0,7]}}' });
  });

  it('generated .mcmeta files and sizes', async () => {
    const odd = fc.oneof(
      fc.integer({ min: -3, max: 40 }), fc.double({ noNaN: true, min: -5, max: 2147483650 }), fc.constantFrom(2147483647, 2147483648, -0, 1e300, 0.5, '2', true, null, [], {}),
    );
    const frame = fc.oneof(odd, fc.record({ index: odd, time: odd }, { requiredKeys: [] }), fc.dictionary(fc.constantFrom('index', 'time', 'x'), odd));
    const animation = fc.oneof(
      fc.record(
        { frametime: odd, frames: fc.oneof(fc.array(frame, { maxLength: 6 }), odd), width: odd, height: odd, interpolate: fc.oneof(fc.boolean(), odd), extra: odd },
        { requiredKeys: [] },
      ),
      fc.jsonValue({ maxDepth: 2 }),
    );
    const root = fc.oneof(
      animation.map((a) => ({ animation: a })),
      fc.record({ animation, texture: fc.jsonValue({ maxDepth: 1 }) }, { requiredKeys: [] }),
      fc.jsonValue({ maxDepth: 2 }),
    );
    const text = fc.oneof(
      root.map((r) => JSON.stringify(r)),
      fc.constantFrom('', '{', 'null', '[]', '{"__proto__":{"animation":1}}', '{"animation":{"__proto__":{"frametime":1}}}', '{"animation":{"constructor":1}}'),
      fc.string({ maxLength: 12 }),
    );
    const name = fc.option(fc.constantFrom('texture.png', 'texture_2.png', 'texture_0.png', 'Texture.png', 'texture.PNG', 'texturex.png', 'epee.png', ''), { nil: undefined });
    const metaName = fc.option(fc.constantFrom('texture.png.mcmeta', 'texture_2.png.mcmeta', 'texture_1.png.mcmeta', 'epee.png.mcmeta', ''), { nil: undefined });
    const size = fc.option(fc.oneof(fc.constantFrom(0, 1, 8, 16, 32, 40, 64, 48), fc.integer({ min: 0, max: 300 })), { nil: undefined });
    const cat = fc.option(fc.constantFrom('', 'items', 'ores', 'wings', 'x'), { nil: undefined });
    await fc.assert(
      fc.property(name, metaName, fc.option(text, { nil: null }), size, size, cat, (pngName, mcmetaName, mcmetaText, width, height, category) => {
        compareValidate({ pngName, mcmetaName, mcmetaText, width, height, category });
      }),
      { numRuns: 1500 },
    );
  });

  it('each message code stands for exactly one legacy citation', () => {
    for (const [code, refs] of refsByCode) expect([code, refs.size]).toEqual([code, 1]);
    expect(refsByCode.size).toBeGreaterThan(30);
  });
});

describe('playback = Mcmeta.createPlayer and blend', () => {
  const M = gif.Mcmeta;

  function comparePlayback(seq: { index: number; time: number }[], interpolate: boolean, ticks: number): void {
    const old = M.createPlayer(seq, interpolate);
    let st: PlayerState = PLAYER_START;
    expect(playerView(seq, interpolate, st)).toEqual(old.current());
    for (let t = 0; t < ticks; t++) {
      st = playerTick(seq, st);
      expect(playerView(seq, interpolate, st)).toEqual(old.tick());
    }
  }

  it('spec cases', () => {
    comparePlayback([{ index: 0, time: 2 }, { index: 1, time: 1 }], true, 5);
    comparePlayback([{ index: 0, time: 3 }, { index: 2, time: 3 }], false, 3);
    const out = new Uint8ClampedArray(4);
    expect(blend(new Uint8ClampedArray([200, 100, 0, 255]), new Uint8ClampedArray([0, 0, 200, 10]), 0.75))
      .toEqual(M.blend([200, 100, 0, 255], [0, 0, 200, 10], 0.75, out));
  });

  it('generated sequences, 40 ticks', async () => {
    const step = fc.record({ index: fc.integer({ min: 0, max: 5 }), time: fc.integer({ min: -1, max: 6 }) });
    await fc.assert(fc.property(fc.array(step, { minLength: 1, maxLength: 6 }), fc.boolean(), (seq, i) => { comparePlayback(seq, i, 40); }), RUNS);
  });

  it('generated blends', async () => {
    const px = fc.integer({ min: 1, max: 6 }).chain((n) => fc.tuple(fc.uint8Array({ minLength: n * 4, maxLength: n * 4 }), fc.uint8Array({ minLength: n * 4, maxLength: n * 4 })));
    await fc.assert(
      fc.property(px, fc.oneof(fc.double({ min: 0, max: 1, noNaN: true }), fc.constantFrom(0, 1, 0.5, 1 / 3)), ([a, b], d0) => {
        const ca = new Uint8ClampedArray(a), cb = new Uint8ClampedArray(b);
        expect(blend(ca, cb, d0)).toEqual(M.blend(ca, cb, d0, new Uint8ClampedArray(ca.length)));
      }),
      RUNS,
    );
  });
});

describe('entry zip = BcTex.makeZip (GIF copy, timestamp given)', () => {
  const B = gif.BcTex;
  const nameArb = fc.oneof(
    fc.constantFrom('wings/fee_ailes/texture.png', 'wings/fee_ailes/texture.png.mcmeta', 'a', 'a/../b', '/a', 'a\\b', '', '..', './a', 'a//b', 'é/ü.png'),
    fc.string({ unit: fc.constantFrom(...'ab./\\é'.split('')), maxLength: 6 }),
  );
  const entryArb = fc.record({ name: nameArb, data: fc.oneof(fc.uint8Array({ maxLength: 40 }), fc.string({ maxLength: 20 })) });
  const dateArb = fc.date({ min: new Date(1980, 0, 1), max: new Date(2107, 11, 31), noInvalidDate: true });

  it('bytes or message, on generated entries and dates', async () => {
    await fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 4 }), dateArb, (entries, when) => {
        const port = caught(() => pageZip(entries, dosTimestampFromDate(when)));
        const old = caught(() => B.makeZip(entries, when));
        expect(port).toEqual(old);
      }),
      RUNS,
    );
  });
});

// --- Animation forge ---

const forgeState = forge['state'];

function toImageData(img: RgbaImage): FakeImageData {
  return new FakeImageData(new Uint8ClampedArray(img.data), img.width, img.height);
}

function legacyRun(img: RgbaImage, st: EffectSettings, targeted: ReadonlySet<string>): { frames: Uint8ClampedArray[]; strip: Uint8ClampedArray; stripW: number; stripH: number } {
  Object.assign(forgeState, st, { baseImageData: toImageData(img), targetedHexSet: new Set(targeted), currentFrameIndex: 0 });
  forge['generateAllFrames']();
  const strip = forgeState.exportStripCanvas;
  return { frames: forgeState.frames.map((f: FakeImageData) => f.data), strip: strip.data, stripW: strip.width, stripH: strip.height };
}

/** Byte equality of two pixel buffers, without the cost of a deep-equal diff on large arrays. */
function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function compareForge(img: RgbaImage, st: EffectSettings, targeted: ReadonlySet<string>): void {
  const port = generateFrames(img, st, targeted);
  const old = legacyRun(img, st, targeted);
  expect(port.frames.length).toBe(old.frames.length);
  port.frames.forEach((f, i) => { expect(sameBytes(f.data, old.frames[i] ?? [])).toBe(true); });
  expect([port.strip.width, port.strip.height]).toEqual([old.stripW, old.stripH]);
  expect(sameBytes(port.strip.data, old.strip)).toBe(true);
}

const PALETTE = [
  [0, 0, 0, 0], [0, 0, 0, 255], [20, 20, 28, 255], [126, 34, 206, 255], [192, 38, 211, 255], [220, 38, 38, 255],
  [250, 204, 21, 255], [56, 189, 248, 255], [148, 163, 184, 255], [255, 255, 255, 255], [120, 80, 40, 200], [90, 200, 90, 10], [60, 60, 60, 128],
] as const;

const imageArb: fc.Arbitrary<RgbaImage> = fc
  .record({ w: fc.integer({ min: 1, max: 12 }), h: fc.integer({ min: 1, max: 12 }) })
  .chain(({ w, h }) => fc.array(fc.integer({ min: 0, max: PALETTE.length - 1 }), { minLength: w * h, maxLength: w * h }).map((px) => {
    const data = new Uint8ClampedArray(w * h * 4);
    px.forEach((p, i) => { data.set(PALETTE[p] ?? [0, 0, 0, 0], i * 4); });
    return { width: w, height: h, data };
  }));

const hexArb = fc.integer({ min: 0, max: 0xffffff }).map((n) => '#' + n.toString(16).padStart(6, '0'));
const settingsArb: fc.Arbitrary<EffectSettings> = fc.record({
  frameCount: fc.oneof(fc.integer({ min: 1, max: 12 }), fc.constantFrom(64, 70)),
  frameTimeTicks: fc.integer({ min: 1, max: 5 }),
  interpolateMcmeta: fc.boolean(),
  maskMode: fc.constantFrom('color', 'head_geo', 'all', 'other'),
  geoDirection: fc.constantFrom('top_right', 'top_left', 'top', 'other'),
  geoThreshold: fc.integer({ min: 0, max: 100 }),
  geoExcludeDark: fc.boolean(),
  enableGlint: fc.boolean(),
  glintColor: hexArb,
  glintAngle: fc.constantFrom('diag_1', 'diag_2', 'horizontal', 'vertical', 'other'),
  glintStyle: fc.constantFrom('pixel_crisp', 'soft', 'other'),
  glintWidth: fc.integer({ min: 1, max: 12 }),
  glintIntensity: fc.integer({ min: 0, max: 100 }),
  enableParticles: fc.boolean(),
  particleMode: fc.constantFrom('sparkles', 'embers', 'drips', 'orbit', 'other'),
  particleShape: fc.constantFrom('mixed', 'px1', 'star3', 'streak', 'other'),
  particleCount: fc.integer({ min: 0, max: 30 }),
  particleSpread: fc.integer({ min: 0, max: 10 }),
  particleLayer: fc.constantFrom('around', 'behind', 'front', 'other'),
  particleColor1: hexArb,
  particleColor2: hexArb,
  randomSeed: fc.oneof(fc.integer(), fc.constantFrom(0, 1337, -1, 2 ** 32)),
  enablePulse: fc.boolean(),
  pulseColor: hexArb,
  pulseMode: fc.constantFrom('inner_glow', 'outer_outline', 'both', 'other'),
  pulseStrength: fc.integer({ min: 0, max: 100 }),
});

describe('animation forge = the page generator', () => {
  it('colour helpers match the page (core/colour is shared)', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.double({ noNaN: true, min: -10, max: 300 }), (r, g, b, v) => {
        const hex = rgbToHex(r, g, b);
        expect(hex).toBe(forge['rgbToHex'](r, g, b));
        expect(hexToRgb(hex)).toEqual(forge['hexToRgb'](hex));
        expect(rgbToHsl(r, g, b)).toEqual(forge['rgbToHsl'](r, g, b));
        expect(classifyColorFamilyForAnimation(hex)).toEqual(forge['classifyColorFamily'](hex));
        expect(clamp(v, 0, 255)).toBe(forge['clamp'](v, 0, 255));
      }),
      RUNS,
    );
  });

  it('mulberry32 draws', async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.integer(), fc.constantFrom(0, -1, 2 ** 32, 1337)), (seed) => {
        const a = mulberry32(seed), b = forge['mulberry32'](seed);
        for (let i = 0; i < 20; i++) expect(a()).toBe(b());
      }),
      RUNS,
    );
  });

  it('demo items are the page demos, pixel for pixel', () => {
    expect(sameBytes(demoItem('pickaxe').data, forge['createDemoPickaxeImageData']().data)).toBe(true);
    expect(sameBytes(demoItem('sword').data, forge['createDemoSwordImageData']().data)).toBe(true);
  });

  it('palette, auto selection and mask on generated images', async () => {
    await fc.assert(
      fc.property(imageArb, settingsArb, fc.integer({ min: 0, max: 2 ** 31 }), (img, st, pick) => {
        const pal = extractPalette(img);
        const oldPal = forge['extractPalette'](toImageData(img));
        expect([...pal.entries()].map(([k, v]) => [k, { ...v }])).toEqual([...oldPal.entries()]);
        forgeState.palette = oldPal;
        forge['autoSelectHeadColors']();
        expect([...autoSelectHeadColors(pal)]).toEqual([...forgeState.targetedHexSet]);
        const targeted = new Set([...pal.keys()].filter((_, i) => ((pick >> (i % 31)) & 1) === 1));
        Object.assign(forgeState, st, { targetedHexSet: new Set(targeted) });
        expect([...buildTargetMask(img, st, targeted)]).toEqual([...forge['buildTargetMask'](toImageData(img))]);
      }),
      RUNS,
    );
  });

  it('demo items with defaults and each preset (the page start-up path)', () => {
    for (const kind of ['pickaxe', 'sword'] as const) {
      const img = demoItem(kind);
      const targeted = autoSelectHeadColors(extractPalette(img));
      compareForge(img, DEFAULT_EFFECTS, targeted);
      // The comparison is not vacuous: the default strip animates and the legacy side drew it too.
      const { frames } = generateFrames(img, DEFAULT_EFFECTS, targeted);
      expect(sameBytes(frames[0]?.data ?? [], frames[1]?.data ?? [])).toBe(false);
      expect(forgeState.frames.length).toBe(10);
      for (const id of Object.keys(PRESETS)) {
        Object.assign(forgeState, DEFAULT_EFFECTS, { baseImageData: toImageData(img), targetedHexSet: new Set(targeted) });
        forge['applyEffectPreset'](id);
        const st = applyPreset(DEFAULT_EFFECTS, id);
        for (const k of Object.keys(DEFAULT_EFFECTS)) expect([k, (st as unknown as Record<string, unknown>)[k]]).toEqual([k, forgeState[k]]);
        compareForge(img, st, targeted);
      }
    }
  });

  it('generated images, settings and targets: frames and strip byte-identical', async () => {
    await fc.assert(
      fc.property(imageArb, settingsArb, fc.integer({ min: 0, max: 2 ** 31 }), (img, st, pick) => {
        const pal = extractPalette(img);
        const targeted = new Set([...pal.keys()].filter((_, i) => ((pick >> (i % 31)) & 1) === 1));
        compareForge(img, st, targeted);
      }),
      RUNS,
    );
  });

  it('an unknown preset changes nothing on either side', () => {
    Object.assign(forgeState, DEFAULT_EFFECTS, { baseImageData: toImageData(demoItem('pickaxe')) });
    forge['applyEffectPreset']('nope');
    expect(applyPreset(DEFAULT_EFFECTS, 'nope')).toBe(DEFAULT_EFFECTS);
    for (const k of Object.keys(DEFAULT_EFFECTS)) expect([k, (DEFAULT_EFFECTS as unknown as Record<string, unknown>)[k]]).toEqual([k, forgeState[k]]);
  });
});
