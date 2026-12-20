import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { animation } from '../../src/rules/ores/pack';
import { validate } from '../../src/rules/ores/validate';
import { oresBytes } from './download';
import { EXAMPLE_TEXT } from './example';
import type { OreTexture, PackData } from './loader';
import { EMPTY_PACK } from './loader';
import { messages } from './messages';
import { generationEmpty, generationView, hostViews, selectedHost, textureCaption, textureInfo, textureOptions } from './views';
import { diffText, statusLine } from './wording';

const TWO = 'ruby_like:\n  host: oak_wood\n  vein-size: 4\ngem_like:\n  host: smooth_stone\n';

function texture(host: string, frames: number): OreTexture {
  const w = 16;
  const h = 16 * frames;
  return {
    host, folder: `ores/${host}`, path: `pack/ores/${host}/texture.png`,
    image: { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) },
    meta: frames > 1 ? { animation: {} } : null, metaError: null, anim: animation(w, h, frames > 1 ? { animation: {} } : null),
  };
}

function packWith(textures: OreTexture[], pack: unknown = null): PackData {
  return { ...EMPTY_PACK, loaded: true, pack, textures: new Map(textures.map((t) => [t.host, t])) };
}

describe('views: hosts', () => {
  it('lists the ten hosts, who takes them and the texture chips', () => {
    const res = validate(TWO);
    const v = hostViews(TWO, 'ruby_like', res, packWith([texture('oak_wood', 2)], { ores: { oak_wood: {} } }));
    expect(v.rows).toHaveLength(10);
    expect(v.taken).toBe(2);
    const oak = v.rows.find((r) => r.id === 'oak_wood');
    expect(oak?.takenBy).toBe('ruby_like');
    expect(oak?.current).toBe(true);
    expect(oak?.chips.map((c) => c.text)).toEqual(['bois · hache', 'dureté 2', 'brûle (feu refusé)', 'texture animée 2 img.', 'vue d\'item réglée (pack.json)']);
    const stone = v.rows.find((r) => r.id === 'smooth_stone');
    expect(stone?.chips.map((c) => c.text)).toEqual(['pierre · pioche', 'dureté 2', 'explosions 30', 'pas de texture']);
    expect(stone?.chips[3]?.tone).toBe('warn');
  });

  it('shows no texture chip before files are read, and nothing taken without a file', () => {
    const v = hostViews(null, null, null, EMPTY_PACK);
    expect(v.taken).toBe(0);
    expect(v.rows.every((r) => r.takenBy === null && r.chips.length === 3)).toBe(true);
  });

  it('names the host of the selected entry only when it is a known host', () => {
    expect(selectedHost(TWO, 'gem_like')).toBe('smooth_stone');
    expect(selectedHost('x:\n  host: nope\n', 'x')).toBeNull();
    expect(selectedHost(TWO, null)).toBeNull();
  });
});

describe('views: textures', () => {
  it('captions and options follow the read textures', () => {
    const t = texture('oak_wood', 2);
    expect(textureCaption(t, 1)).toContain('2');
    const opts = textureOptions(packWith([t]), validate(TWO));
    expect(opts.map((o) => o.value)).toEqual(['oak_wood']);
    expect(textureInfo(null, null).length).toBeGreaterThan(0);
    expect(textureInfo('oak_wood', t).length).toBeGreaterThan(0);
  });
});

describe('views: generation', () => {
  it('describes each world of an accepted ore, and says when it has none', () => {
    const none = validate('a:\n  host: oak_wood\n');
    const bare = none.status === 'ok' ? none.ores[0] ?? null : null;
    expect(bare && generationEmpty(bare, 'a')).toBe('a n\'a aucun monde : il ne pousse nulle part.');
    const res = validate('a:\n  host: oak_wood\n  min-y: 0\n  max-y: 12\n  worlds:\n    world: {}\n');
    const ore = res.status === 'ok' ? res.ores[0] ?? null : null;
    expect(ore).not.toBeNull();
    if (!ore) return;
    expect(generationEmpty(ore, 'a')).toBeNull();
    const g = generationView(ore);
    expect(g[0]?.world).toBe('world');
    expect(JSON.stringify(g)).toContain('y 0 à 12, uniforme : 13 couche(s)');
    expect(generationEmpty(null, null)).not.toBeNull();
  });
});

describe('download bytes', () => {
  it('are the UTF-8 text unchanged, CRLF and accents included', () => {
    expect([...oresBytes('a:\r\n É✓\n')]).toEqual([0x61, 0x3a, 0x0d, 0x0a, 0x20, 0xc3, 0x89, 0xe2, 0x9c, 0x93, 0x0a]);
  });

  it('round-trip any text', async () => {
    await fc.assert(fc.property(fc.string({ unit: 'grapheme' }), (s) => new TextDecoder().decode(oresBytes(s)) === s));
  });
});

describe('wording', () => {
  it('status, diff and messages for the example', () => {
    const res = validate(EXAMPLE_TEXT);
    expect(statusLine(EXAMPLE_TEXT, res).kind).toBe('ok');
    expect(diffText('a', 'a', 0, 0)).toBe('inchangé');
    expect(diffText('b', 'a', 1, 1)).toBe('−1 / +1 ligne(s)');
    expect(diffText(null, null, 0, 0)).toBe('—');
    expect(messages(EXAMPLE_TEXT, res, EMPTY_PACK, null).length).toBeGreaterThan(0);
  });

  it('no screen source names a private file, a server command or a server path', () => {
    // Built from pieces so this file can be scanned too.
    const banned = [new RegExp('\\.' + 'ja' + 'va\\b'), new RegExp('["\'`\\s]/' + 'con' + 'tent\\b'), new RegExp('plug' + 'ins/')];
    const sources = import.meta.glob<string>(['./*.{ts,tsx}', '../screens/ores/*.{ts,tsx}'],{ query: '?raw', import: 'default', eager: true });
    // The glob leaves out the file that holds it; the patterns above are split for that reason too.
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(['./wording.ts', './views.ts', './messages.ts', '../screens/ores/OresScreen.tsx', '../screens/ores/OreForm.tsx']));
    for (const [f, src] of Object.entries(sources)) {
      expect(typeof src, f).toBe('string');
      for (const re of banned) expect(src, f).not.toMatch(re);
    }
  });
});
