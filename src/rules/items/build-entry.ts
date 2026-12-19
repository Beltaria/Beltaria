// Assembling one entry in the plugin's order: read the pack.json entry, list the entry folder's
// textures, then either a flat texture or model.json read, merged and retextured.
import { fr, has, isObj, ItemRuleError, type Problem, type Vec3 } from './common';
import { CONTEXTS, DEFAULT_FOLDERS, LIMITS, type Context, type Entry, type Fits, type Model } from './constants';
import { mergeEntry, overridesOf, type Merged } from './fit';
import { readModel } from './model-reader';
import { readEntry } from './pack-entry';

export interface TextureFiles {
  /** Suffixes after "texture": ".png", ".png.mcmeta", "_2.png"... */
  readonly suffixes: ReadonlySet<string>;
  readonly problems: readonly Problem[];
}

/** Texture files of an entry folder, from its file names: texture[_<n>].png[.mcmeta] only. */
export function textureFiles(names: readonly string[], what: string): TextureFiles {
  const problems: Problem[] = [];
  const suffixes = new Set<string>();
  names.forEach((name) => {
    if (!name.startsWith('texture') || (!name.endsWith('.png') && !name.endsWith('.png.mcmeta'))) return;
    const suffix = name.slice('texture'.length);
    if (suffix !== '.png' && suffix !== '.png.mcmeta' && !/^_\d+(\.png|\.png\.mcmeta)$/.test(suffix)) {
      problems.push({ text: `${what} : ${name} attendu sous la forme texture[_<n>].png[.mcmeta]` });
      return;
    }
    suffixes.add(suffix);
  });
  return { suffixes, problems };
}

/** model.json textures must be ./texture[_<n>] and present in the folder. */
export function retextureProblems(model: Model, suffixes: ReadonlySet<string>, what: string): Problem[] {
  const problems: Problem[] = [];
  Object.keys(model.textures).forEach((key) => {
    const value = model.textures[key] ?? '';
    if (value !== './texture' && !value.startsWith('./texture_')) {
      problems.push({ text: `${what} : texture « ${key} » attendue en ./texture[_<n>], reçu ${value}` });
      return;
    }
    const rest = value.slice('./texture'.length);
    if (!suffixes.has(rest + '.png')) {
      problems.push({ text: `${what} : texture « ${key} » cite ${value}, mais texture${rest}.png est absent du dossier de l'entrée` });
    }
  });
  return problems;
}

/** A display component pack.json imposes, with model.json's value and the final one. */
export interface Overridden {
  readonly ctx: Context;
  readonly comp: 'rotation' | 'translation' | 'scale';
  readonly model: Vec3 | null;
  readonly final: Vec3;
}

export interface BuildResult {
  readonly ok: boolean;
  /** Texture only, no model.json: the client keeps the vanilla model. */
  readonly flat: boolean;
  readonly ore?: true;
  readonly errors: readonly Problem[];
  readonly warnings: readonly Problem[];
  readonly notes: readonly Problem[];
  readonly entry: Entry | null;
  readonly model: Model | null;
  readonly merged: Merged | null;
  readonly overrides: readonly string[];
  readonly overridden: readonly Overridden[];
  /** Contexts the written model carries. */
  readonly written: readonly Context[];
}

export interface BuildInput {
  readonly category: string;
  readonly id: string;
  /** pack.json's entry; absent or null means {}. */
  readonly entry?: unknown;
  /** Output folder when `folders` is not given. */
  readonly folder?: string | null;
  /** pack.json's `folders` object; given, it decides the folder. */
  readonly folders?: Readonly<Record<string, unknown>> | null;
  /** model.json's text, null when the folder has none. */
  readonly modelText: string | null;
  /** File names of the entry folder. */
  readonly files?: readonly string[] | null;
}

interface MutableResult {
  ok: boolean;
  flat: boolean;
  errors: Problem[];
  warnings: Problem[];
  notes: Problem[];
  entry: Entry | null;
  model: Model | null;
  merged: Merged | null;
  overrides: string[];
  overridden: Overridden[];
  written: Context[];
}

function emptyResult(): MutableResult {
  return { ok: false, flat: false, errors: [], warnings: [], notes: [], entry: null, model: null, merged: null, overrides: [], overridden: [], written: [] };
}

const OTHER_CONTEXT_NAMES = /^(thirdperson|firstperson)_(lefthand|righthand)$|^(ground|fixed|gui|head)s$/;
const SLOT_FIELDS: readonly string[] = ['rotation', 'translation', 'scale', 'front', 'fit', 'turn'];

/** "ctx.comp" overrides paired with model.json's and the merged values. */
export function overriddenOf(overrides: readonly string[], model: Model, merged: Merged): Overridden[] {
  return overrides.map((s) => {
    const [ctx, comp] = s.split('.') as [Context, Overridden['comp']];
    const m = model.display[ctx];
    const final = merged.display[ctx];
    if (!final) throw new ItemRuleError(`display.${ctx} absent du modèle fusionné`);
    return { ctx, comp, model: m ? [...m[comp]] : null, final: [...final[comp]] };
  });
}

/** Warning for every `fit` above one slot: accepted, the icon spills over the neighbours. */
export function fitWarnings(fits: Fits): Problem[] {
  const out: Problem[] = [];
  CONTEXTS.forEach((c) => {
    const s = fits.slots[c];
    if (s && s.fit > LIMITS.SLOT_SIZE) {
      out.push({ text: `${c}.fit = ${fr(s.fit)} px : au-delà de 16, l'icône déborde sur les cases voisines (choix d'apparence, accepté par BC)` });
    }
  });
  return out;
}

/** The whole assembly of one entry. Errors are collected, never thrown. */
export function buildEntry(o: BuildInput): BuildResult {
  const res = emptyResult();
  const what = `pack.json : ${o.category}.${o.id}`;
  let folder: unknown = o.folder ?? null;
  if (o.folders) {
    folder = has(o.folders, o.category) ? o.folders[o.category] : (DEFAULT_FOLDERS[o.category] ?? null);
    if (folder == null) {
      res.errors.push({ text: `pack.json : folders.${o.category} : dossier de sortie attendu sous mcpatcher/cit pour les entrées de ${o.category}` });
      return res;
    }
    if (typeof folder !== 'string' || !folder) {
      res.errors.push({ text: `pack.json : folders : « ${o.category} » : chaîne non vide attendue` });
      return res;
    }
  }
  const raw = o.entry || {};
  let entry: Entry;
  try {
    entry = readEntry(o.category, o.id, raw, folder as string | null);
  } catch (e) {
    if (!(e instanceof ItemRuleError)) throw e;
    res.errors.push({ text: e.message });
    return res;
  }
  res.entry = entry;
  if (isObj(raw)) {
    Object.keys(raw).forEach((k) => {
      if (OTHER_CONTEXT_NAMES.test(k)) {
        res.warnings.push({ text: `« ${k} » n'est pas un contexte 1.8 : BC l'ignore sans rien dire (seuls ${CONTEXTS.join(', ')})` });
      }
      CONTEXTS.forEach((c) => {
        const value = raw[c];
        if (k === c && isObj(value)) {
          Object.keys(value).forEach((sub) => {
            if (!SLOT_FIELDS.includes(sub)) {
              res.warnings.push({ text: `${c}.${sub} : clé inconnue, ignorée par BC (conservée à l'export)` });
            }
          });
        }
      });
    });
  }
  res.overrides = overridesOf(entry.fits);
  const files = o.files ?? [];
  const tex = textureFiles(files, what);
  const states = files.filter((n) => n.startsWith('bow_') && n.endsWith('.png'));
  if (o.modelText == null) {
    if (!tex.suffixes.size && !states.length) {
      res.errors.push({ text: `${what} : ni model.json ni texture.png dans le dossier de l'entrée` });
      return res;
    }
    res.errors.push(...tex.problems);
    res.flat = true;
    res.ok = !res.errors.length;
    res.notes.push({
      text: 'Texture plate (pas de model.json) : règle CIT texture=, le client garde le modèle vanilla de la matière et ses placements vanilla, rien à régler.',
    });
    if (Object.keys(entry.fits.slots).length || entry.fits.hasShift) {
      res.warnings.push({ text: "Les réglages d'affichage / shift de cette entrée sont lus mais jamais appliqués : sans model.json, BC n'a pas de modèle à ajuster." });
    }
    return res;
  }
  if (tex.problems.length) {
    res.errors.push(...tex.problems);
    return res;
  }
  let model: Model;
  try {
    model = readModel(o.modelText);
  } catch (e) {
    if (!(e instanceof ItemRuleError)) throw e;
    res.errors.push({ text: `model.json : ${e.message}` });
    return res;
  }
  res.model = model;
  const merged = mergeEntry(model, entry.fits, o.id);
  res.merged = merged;
  res.errors.push(...merged.problems);
  res.errors.push(...retextureProblems(model, tex.suffixes, 'model.json'));
  res.written = CONTEXTS.filter((c) => merged.display[c]);
  res.overridden = overriddenOf(res.overrides, model, merged);
  if (res.overrides.length) {
    res.notes.push({ text: `pack.json impose, et model.json ne peut rien y changer : ${res.overrides.map((s) => 'display.' + s).join(', ')}` });
  }
  res.warnings.push(...fitWarnings(entry.fits));
  res.ok = !res.errors.length;
  return res;
}
