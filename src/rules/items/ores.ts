// The "ores" section of pack.json. The key names the host block, like the ores/<host>/ folder; the
// ore's item is a full cube of the texture, held in third person like vanilla stone.
import { has, isObj, ItemRuleError, type Problem } from './common';
import { CONTEXTS, DEFAULT_ORES_FOLDER, type Entry, type Fits, type Model, type Transform } from './constants';
import { fitWarnings, overriddenOf, type BuildResult } from './build-entry';
import { mergeEntry, overridesOf } from './fit';
import { checkRelative, readFits } from './pack-entry';

export const ORE_HOSTS = Object.freeze([
  'smooth_stone',
  'smooth_sandstone',
  'smooth_quartz',
  'smooth_red_sandstone',
  'oak_wood',
  'spruce_wood',
  'birch_wood',
  'jungle_wood',
  'acacia_wood',
  'dark_oak_wood',
] as const);

/** The host a key names: case ignored, surrounding spaces removed; null when unknown. */
export function oreHost(id: unknown): string | null {
  if (id == null) return null;
  // Any value is stringified as the legacy page does; only the ten host names match.
  // eslint-disable-next-line @typescript-eslint/no-base-to-string
  const k = String(id).trim().toLowerCase();
  return (ORE_HOSTS as readonly string[]).includes(k) ? k : null;
}

/** Third-person view of vanilla stone (models/item/stone.json of the 1.8.9 client). */
export const ORE_THIRD_PERSON: Transform = Object.freeze({
  rotation: Object.freeze([10, -45, 170] as const),
  translation: Object.freeze([0, 1.5, -2.75] as const),
  scale: Object.freeze([0.375, 0.375, 0.375] as const),
});

/** Cube 0..16, six faces on #all, third-person display only. */
export function oreItemModel(host: string): Model {
  const face = (): { texture: string; uv: [number, number, number, number]; rotation: number } => ({ texture: '#all', uv: [0, 0, 16, 16], rotation: 0 });
  return {
    textures: { all: './' + host },
    elements: [{ from: [0, 0, 0], to: [16, 16, 16], rotation: null, faces: { north: face(), south: face(), east: face(), west: face(), up: face(), down: face() } }],
    display: {
      thirdperson: { rotation: [...ORE_THIRD_PERSON.rotation], translation: [...ORE_THIRD_PERSON.translation], scale: [...ORE_THIRD_PERSON.scale] },
    },
  };
}

export type OreFitsResult = { readonly fits: Fits } | { readonly error: ItemRuleError };

/** Settings of one ores key: { fits } or { error }. */
export function readOreFits(id: string, raw: unknown): OreFitsResult {
  const what = `pack.json : ores.${id}`;
  try {
    if (!oreHost(id)) throw new ItemRuleError(`${what} : aucun bloc hôte de ce nom. Hôtes possibles : ${ORE_HOSTS.join(', ')}`);
    if (!isObj(raw)) throw new ItemRuleError(`${what} : objet attendu`);
    return { fits: readFits(raw, what) };
  } catch (e) {
    if (!(e instanceof ItemRuleError)) throw e;
    return { error: e };
  }
}

/** Appended to every defect read before any entry: the plugin then refuses the whole pack. */
export const WHOLE_PACK = " : lu avant toute entrée, ce défaut refuse l'assemblage du pack ENTIER";

const FOLDER_NOT_TEXT = 'pack.json : folders : « ores » : chaîne non vide attendue';

/**
 * Defects of the ores section that block the whole pack: empty folders.ores, ores not an object,
 * unknown host, unreadable settings. `skip`: a key handled on its own.
 */
export function orePackProblems(pack: unknown, skip: string | null): Problem[] {
  const out: Problem[] = [];
  if (!isObj(pack)) return out;
  const folders = pack.folders;
  if (isObj(folders) && has(folders, 'ores') && (typeof folders.ores !== 'string' || !folders.ores)) {
    out.push({ text: FOLDER_NOT_TEXT + WHOLE_PACK });
  }
  if (!has(pack, 'ores')) return out;
  const ores = pack.ores;
  if (!isObj(ores)) {
    out.push({ text: 'pack.json : ores doit être un objet hôte -> réglages' + WHOLE_PACK });
    return out;
  }
  Object.keys(ores).forEach((k) => {
    if (k === skip) return;
    const r = readOreFits(k, ores[k]);
    if ('error' in r) out.push({ text: r.error.message + WHOLE_PACK });
  });
  return out;
}

export interface OreInput {
  /** The key, which names the host. */
  readonly id: string;
  /** pack.json's settings; absent or null means {}. */
  readonly entry?: unknown;
  /** False for a folder ores/<name>/ that pack.json does not declare. */
  readonly declared?: boolean;
  /** File names of ores/<id>/, null when not loaded. */
  readonly files?: readonly string[] | null;
  /** pack.json's `folders`, null without pack.json. */
  readonly folders?: Readonly<Record<string, unknown>> | null;
}

/** An ore's item as the plugin writes it: the cube model, then pack.json's settings merged in. */
export function buildOreEntry(o: OreInput): BuildResult {
  const errors: Problem[] = [];
  const warnings: Problem[] = [];
  const notes: Problem[] = [];
  const empty = { ok: false, flat: false, ore: true as const, errors, warnings, notes, entry: null, model: null, merged: null, overrides: [], overridden: [], written: [] };
  const id = o.id;
  const host = oreHost(id);
  if (!host && o.declared === false) {
    // A lone folder: only a note of the pack, which still assembles.
    warnings.push({ text: `ores/${id} : aucun bloc hôte de ce nom, BC saute ce dossier (note du pack). Hôtes possibles : ${ORE_HOSTS.join(', ')}` });
    return empty;
  }
  const r = readOreFits(id, o.entry || {});
  if ('error' in r) {
    errors.push({ text: r.error.message + WHOLE_PACK });
    return empty;
  }
  let folder: unknown = DEFAULT_ORES_FOLDER;
  if (o.folders && has(o.folders, 'ores')) {
    folder = o.folders.ores;
    if (typeof folder !== 'string' || !folder) {
      errors.push({ text: FOLDER_NOT_TEXT + WHOLE_PACK });
      return empty;
    }
  }
  const folderText = folder as string;
  try {
    checkRelative(folderText, 'pack.json : folders.ores : dossier CIT');
  } catch (e) {
    if (!(e instanceof ItemRuleError)) throw e;
    errors.push({ text: e.message });
    return empty;
  }
  // readOreFits accepted the key, so it names a host.
  const hostName = host ?? id;
  // The plugin looks the settings up under the host's exact name: another case is read but never applied.
  const applies = hostName === id;
  const entry: Entry = { category: 'ores', id, host: hostName, material: null, folder: folderText, marker: true, fits: r.fits };
  if (!applies) {
    warnings.push({
      text: `« ${id} » désigne l'hôte ${hostName} sans égard à la casse (accepté), mais BC cherche le réglage sous « ${hostName} » : il n'est jamais appliqué (note du pack : « aucun dossier ores/${id}/ avec sa texture, reglage sans effet »).`,
    });
  }
  if (o.files && !o.files.includes('texture.png')) {
    warnings.push({
      text: `ores/${id}/ sans texture.png : BC saute ce dossier (« ores/${id} : texture.png absente, dossier saute. »), aucun item n'est habillé et ce réglage est sans effet.`,
    });
  }
  const fits: Fits = applies ? r.fits : { shift: [0, 0, 0], hasShift: false, slots: {} };
  const overrides = overridesOf(fits);
  const model = oreItemModel(hostName);
  const merged = mergeEntry(model, fits, `ores.${id}`);
  errors.push(...merged.problems);
  const written = CONTEXTS.filter((c) => merged.display[c]);
  const overridden = overriddenOf(overrides, model, merged);
  notes.push({
    text: `Item du minerai : cube plein aux six faces de ores/${hostName}/texture.png, règle CIT sur le support marqué (base-item, marqueur = ${hostName}) ; la vue 3e personne de la pierre vanilla (models/item/stone.json) est recopiée par BC, les autres contextes gardent les défauts du client.`,
  });
  if (overrides.length) notes.push({ text: `pack.json remplace, composante par composante, la vue de la pierre : ${overrides.map((s) => 'display.' + s).join(', ')}` });
  warnings.push(...fitWarnings(fits));
  return { ok: !errors.length, flat: false, ore: true, errors, warnings, notes, entry, model, merged, overrides, overridden, written };
}
