// Test oracle: the legacy icon checker's logic, evaluated from the page's inline script as is.
// Imported by tests only. The page left the site once the new screen replaced it; its last version is
// kept here, frozen, as the reference the port is compared to (never shipped, never modified).
import page from './reference/glyph-checker.html?raw';

/** The legacy logic object. Untyped on purpose: tests compare its outputs to the typed port. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the oracle is plain JS evaluated at run time
export type LegacyGlyphLogic = Record<string, any>;

const START = '(function () {';
const UI_MARKER = '\n * UI.';

/** The logic IIFE: from its first line to the `})();` that precedes the UI comment block. */
export function legacyGlyphSource(html: string = page): string {
  const start = html.indexOf(START);
  const ui = html.indexOf(UI_MARKER, start);
  if (start < 0 || ui < 0) throw new Error('glyph-checker.html: logic block not found');
  const end = html.lastIndexOf('})();', ui);
  if (end < start) throw new Error('glyph-checker.html: end of the logic block not found');
  return html.slice(start, end + '})();'.length);
}

let cached: LegacyGlyphLogic | undefined;

/** Evaluates the logic block against a bare `window` object and returns what it exports. */
export function legacyGlyphs(): LegacyGlyphLogic {
  if (cached) return cached;
  const window: { GlyphLogic?: LegacyGlyphLogic } = {};
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the legacy page is the point of the oracle
  const run = new Function('window', legacyGlyphSource()) as (w: typeof window) => void;
  run(window);
  if (!window.GlyphLogic) throw new Error('glyph-checker.html: GlyphLogic was not exported');
  cached = window.GlyphLogic;
  return cached;
}
