import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { NOTHING_LOADED } from '../../src/rules/armor/armor-set';
import type { Pixels } from '../../src/rules/fusion/palette';
import type { SetFile } from './loader';
import { EMPTY_SET, type ArmorSetState } from './store';
import { exportEntriesOf, setView } from './view';

const enc = new TextEncoder();
const solid = (w: number, h: number): Pixels => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(200) });
const layer = (name: string, w = 64, h = 32): [string, SetFile] => [name, { bytes: enc.encode(name), image: solid(w, h), label: name }];
const setOf = (typedId: string, files: [string, SetFile][], extra: Partial<ArmorSetState> = {}): ArmorSetState =>
  ({ ...EMPTY_SET, typedId, files: new Map(files), ...extra });

describe('setView', () => {
  it('an empty set asks for layers, or shows the last load notice; nothing is written', () => {
    const v = setView(EMPTY_SET);
    expect(v.summary).toEqual({ state: null, text: NOTHING_LOADED });
    expect(v.report).toBeNull();
    expect(v.written).toBeNull();
    expect(v.exportLabel).toBe('⬇ Zip armor/<set>/');
    expect(setView({ ...EMPTY_SET, notice: '❌ zip illisible' }).summary).toEqual({ state: 'error', text: '❌ zip illisible' });
  });

  it('a complete set is ready: both layers worn, the zip lists armor/<id>/ entries named after the trimmed id', () => {
    const v = setView(setOf('  onyx ', [layer('layer_1.png'), layer('layer_2.png')]));
    expect(v.setId).toBe('onyx');
    expect(v.summary.state).not.toBe('error');
    expect(v.worn.layer1?.width).toBe(64);
    expect(v.worn.layer2?.width).toBe(64);
    expect(v.slots['1'].state).toBe('ok');
    expect(v.slots['2'].state).toBe('ok');
    expect(v.slots.both.state).toBeNull();
    expect(v.written).not.toBeNull();
    expect(v.written?.every((n) => n.startsWith('armor/onyx/'))).toBe(true);
    expect(v.zipName).toBe('onyx.zip');
  });

  it('layer.png stands in for both slots and is worn twice', () => {
    const v = setView(setOf('onyx', [layer('layer.png')]));
    expect(v.slots['1'].state).toBe('ok');
    expect(v.slots['2'].state).toBe('ok');
    expect(v.slots.both.state).toBe('ok');
    expect(v.worn.layer1).toBe(v.worn.layer2);
  });

  it('a layer of a bad size is not worn (a warning only)', () => {
    const v = setView(setOf('onyx', [layer('layer_1.png', 30, 30), layer('layer_2.png')]));
    expect(v.worn.layer1).toBeNull();
    expect(v.worn.layer2?.width).toBe(64);
    expect(v.summary.state).toBe('warn');
  });

  it('a set the rules refuse (a missing layer, a bad id) has nothing to write and cannot be exported', () => {
    for (const set of [setOf('onyx', [layer('layer_1.png')]), setOf('Bad Id', [layer('layer.png')]), setOf('', [layer('layer.png')])]) {
      const v = setView(set);
      expect(v.summary.state).toBe('error');
      expect(v.written).toBeNull();
      expect(() => exportEntriesOf(set)).toThrow();
    }
  });

  it('a refused upload shows on its slot only; a notice wins over the summary', () => {
    const v = setView(setOf('onyx', [layer('layer_1.png'), layer('layer_2.png')], { slotErrors: { '2': '❌ refus' }, notice: '❌ export' }));
    expect(v.slots['2']).toEqual({ text: '❌ refus', state: 'error' });
    expect(v.slots['1'].state).toBe('ok');
    expect(v.summary).toEqual({ state: 'error', text: '❌ export' });
  });

  it('exported entries carry the original bytes', () => {
    const entries = exportEntriesOf(setOf('onyx', [layer('layer_1.png'), layer('layer_2.png')]));
    const l1 = entries.find((e) => e.name.endsWith('/layer_1.png'));
    expect(new TextDecoder().decode(l1?.data)).toBe('layer_1.png');
  });

  it('property: the zip name never holds a character file systems refuse, whatever the typed id', async () => {
    await fc.assert(fc.property(fc.string(), (id) => {
      // eslint-disable-next-line no-control-regex -- the property checks control characters are gone
      expect(setView(setOf(id, [layer('layer.png')])).zipName).not.toMatch(/[\u0000-\u001f<>:"/\\|?*]/);
    }));
  });
});
