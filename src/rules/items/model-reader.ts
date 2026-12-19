// Reading a model.json the way the content plugin reads it: the first defect stops the read with a
// French message. Numbers go through Math.fround because the plugin holds them as Java floats.
import { at, fail, fr, has, isObj, type JsonObject, type Vec3 } from './common';
import {
  CONTEXTS,
  FACE_DIRECTIONS,
  isContext,
  LIMITS,
  type Context,
  type Element,
  type ElementAxis,
  type ElementRotation,
  type Face,
  type FaceDirection,
  type Model,
  type Transform,
  type Uv,
} from './constants';

const f = Math.fround;

/** French wording of a JSON.parse failure; the line and column come from the engine's `position N`. */
export function jsonErrorFr(e: unknown, text: string): string {
  const message = e instanceof Error ? e.message : String(e);
  const m = /position (\d+)/.exec(message);
  if (m) {
    const pos = Number(m[1]);
    const before = text.slice(0, pos);
    const line = before.split('\n').length;
    const col = pos - before.lastIndexOf('\n');
    return `syntaxe incorrecte ligne ${String(line)}, colonne ${String(col)}`;
  }
  if (/end of (JSON|data)|Unexpected end/i.test(message)) return 'fin de texte inattendue (accolade ou crochet non fermé ?)';
  return `syntaxe incorrecte (${message})`;
}

export function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (e) {
    return fail(`${what} : JSON invalide, ${jsonErrorFr(e, text)}`);
  }
}

function rdObject(raw: unknown, what: string): JsonObject {
  if (!isObj(raw)) fail(`${what} : objet attendu`);
  return raw;
}
function rdArray(raw: unknown, what: string): readonly unknown[] {
  if (!Array.isArray(raw)) fail(`${what} : tableau attendu`);
  return raw;
}
function rdString(raw: unknown, what: string): string {
  if (typeof raw !== 'string') fail(`${what} : chaîne attendue`);
  return raw;
}
function rdNumber(raw: unknown, what: string): number {
  if (typeof raw !== 'number') fail(`${what} : nombre attendu`);
  return f(raw);
}
function rdBool(raw: unknown, what: string): boolean {
  if (typeof raw !== 'boolean') fail(`${what} : true ou false attendu`);
  return raw;
}
function rdFloats(raw: unknown, count: number, what: string): number[] {
  const a = rdArray(raw, what);
  if (a.length !== count) fail(`${what} : ${String(count)} nombres attendus, reçu ${String(a.length)}`);
  return a.map((v, i) => rdNumber(v, `${what}[${String(i)}]`));
}
function rdVec3(raw: unknown, what: string): Vec3 {
  const a = rdFloats(raw, 3, what);
  return [at(a, 0), at(a, 1), at(a, 2)];
}
function rdUv(raw: unknown, what: string): Uv {
  const a = rdFloats(raw, 4, what);
  return [at(a, 0), at(a, 1), at(a, 2), at(a, 3)];
}

/** Every value finite, else the error names the first bad index. */
export function finite<T extends readonly number[]>(arr: T, what: string): T {
  arr.forEach((v, i) => {
    if (!Number.isFinite(v)) fail(`${what} non finie à l'indice ${String(i)}`);
  });
  return arr;
}

/** One of the five allowed angles; compared like Java's Float.compare, so -0 is not 0. */
export function angleAllowed(a: number): boolean {
  return LIMITS.ALLOWED_ANGLES.some((x) => Object.is(f(x), a));
}

function isAxis(v: string): v is ElementAxis {
  return v === 'x' || v === 'y' || v === 'z';
}
function isDirection(v: string): v is FaceDirection {
  return (FACE_DIRECTIONS as readonly string[]).includes(v);
}

/** A corner must be finite and within [-16 ; 32]. */
export function checkCorner(c: readonly number[], what: string): void {
  c.forEach((v, i) => {
    if (!Number.isFinite(v)) fail(`${what} non fini à l'indice ${String(i)}`);
    if (v < LIMITS.MIN_COORDINATE || v > LIMITS.MAX_COORDINATE) {
      fail(`${what} hors bornes à l'indice ${String(i)} : ${fr(v)}, attendu entre -16 et 32`);
    }
  });
}

function readElement(raw: JsonObject, index: number): Element {
  const what = `elements[${String(index)}]`;
  const from = rdVec3(raw.from, what + '.from');
  const to = rdVec3(raw.to, what + '.to');
  let rotation: ElementRotation | null = null;
  if (has(raw, 'rotation')) {
    const spin = rdObject(raw.rotation, what + '.rotation');
    const rescale = has(spin, 'rescale') && rdBool(spin.rescale, what + '.rotation.rescale');
    const origin = rdVec3(spin.origin, what + '.rotation.origin');
    const axis = rdString(spin.axis, what + '.rotation.axis');
    if (!isAxis(axis)) fail(`${what}.rotation : axe de rotation inconnu « ${axis} » (x, y ou z en 1.8)`);
    const angle = rdNumber(spin.angle, what + '.rotation.angle');
    finite(origin, `${what}.rotation : origine de rotation`);
    if (!angleAllowed(angle)) fail(`${what}.rotation : angle ${fr(angle)} refusé, seuls -45 / -22,5 / 0 / 22,5 / 45 sont permis en 1.8`);
    rotation = { origin, axis, angle, rescale };
  }
  const faces: Partial<Record<FaceDirection, Face>> = {};
  const facesRaw = rdObject(raw.faces, what + '.faces');
  for (const key of Object.keys(facesRaw)) {
    const facePath = `${what}.faces.${key}`;
    const face = rdObject(facesRaw[key], facePath);
    let spin = 0;
    if (has(face, 'rotation')) {
      const v = rdNumber(face.rotation, facePath + '.rotation');
      if (v !== Math.trunc(v)) fail(`${facePath}.rotation : rotation entière attendue (0, 90, 180 ou 270), reçu ${fr(v)}`);
      spin = Math.trunc(v);
    }
    if (!isDirection(key)) fail(`${facePath} : face « ${key} » : direction inconnue`);
    const texture = rdString(face.texture, facePath + '.texture');
    const uv = rdUv(face.uv, facePath + '.uv');
    if (!texture) fail(`${facePath} : référence de texture vide`);
    finite(uv, `${facePath} : valeur UV`);
    if (!(LIMITS.FACE_ROTATIONS as readonly number[]).includes(spin)) {
      fail(`${facePath} : rotation de face ${String(spin)} refusée, seuls 0/90/180/270 sont permis`);
    }
    faces[key] = { texture, uv, rotation: spin };
  }
  checkCorner(from, `${what} : coin 'from'`);
  checkCorner(to, `${what} : coin 'to'`);
  if (!Object.keys(faces).length) fail(`${what} : élément sans face, le client en exige entre une et six`);
  return { from, to, rotation, faces };
}

/** Checks a display transform: finite values, scale strictly positive. */
export function displayTransform(rotation: Vec3, translation: Vec3, scale: Vec3, what: string): Transform {
  finite(rotation, `${what} : rotation`);
  finite(translation, `${what} : translation`);
  scale.forEach((v, i) => {
    if (!Number.isFinite(v)) fail(`${what} : échelle non finie à l'indice ${String(i)}`);
    if (v <= 0) fail(`${what} : échelle ${fr(v)} à l'indice ${String(i)}, strictement positive attendue (BC refuse 0 et les échelles négatives)`);
  });
  return { rotation: [...rotation], translation: [...translation], scale: [...scale] };
}

function readTransform(raw: JsonObject, what: string): Transform {
  const rotation = has(raw, 'rotation') ? rdVec3(raw.rotation, what + '.rotation') : ([0, 0, 0] as const);
  const translation = has(raw, 'translation') ? rdVec3(raw.translation, what + '.translation') : ([0, 0, 0] as const);
  const scale = has(raw, 'scale') ? rdVec3(raw.scale, what + '.scale') : ([1, 1, 1] as const);
  return displayTransform(rotation, translation, scale, what);
}

/**
 * Reads a model.json (text, or an already parsed value) and checks what the plugin checks after
 * reading. Throws an ItemRuleError at the first defect.
 */
export function readModel(text: unknown): Model {
  if (text == null || text === '') fail('model.json vide');
  const root = typeof text === 'string' ? parseJson(text, 'model.json') : text;
  if (!isObj(root)) fail('model.json : objet JSON attendu à la racine');
  if (has(root, 'parent')) {
    fail('model.json : modèle avec « parent » refusé, BC ne résout pas les parents : fournir un modèle complet (elements)');
  }
  const textures: Record<string, string> = {};
  if (has(root, 'textures')) {
    const t = rdObject(root.textures, 'textures');
    // A plain object, as in the legacy page: a "__proto__" key is dropped by the assignment.
    Object.keys(t).forEach((k) => {
      textures[k] = rdString(t[k], 'textures.' + k);
    });
  }
  const elements: Element[] = [];
  if (has(root, 'elements')) {
    rdArray(root.elements, 'elements').forEach((e, i) => elements.push(readElement(rdObject(e, `elements[${String(i)}]`), i)));
  }
  const display: Partial<Record<Context, Transform>> = {};
  if (has(root, 'display')) {
    const d = rdObject(root.display, 'display');
    for (const key of Object.keys(d)) {
      if (!isContext(key)) {
        fail(`display.${key} : contexte d'affichage inconnu en 1.8 (seuls ${CONTEXTS.join(', ')})`);
      }
      display[key] = readTransform(rdObject(d[key], 'display.' + key), 'display.' + key);
    }
  }
  if (!elements.length) fail('model.json : modèle sans aucun élément');
  for (const k of Object.keys(textures)) {
    if (!k) fail('model.json : nom de texture vide');
    if (!textures[k]) fail(`model.json : chemin vide pour la texture ${k}`);
  }
  elements.forEach((el, i) => {
    for (const [dir, face] of Object.entries(el.faces)) {
      const ref = face.texture;
      if (ref.charAt(0) !== '#') continue;
      if (!has(textures, ref.slice(1))) {
        fail(`élément ${String(i)}, face ${dir} : texture ${ref} absente de la table « textures », le modèle s'afficherait en damier`);
      }
    }
  });
  return { textures, elements, display };
}
