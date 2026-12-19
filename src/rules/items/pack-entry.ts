// Reading one entry of pack.json (category.id -> settings) the way the content plugin reads it:
// identifier, material, output folder, marker, shift and one SlotFit per display context.
import { at, fail, fr, has, isObj, type JsonObject, type Vec3 } from './common';
import { CONTEXTS, ID_PATTERN, LIMITS, type Context, type Entry, type Fits, type SlotFit } from './constants';
import { finite } from './model-reader';

const f = Math.fround;

function fNumber(raw: unknown, what: string): number {
  if (typeof raw !== 'number') fail(`${what} : nombre attendu`);
  return f(raw);
}
function fFloats(raw: unknown, what: string): Vec3 {
  if (!Array.isArray(raw)) fail(`${what} : tableau de trois nombres attendu`);
  const a = raw as readonly unknown[];
  if (a.length !== 3) fail(`${what} : trois nombres attendus, reçu ${String(a.length)}`);
  const n = a.map((v, i) => fNumber(v, `${what}[${String(i)}]`));
  return [at(n, 0), at(n, 1), at(n, 2)];
}
function fBool(raw: unknown, what: string): boolean {
  if (typeof raw !== 'boolean') fail(`${what} : true ou false attendu`);
  return raw;
}
/** A triplet, or a list of triplets applied in order. */
function fTurns(raw: unknown, what: string): Vec3[] {
  if (!Array.isArray(raw) || raw.length === 0) fail(`${what} : triplet, ou liste de triplets, attendu`);
  const a = raw as readonly unknown[];
  if (Array.isArray(a[0])) return a.map((t, i) => fFloats(t, `${what}[${String(i)}]`));
  return [fFloats(a, what)];
}

/** One context's settings: `front` excludes `rotation`, `fit` excludes `translation` and `scale`. */
export function readSlotFit(raw: JsonObject, path: string): SlotFit {
  const rotation = has(raw, 'rotation') ? fFloats(raw.rotation, path + '.rotation') : null;
  const front = has(raw, 'front') && fBool(raw.front, path + '.front');
  if (front && rotation) fail(`${path} : « front » et « rotation » s'excluent (front impose la rotation -30 / 135 / 0)`);
  let translation: Vec3 | null = null;
  let scale: Vec3 | null = null;
  let fit = 0;
  if (has(raw, 'fit')) {
    if (has(raw, 'translation') || has(raw, 'scale')) {
      fail(`${path} : « fit » calcule translation et scale, ne pas les donner aussi`);
    }
    fit = fNumber(raw.fit, path + '.fit');
    if (Number.isNaN(fit) || fit <= 0 || fit > LIMITS.MAX_FIT) {
      fail(`${path} : fit ${fr(fit)} hors de ]0 ; 32] pixels`);
    }
  } else {
    translation = has(raw, 'translation') ? fFloats(raw.translation, path + '.translation') : null;
    scale = has(raw, 'scale') ? fFloats(raw.scale, path + '.scale') : null;
  }
  if (rotation) finite(rotation, `${path} : rotation`);
  if (translation) finite(translation, `${path} : translation`);
  if (scale) finite(scale, `${path} : echelle`);
  const turns = has(raw, 'turn') ? fTurns(raw.turn, path + '.turn').map((t, i) => finite(t, `${path} : pivot ${String(i)}`)) : [];
  return { rotation, translation, scale, fit, front, turns };
}

/** Shift plus one SlotFit per context present. */
export function readFits(settings: JsonObject, what: string): Fits {
  const shift = has(settings, 'shift') ? fFloats(settings.shift, what + '.shift') : null;
  if (shift) finite(shift, `${what} : décalage`);
  const slots: Partial<Record<Context, SlotFit>> = {};
  for (const ctx of CONTEXTS) {
    if (!has(settings, ctx)) continue;
    const path = `${what}.${ctx}`;
    const value = settings[ctx];
    if (!isObj(value)) fail(`${path} : objet attendu`);
    slots[ctx] = readSlotFit(value, path);
  }
  return { shift: shift ?? [0, 0, 0], hasShift: !!shift, slots };
}

/** A relative path inside the pack: no backslash, no leading or trailing slash, no empty or dot segment. */
export function checkRelative(raw: string, what: string): void {
  if (!raw) fail(`${what} vide`);
  if (raw.includes('\\')) fail(`${what} : antislash interdit dans un pack, reçu ${raw}`);
  if (raw.startsWith('/') || raw.endsWith('/')) fail(`${what} : chemin relatif attendu, sans barre au début ni à la fin, reçu ${raw}`);
  if (raw.includes('//')) fail(`${what} : segment vide dans ${raw}`);
  if (raw.split('/').some((s) => s === '.' || s === '..')) fail(`${what} : les segments relatifs sont interdits, reçu ${raw}`);
}

function descriptorText(settings: JsonObject, key: string, what: string): string {
  const v = settings[key];
  if (typeof v !== 'string' || v === '') fail(`${what} : « ${key} » : chaîne non vide attendue`);
  return v;
}

/**
 * Reads pack.json's entry `category.id`. `folder` is the category's output folder
 * (folders.<category>), null when unknown (no pack.json).
 */
export function readEntry(category: string, id: string, raw: unknown, folder: string | null): Entry {
  const what = `pack.json : ${category}.${id}`;
  if (!ID_PATTERN.test(id)) fail(`${what} : identifiant invalide, attendu en minuscules sur [a-z0-9_.-] (nom de dossier et valeur de marqueur)`);
  if (!isObj(raw)) fail(`${what} : objet attendu`);
  let material: string | null = null;
  if (has(raw, 'material')) material = descriptorText(raw, 'material', what);
  else if (category === 'items') fail(`${what} : « material » attendu (l'item vanilla substitué)`);
  let target = folder;
  if (has(raw, 'folder')) target = descriptorText(raw, 'folder', what);
  if (target != null) checkRelative(target, `${what} : dossier CIT`);
  let marker = true;
  if (has(raw, 'marker')) {
    if (typeof raw.marker !== 'boolean') fail(`${what}.marker : true ou false attendu`);
    marker = raw.marker;
  }
  return { category, id, material, folder: target, marker, fits: readFits(raw, what) };
}
