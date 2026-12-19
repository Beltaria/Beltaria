// The Grades form reducer: every control's value, checked at the boundary; never mutates.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BadgeSettingsError, BG_MODES, DEFAULT_COLOURS, DEFAULT_SETTINGS } from '../../src/rules/ranks/badge';
import { COLOUR_KEYS, PRESETS } from '../../src/rules/ranks/palette';
import { applyEdit, BG_MODE_LABELS, FormEditError, INITIAL_FORM, SHADOW_DIRS, shadowDirOf, TEXT_LIMITS, type FormEdit, type NumberSetting } from './form';

describe('INITIAL_FORM', () => {
  it('holds the old page initial values', () => {
    expect(INITIAL_FORM).toMatchObject({ mode: 'rank', text: 'Légendaire', rankId: '', style: 'niveau', sample: '475', preset: '', gui: 3, cuts: false });
    expect(INITIAL_FORM.settings).toEqual(DEFAULT_SETTINGS);
    expect(INITIAL_FORM.colours).toEqual(DEFAULT_COLOURS);
    expect(Object.keys(BG_MODE_LABELS)).toEqual([...BG_MODES]);
  });
});

describe('applyEdit', () => {
  it('a preset sets the seven colours and is remembered; "" keeps the colours', () => {
    for (const [name, colours] of PRESETS) {
      const f = applyEdit(INITIAL_FORM, { kind: 'preset', value: name });
      expect(f.colours).toEqual(colours);
      expect(f.preset).toBe(name);
      const none = applyEdit(f, { kind: 'preset', value: '' });
      expect(none.colours).toEqual(colours);
      expect(none.preset).toBe('');
    }
    expect(() => applyEdit(INITIAL_FORM, { kind: 'preset', value: 'Inconnu' })).toThrow(FormEditError);
  });

  it('colours: #rrggbb only, stored lower case', () => {
    expect(applyEdit(INITIAL_FORM, { kind: 'colour', key: 'fg', value: '#ABCDEF' }).colours.fg).toBe('#abcdef');
    for (const bad of ['red', '#abc', '#abcdeg', '', 'javascript:x']) {
      expect(() => applyEdit(INITIAL_FORM, { kind: 'colour', key: 'bg', value: bad }), bad).toThrow(FormEditError);
    }
  });

  it('numbers: integers in the rules ranges', () => {
    expect(applyEdit(INITIAL_FORM, { kind: 'number', key: 'rows', value: '14' }).settings.rows).toBe(14);
    expect(() => applyEdit(INITIAL_FORM, { kind: 'number', key: 'rows', value: '15' })).toThrow(BadgeSettingsError);
    expect(() => applyEdit(INITIAL_FORM, { kind: 'number', key: 'padX', value: '2.5' })).toThrow(FormEditError);
    expect(() => applyEdit(INITIAL_FORM, { kind: 'number', key: 'padX', value: '' })).toThrow(FormEditError);
  });

  it('selects: mode, background, shadow direction, scale; anything else is refused', () => {
    expect(applyEdit(INITIAL_FORM, { kind: 'mode', value: 'level' }).mode).toBe('level');
    expect(applyEdit(INITIAL_FORM, { kind: 'bgMode', value: 'gloss' }).settings.bgMode).toBe('gloss');
    const down = applyEdit(INITIAL_FORM, { kind: 'shadowDir', value: '0,1' });
    expect([down.settings.sx, down.settings.sy]).toEqual([0, 1]);
    expect(shadowDirOf(down.settings)).toBe('0,1');
    expect(applyEdit(INITIAL_FORM, { kind: 'gui', value: '4' }).gui).toBe(4);
    const bad: FormEdit[] = [
      { kind: 'mode', value: 'x' }, { kind: 'bgMode', value: 'x' }, { kind: 'shadowDir', value: '1,-1' }, { kind: 'gui', value: '5' },
    ];
    for (const e of bad) expect(() => applyEdit(INITIAL_FORM, e), e.kind).toThrow(FormEditError);
  });

  it('typed fields are cut to the old page maxlength', () => {
    for (const field of ['text', 'rankId', 'style', 'sample'] as const) {
      const f = applyEdit(INITIAL_FORM, { kind: 'text', field, value: 'x'.repeat(100) });
      expect(f[field]).toHaveLength(TEXT_LIMITS[field]);
    }
  });

  it('property: any sequence of valid edits keeps a form the rules accept and never mutates the input', async () => {
    const ranges: Record<NumberSetting, [number, number]> = {
      weight: [1, 2], spacing: [0, 3], rows: [5, 14], wide: [1, 2], border: [0, 3], corners: [0, 2], padX: [0, 8], bevel: [1, 5],
    };
    const edit: fc.Arbitrary<FormEdit> = fc.oneof(
      fc.constantFrom('rank', 'level').map((value): FormEdit => ({ kind: 'mode', value })),
      fc.constantFrom('', ...PRESETS.keys()).map((value): FormEdit => ({ kind: 'preset', value })),
      fc.tuple(fc.constantFrom(...COLOUR_KEYS), fc.integer({ min: 0, max: 0xffffff }))
        .map(([key, v]): FormEdit => ({ kind: 'colour', key, value: '#' + v.toString(16).padStart(6, '0') })),
      fc.constantFrom(...(Object.keys(ranges) as NumberSetting[])).chain((key) =>
        fc.integer({ min: ranges[key][0], max: ranges[key][1] }).map((v): FormEdit => ({ kind: 'number', key, value: String(v) }))),
      fc.tuple(fc.constantFrom('outlineOn', 'shadowOn', 'innerOn', 'bevelOn' as const), fc.boolean()).map(([key, value]): FormEdit => ({ kind: 'flag', key, value })),
      fc.constantFrom(...BG_MODES).map((value): FormEdit => ({ kind: 'bgMode', value })),
      fc.constantFrom(...SHADOW_DIRS).map((value): FormEdit => ({ kind: 'shadowDir', value })),
      fc.constantFrom('2', '3', '4').map((value): FormEdit => ({ kind: 'gui', value })),
      fc.boolean().map((value): FormEdit => ({ kind: 'cuts', value })),
      fc.tuple(fc.constantFrom('text', 'rankId', 'style', 'sample' as const), fc.string({ maxLength: 60 })).map(([field, value]): FormEdit => ({ kind: 'text', field, value })),
    );
    await fc.assert(fc.property(fc.array(edit, { maxLength: 30 }), (edits) => {
      let form = INITIAL_FORM;
      for (const e of edits) {
        const before = JSON.stringify(form);
        const next = applyEdit(form, e);
        expect(JSON.stringify(form)).toBe(before);
        form = next;
      }
      expect(() => shadowDirOf(form.settings)).not.toThrow();
      expect(form.text.length).toBeLessThanOrEqual(TEXT_LIMITS.text);
    }), { numRuns: 200 });
  });
});
