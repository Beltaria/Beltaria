// Test oracle: the legacy ore editor's scripts, run as is in Node. The page is read, never
// modified. The model is its own IIFE; the screen script is evaluated with its start-up call
// replaced by one assignment that exposes the pure helpers it keeps inside (no DOM is touched
// before start-up). js-yaml is the same 4.1.0 the page loads.
import * as jsyaml from 'js-yaml';
import page from '../../../ores-editor.html?raw';
import spec from '../../../tests/ores-editor.spec.js?raw';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the oracle is plain JS evaluated at run time
export type Legacy = Record<string, any>;

const UI_HELPERS = [
  'cloneRaw', 'setKey', 'numberOrText', 'listOf', 'rangeOf', 'showVal', 'rangeText', 'uniqueId', 'toolMode',
  'worldsMode', 'frameRect', 'currentFrame', 'fmt', 'norm', 'st',
];

/** Line breaks as the browser's HTML parser and JS template literals see them: LF only. */
function slice(raw: string, from: string, to: string, what: string): string {
  const text = raw.replace(/\r\n?/g, '\n');
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`${what} : introuvable`);
  return text.slice(start, end + to.length);
}

/** The page's model script: the `OresModel` IIFE. */
export function legacyOresModelSource(): string {
  return slice(page, 'const OresModel = (() => {', '\n})();', 'OresModel');
}

let model: Legacy | null = null;

/** The legacy model (`window.OresModel`), evaluated once. */
export function legacyOres(): Legacy {
  if (model) return model;
  const src = legacyOresModelSource() + '\nreturn OresModel;';
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluating the legacy page is the point of the oracle
  const run = new Function('window', src) as (w: unknown) => Legacy;
  model = run({ jsyaml });
  return model;
}

/** A fresh copy of the screen script's pure helpers, plus its state object `st`. */
export function legacyOresUi(): Legacy {
  const body = slice(page, 'window.OresEditor = (() => {', '\n})();', 'OresEditor');
  const start = '\n    init();\n';
  if (!body.includes(start)) throw new Error('OresEditor : appel init() introuvable');
  const src = body.replace(start, `\n    window.__oresUi = { ${UI_HELPERS.join(', ')} };\n`);
  const window: Record<string, unknown> = { OresModel: legacyOres() };
  const document = { getElementById: () => { throw new Error('DOM non simulé'); } };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs the legacy page's own script, read from the repo
  const run = new Function('window', 'document', src) as (w: unknown, d: unknown) => void;
  run(window, document);
  return window.__oresUi as Legacy;
}

/** A `const NAME = <literal>;` of the legacy spec, evaluated (its inputs and recorded verdicts). */
export function legacySpecConst(name: string, end: string): unknown {
  const text = slice(spec, `const ${name} = `, end, name);
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- reads a data literal of the repo's own spec
  return (new Function(text + `\nreturn ${name};`) as () => unknown)();
}
