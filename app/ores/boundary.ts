// Screen-boundary checks for the ore editor. The rules in src/rules/ores port the old page as it is;
// these close only the defects that would give a wrong or dangerous output: an unsafe download name,
// an unsafe path from an archive, an id naming a special folder, and a line edit whose text would not
// read back to the values the form asked for.
import { entryNameProblem } from '../../src/core/entry-name';
import { deepEq } from '../../src/rules/ores/edit';
import { load } from '../../src/rules/ores/yaml';
import { hasOwn } from '../../src/rules/ores/values';

const SAFE_YAML_NAME = /^[A-Za-z0-9_][A-Za-z0-9 _.()-]{0,99}\.ya?ml$/i;
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** The name a download gets: the loaded file's own name when it is a plain YAML file name, else ores.yml. */
export function downloadName(fileName: string): string {
  if (!SAFE_YAML_NAME.test(fileName) || fileName.includes('..') || / \./.test(fileName)) return 'ores.yml';
  const stem = fileName.split('.')[0] ?? '';
  return WINDOWS_DEVICE.test(stem.trim()) ? 'ores.yml' : fileName;
}

/** Why an ore id cannot be used, beyond the plugin's own rules, or null. */
export function reservedIdProblem(id: string): string | null {
  if (id === '.' || id === '..') return `l'identifiant « ${id} » désigne un dossier spécial`;
  if (WINDOWS_DEVICE.test(id)) return `l'identifiant « ${id} » est un nom de périphérique réservé sous Windows : son dossier de pack ne pourrait pas exister`;
  return null;
}

/** Why a path from an archive is not a safe relative path, or null. */
export function pathProblem(path: string): string | null {
  return entryNameProblem(path);
}

/** What a form action meant to change in the file. */
export type Change =
  | { readonly kind: 'set'; readonly id: string; readonly raw: unknown }
  | { readonly kind: 'remove'; readonly id: string }
  | { readonly kind: 'rename'; readonly id: string; readonly to: string };

function expected(data: Readonly<Record<string, unknown>>, change: Change): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (k !== change.id) next[k] = v;
    else if (change.kind === 'set') next[k] = change.raw;
    else if (change.kind === 'rename') next[change.to] = v;
  }
  if (change.kind === 'set' && !hasOwn(data, change.id)) next[change.id] = change.raw;
  return next;
}

function differing(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => !hasOwn(a, k) || !hasOwn(b, k) || !deepEq(a[k], b[k]));
}

/**
 * Why the text a line edit produced is refused, or null. When the text before the edit read as YAML,
 * the text after it must read back to exactly the old values with the change applied; otherwise the
 * download would carry values nobody chose. A text that did not read before is the user's to fix.
 */
export function editProblem(before: string, after: string, change: Change): string | null {
  const was = load(before);
  if (was.kind !== 'ok') return null;
  const want = expected(was.data, change);
  const now = load(after);
  if (now.kind === 'ok' && deepEq(now.data, want)) return null;
  const where = now.kind === 'ok' ? ` (entrée(s) touchée(s) : ${differing(now.data, want).join(', ')})` : ' (le fichier deviendrait illisible)';
  return 'Modification refusée : le texte produit ne se relirait pas avec les mêmes valeurs' + where +
    '. Le texte est gardé tel quel ; corrigez-le directement dans la zone « ores.yml modifié ».';
}
