// Test oracle: the legacy armour preview's set rules and zip module, evaluated from the page's
// script as is, against a bare `window`. The page is read, never modified.
import page from '../../../armor_layer_preview.html?raw';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the oracle is plain JS evaluated at run time
export type LegacyArmor = Record<string, any>;

const START = 'const ArmorSet = (() => {';
const END = 'window.ArmorZip = Zip;';

export function legacyArmorSource(): string {
  const start = page.indexOf(START);
  const end = page.indexOf(END, start);
  if (start < 0 || end < 0) throw new Error('armor_layer_preview.html : bloc ArmorSet/Zip introuvable');
  return page.slice(start, end + END.length);
}

let cached: { ArmorSet: LegacyArmor; ArmorZip: LegacyArmor } | undefined;

export function legacyArmor(): { ArmorSet: LegacyArmor; ArmorZip: LegacyArmor } {
  if (cached) return cached;
  const window: LegacyArmor = {};
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the legacy page is the point of the oracle
  const run = new Function('window', legacyArmorSource()) as (w: LegacyArmor) => void;
  run(window);
  cached = { ArmorSet: window['ArmorSet'] as LegacyArmor, ArmorZip: window['ArmorZip'] as LegacyArmor };
  return cached;
}
