// Test oracle: the legacy 3D item editor's logic (its ItemModel object), evaluated from the page's
// inline script as is. Imported by tests only. The page is read, never modified: it is the reference
// the port is compared to.
import page from '../../../item-3d-maker.html?raw';

/** The legacy logic object. Untyped on purpose: tests compare its outputs to the typed port. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the oracle is plain JS evaluated at run time
export type LegacyItemLogic = Record<string, any>;

const START = 'const ItemModel = (() => {';
const EXPORT = "if (typeof window !== 'undefined') window.ItemModel = ItemModel;";

/** The logic IIFE: from `const ItemModel = (() => {` to the `})();` before the line that exports it. */
export function legacyItemSource(html: string = page): string {
  const start = html.indexOf(START);
  const exp = html.indexOf(EXPORT, start);
  if (start < 0 || exp < 0) throw new Error('item-3d-maker.html: logic block not found');
  const end = html.lastIndexOf('})();', exp);
  if (end < start) throw new Error('item-3d-maker.html: end of the logic block not found');
  return html.slice(start, end + '})();'.length);
}

let cached: LegacyItemLogic | undefined;

/** Evaluates the logic block against a bare `window` object and returns what it exports. */
export function legacyItems(): LegacyItemLogic {
  if (cached) return cached;
  const window: { ItemModel?: LegacyItemLogic } = {};
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the legacy page is the point of the oracle
  const run = new Function('window', legacyItemSource() + '\nwindow.ItemModel = ItemModel;') as (w: typeof window) => void;
  run(window);
  if (!window.ItemModel) throw new Error('item-3d-maker.html: ItemModel was not exported');
  cached = window.ItemModel;
  return cached;
}
