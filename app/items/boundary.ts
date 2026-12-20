// The checks at the edge of the Items screen, made before a value is used: an entry id before it names a
// folder or a pack.json key, a number before it is written into pack.json. The shared rules keep the
// legacy behaviour (their ID_PATTERN accepts "..", their float writer prints "Infinity" for a value a
// Java float cannot hold); the screen refuses those values here, in French, so it never produces them.
import { ID_PATTERN } from '../../src/rules/items/constants';

/** Why an entry id cannot be used, or null when it can. */
export function idProblem(id: string): string | null {
  if (id === '') return 'Identifiant vide : indiquez le nom du dossier de l’entrée.';
  if (/^\.+$/.test(id)) return `Identifiant « ${id} » refusé : un nom fait seulement de points désigne un dossier parent ou le dossier lui-même, jamais une entrée.`;
  if (!ID_PATTERN.test(id)) return `Identifiant « ${id} » refusé : seulement a-z, 0-9, _, . et - (minuscules).`;
  return null;
}

/** True when the number survives the plugin's float writing (finite once rounded to a Java float). */
export function writableNumber(v: number): boolean {
  return Number.isFinite(v) && Number.isFinite(Math.fround(v));
}

/** The first number of a JSON value that pack.json cannot hold, with its path, or null. */
export function unwritableNumber(value: unknown, path = ''): { readonly path: string; readonly value: number } | null {
  if (typeof value === 'number') return writableNumber(value) ? null : { path, value };
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const found = unwritableNumber(value[i] as unknown, `${path}[${String(i)}]`);
      if (found) return found;
    }
    return null;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const found = unwritableNumber(v, path === '' ? k : `${path}.${k}`);
      if (found) return found;
    }
  }
  return null;
}

/** The French refusal for a value pack.json cannot hold, or null. */
export function numberProblem(value: unknown, what: string): string | null {
  const bad = unwritableNumber(value);
  if (!bad) return null;
  const where = bad.path === '' ? what : `${what}${bad.path.startsWith('[') ? '' : '.'}${bad.path}`;
  return `${where} : ${String(bad.value)} refusé, un nombre de pack.json doit tenir dans un flottant (de -3,4 × 10³⁸ à 3,4 × 10³⁸).`;
}
