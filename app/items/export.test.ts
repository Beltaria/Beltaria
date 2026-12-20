import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PACK } from '../../src/rules/testing/item-fixtures';
import { packOutput, PACK_FILE_NAME, snippetOutput } from './export';

const TEST_WINGS = { shift: [0, -4, 0], head: { translation: [0, -20, 0] }, gui: { front: true, fit: 20 }, source: 'blockbench' };

describe('packOutput', () => {
  it('writes the legacy page bytes: only the edited entry changes (old test "pack.json complet téléchargé")', () => {
    const out = packOutput('wings', 'test_wings', TEST_WINGS, PACK, true);
    expect(PACK_FILE_NAME).toBe('pack.json');
    expect(out).toEqual({ ok: true, text: PACK.replace('"head": { "translation": [0, -23, 0] }', '"head": { "translation": [0, -20, 0] }') });
  });

  it('keeps every byte outside the entry for any finite edit', async () => {
    const start = PACK.indexOf('"test_wings"');
    const end = PACK.indexOf('"items": {');
    await fc.assert(fc.property(fc.integer({ min: -24, max: 24 }), (y) => {
      const out = packOutput('wings', 'test_wings', { ...TEST_WINGS, head: { translation: [0, y, 0] } }, PACK, true);
      if (!out?.ok) throw new Error('refused');
      expect(out.text.slice(0, start)).toBe(PACK.slice(0, start));
      expect(out.text.endsWith(PACK.slice(end))).toBe(true);
      expect((JSON.parse(out.text) as { wings: { test_wings: { head: unknown } } }).wings.test_wings.head).toEqual({ translation: [0, y, 0] });
    }));
  });

  it('is null without a readable pack.json', () => {
    expect(packOutput('wings', 'test_wings', TEST_WINGS, null, true)).toBeNull();
    expect(packOutput('wings', 'test_wings', TEST_WINGS, '{ // x\n}', false)).toBeNull();
  });

  it('refuses, in French, an entry holding a number pack.json cannot hold', () => {
    for (const bad of [Infinity, -Infinity, NaN, 1e39]) {
      const out = packOutput('wings', 'test_wings', { head: { translation: [0, bad, 0] } }, PACK, true);
      expect(out?.ok).toBe(false);
      if (out && !out.ok) expect(out.error).toContain('Export refusé : wings.test_wings.head.translation[1]');
      const snip = snippetOutput('wings', 'test_wings', { head: { translation: [0, bad, 0] } }, PACK);
      expect(snip.ok).toBe(false);
    }
  });
});

describe('snippetOutput', () => {
  it('writes the entry as valid JSON once wrapped, with the pack line endings', () => {
    const out = snippetOutput('wings', 'test_wings', TEST_WINGS, PACK.replace(/\n/g, '\r\n'));
    if (!out.ok) throw new Error(out.error);
    expect(out.text).toContain('\r\n');
    expect(JSON.parse(`{${out.text}}`)).toEqual({ test_wings: TEST_WINGS });
  });
});
