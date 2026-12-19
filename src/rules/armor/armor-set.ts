// Rules of an armour set folder armor/<set>/ as the pack build reads it: the two layer textures,
// their names and sizes, the piece icons, the files it ignores; and finding the set in a list of
// dropped paths. File names and sizes come from the user's files: untrusted, never thrown on.
export const ARMOR_ID_RE = /^[a-z0-9_.-]+$/;
export const PIECES = Object.freeze(['helmet', 'chestplate', 'leggings', 'boots'] as const);
export type Piece = (typeof PIECES)[number];
const LAYER_NAME = /^layer(_\d+)?\.png(\.mcmeta)?$/;

/** French name of each piece, for the icon list. */
export const PIECE_LABELS: Readonly<Record<Piece, string>> = Object.freeze({
  helmet: 'casque', chestplate: 'plastron', leggings: 'jambières', boots: 'bottes',
});

/** The three upload slots and the file each one fills. */
export const SLOT_NAMES = Object.freeze({ '1': 'layer_1.png', '2': 'layer_2.png', both: 'layer.png' } as const);

export type ArmorLevel = 'error' | 'warn' | 'info' | 'ok';
export type ArmorCode =
  | 'set-id-missing' | 'set-id-invalid' | 'layer-name' | 'no-layer' | 'layer-missing' | 'layer-shared'
  | 'layers-ok' | 'layer-unused' | 'layer-size' | 'file-ignored';

export interface ArmorMessage {
  readonly level: ArmorLevel;
  readonly code: ArmorCode;
  readonly text: string;
}

export type IconSource = 'armor' | 'items' | null;

export interface ArmorInput {
  readonly setId: string;
  /** Names of the files in armor/<set>/. */
  readonly files: readonly string[];
  /** Pieces that have an items/<set>_<piece>/texture.png. */
  readonly itemIcons: readonly string[];
  /** Decoded size [width, height] of each image, by file name. */
  readonly sizes: ReadonlyMap<string, readonly [number, number]>;
}

export interface ArmorReport {
  readonly messages: readonly ArmorMessage[];
  readonly ok: boolean;
  readonly errors: readonly string[];
  /** [layer 1 file, layer 2 file], or null when the build would refuse the set. */
  readonly layers: readonly [string, string] | null;
  readonly icons: Readonly<Record<Piece, IconSource>>;
}

const isLayerFile = (name: string): boolean => name.startsWith('layer') && (name.endsWith('.png') || name.endsWith('.png.mcmeta'));

/** Format 1.8 layers: 64x32 or an HD multiple (128x64, 256x128...). */
export function validLayerSize(width: number, height: number): boolean {
  return width % 64 === 0 && width === height * 2;
}

export function validateArmorSet(input: ArmorInput): ArmorReport {
  const { setId, files } = input;
  const itemIcons = new Set(input.itemIcons);
  const out: ArmorMessage[] = [];
  const add = (level: ArmorLevel, code: ArmorCode, text: string): void => {
    out.push({ level, code, text });
  };
  const what = `pack.json : armor.${setId || '<set>'}`;
  const folder = `armor/${setId || '<set>'}`;

  if (!setId) add('error', 'set-id-missing', "Nom du set requis : c'est le dossier armor/<set>/ et le préfixe des pièces (<set>_helmet…).");
  else if (!ARMOR_ID_RE.test(setId)) add('error', 'set-id-invalid', `${what} : identifiant invalide, attendu en minuscules sur [a-z0-9_.-] - c'est un nom de dossier et une valeur de marqueur`);

  // Only .png / .png.mcmeta starting with "layer" count as layers.
  const layers = new Map<string, string>();
  for (const name of files) {
    if (!isLayerFile(name)) continue;
    if (!LAYER_NAME.test(name)) {
      add('error', 'layer-name', `${what} : ${name} attendu sous la forme layer[_<n>].png[.mcmeta]`);
      continue;
    }
    layers.set(name.slice('layer'.length), name);
  }
  // Each layer n uses layer_n.png, else layer.png; neither refuses the set.
  let resolved: [string, string] | null = null;
  if (layers.size === 0) {
    add('error', 'no-layer', `${what} : aucune couche layer.png dans ${folder}`);
  } else {
    const found: string[] = [];
    for (let layer = 1; layer <= 2; layer++) {
      const numbered = `_${String(layer)}.png`;
      const name = layers.get(numbered) ?? layers.get('.png');
      if (name === undefined) {
        add('error', 'layer-missing', `${what} : layer${numbered} absente dans ${folder} ; fournir layer_1.png et layer_2.png, ou layer.png seule pour les deux`);
        break;
      }
      found.push(name);
    }
    const [l1, l2] = found;
    if (l1 !== undefined && l2 !== undefined) {
      resolved = [l1, l2];
      if (l1 === l2) add('ok', 'layer-shared', `${l1} sert aux deux couches.`);
      else add('ok', 'layers-ok', `Couche 1 : ${l1} · couche 2 : ${l2}.`);
      for (const [suffix, name] of layers) {
        if (!resolved.includes(name) && !suffix.endsWith('.mcmeta')) add('info', 'layer-unused', `${name} : copiée dans le pack mais citée par aucune couche.`);
      }
    }
  }
  for (const name of new Set(resolved ?? [])) {
    const size = input.sizes.get(name);
    if (size && (size[0] % 64 !== 0 || size[0] !== size[1] * 2)) {
      add('warn', 'layer-size', `${name} : ${String(size[0])}x${String(size[1])}, attendu 64x32 ou un multiple (128x64, 256x128…).`);
    }
  }
  for (const name of files) {
    if (!isLayerFile(name) && !PIECES.some((p) => name === p + '.png')) add('info', 'file-ignored', `${name} : ignoré par BC dans armor/<set>/.`);
  }
  const icons = {} as Record<Piece, IconSource>;
  for (const piece of PIECES) {
    icons[piece] = files.includes(piece + '.png') ? 'armor' : itemIcons.has(piece) ? 'items' : null;
  }
  const errors = out.filter((m) => m.level === 'error');
  return { messages: out, ok: errors.length === 0, errors: errors.map((m) => m.text), layers: resolved, icons };
}

export interface LocatedSet {
  readonly setId: string;
  /** File name in armor/<set>/ -> its path in the drop. */
  readonly files: ReadonlyMap<string, string>;
  /** Piece -> path of items/<set>_<piece>/texture.png. */
  readonly itemIcons: ReadonlyMap<string, string>;
  /** The other sets found, which are not loaded (one set at a time). */
  readonly otherSets: readonly string[];
}

/** Path cleaned the way the page does: backslashes to slashes, empty segments dropped. */
export function normalisePath(path: string): string {
  return path.replace(/\\/g, '/').split('/').filter(Boolean).join('/');
}

/**
 * Finds the set in a list of paths (a dropped folder, a zip, a pack source tree): the first
 * armor/<id>/<file> by sorted id; failing that, <id>/<file> or loose files under `fallbackId`.
 */
export function locateArmorSet(paths: readonly string[], fallbackId: string): LocatedSet {
  const clean = paths.map((p) => p.replace(/\\/g, '/').split('/').filter(Boolean));
  const sets = new Map<string, Map<string, string>>();
  const put = (id: string, name: string, path: string): void => {
    let m = sets.get(id);
    if (!m) { m = new Map(); sets.set(id, m); }
    m.set(name, path);
  };
  const itemsDirs = new Map<string, string>();
  for (const parts of clean) {
    const ai = parts.lastIndexOf('armor');
    if (ai >= 0 && parts.length === ai + 3) put(parts[ai + 1] as string, parts[ai + 2] as string, parts.join('/'));
    const ii = parts.lastIndexOf('items');
    if (ii >= 0 && parts.length === ii + 3 && parts[ii + 2] === 'texture.png') itemsDirs.set(parts[ii + 1] as string, parts.join('/'));
  }
  if (sets.size === 0) {
    for (const parts of clean) {
      if (parts.length === 2) put(parts[0] as string, parts[1] as string, parts.join('/'));
      else if (parts.length === 1) put(fallbackId, parts[0] as string, parts[0] as string);
    }
  }
  const ids = [...sets.keys()].sort();
  const setId = ids[0] ?? fallbackId;
  const itemIcons = new Map<string, string>();
  for (const piece of PIECES) {
    const p = itemsDirs.get(`${setId}_${piece}`);
    if (p) itemIcons.set(piece, p);
  }
  return { setId, files: sets.get(setId) ?? new Map<string, string>(), itemIcons, otherSets: ids.slice(1) };
}

/** Set id guessed from a dropped zip's name ("Sanguin.ZIP" -> "sanguin"), else the typed id. */
export function fallbackSetId(zipName: string | undefined, typedId: string): string {
  return zipName === undefined ? typedId : zipName.replace(/\.zip$/i, '').toLowerCase();
}

/** "Un set à la fois" note, or null with a single set. */
export function otherSetsText(otherSets: readonly string[]): string | null {
  return otherSets.length ? `Un set à la fois : ${otherSets.join(', ')} non chargé(s).` : null;
}

/** The status line under an upload slot. */
export function slotStatusText(slot: '1' | '2' | 'both', labels: { readonly layer1?: string; readonly layer2?: string; readonly shared?: string }): string {
  const own = slot === '1' ? labels.layer1 : slot === '2' ? labels.layer2 : labels.shared;
  if (own !== undefined) return '✅ ' + own;
  if (slot !== 'both' && labels.shared !== undefined) return '✅ ' + labels.shared + ' (layer.png, sert aux deux couches)';
  return 'Aucun fichier';
}

export function uploadRejectionText(fileName: string, size: { readonly width: number; readonly height: number } | null): string {
  return size === null
    ? '❌ ' + fileName + ' : image illisible'
    : '❌ ' + fileName + ' : ' + String(size.width) + 'x' + String(size.height) + ' (attendu 64x32 ou un multiple : 128x64, 256x128...)';
}

/** One line of the icon list. */
export function iconLine(setId: string, piece: Piece, source: IconSource): string {
  const label = PIECE_LABELS[piece];
  if (source === 'armor') return `✅ ${piece}.png (${label}) → règle ${setId || '<set>'}_${piece}`;
  if (source === 'items') return `✅ items/${setId}_${piece}/texture.png (${label})`;
  return `○ ${piece}.png absente : le ${label} garde son icône vanilla`;
}

export function armorSummaryText(setId: string, messages: readonly { readonly level: ArmorLevel }[]): { readonly state: 'error' | 'warn' | 'ok'; readonly text: string } {
  const nErr = messages.filter((m) => m.level === 'error').length;
  const nWarn = messages.filter((m) => m.level === 'warn').length;
  if (nErr) return { state: 'error', text: `❌ ${String(nErr)} erreur(s) : BeltariaContent refuserait ce set.` };
  if (nWarn) return { state: 'warn', text: `⚠️ Accepté par BC, ${String(nWarn)} avertissement(s).` };
  return { state: 'ok', text: `✅ armor/${setId}/ prêt pour BeltariaContent.` };
}

export const NOTHING_LOADED = 'Importez des couches ou un set.';

export function exportButtonLabel(setId: string): string {
  return `⬇ Zip armor/${setId || '<set>'}/`;
}

export class ArmorExportError extends Error {
  override readonly name = 'ArmorExportError';
}

/**
 * The zip of the set: the layer files and piece icons the build reads, sorted, then the item
 * icons, original bytes. Refuses a set the build would refuse, with its first error.
 */
export function armorExportEntries(
  setId: string,
  files: ReadonlyMap<string, Uint8Array>,
  itemIcons: ReadonlyMap<string, Uint8Array>,
  report: ArmorReport,
): { name: string; data: Uint8Array }[] {
  if (!report.ok) throw new ArmorExportError(report.errors[0] ?? 'Set refusé.');
  const names = [...files.keys()].filter((n) => LAYER_NAME.test(n) || PIECES.some((p) => n === p + '.png')).sort();
  const entries = names.map((n) => ({ name: `armor/${setId}/${n}`, data: files.get(n) as Uint8Array }));
  for (const [piece, bytes] of itemIcons) entries.push({ name: `items/${setId}_${piece}/texture.png`, data: bytes });
  return entries;
}

/** Zip entries that are files (directory entries end with '/'). */
export function zipFileEntries<T extends { readonly name: string }>(entries: Iterable<T>): T[] {
  return [...entries].filter((e) => !e.name.endsWith('/'));
}
