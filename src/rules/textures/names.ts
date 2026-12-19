// Naming rules for an animated or plain texture entry of the pack: entry categories, identifiers,
// texture file names, the destination folder and the names offered for download.
// Ported from the two texture pages (GIF to strip, animation forge); both carry the same rules.
// Every input here is typed by the user or read from their files: untrusted.

/** An identifier is a folder name, a marker value and a file name in the archive. */
export const ID_RE = /^[a-z0-9_.-]+$/;

/** The folder ores/<host>/ is named after the host block, not after the ore. */
export const ORE_HOSTS: readonly string[] = Object.freeze([
  'smooth_stone', 'smooth_sandstone', 'smooth_quartz', 'smooth_red_sandstone',
  'oak_wood', 'spruce_wood', 'birch_wood', 'jungle_wood', 'acacia_wood', 'dark_oak_wood',
]);

export interface TextureCategory {
  readonly id: string;
  /** French label shown in the category picker. */
  readonly label: string;
  /** True when texture_<n>.png is read in this category; ores/ only reads texture.png. */
  readonly numbered: boolean;
}

export const CATEGORIES: readonly TextureCategory[] = Object.freeze([
  Object.freeze({ id: 'items', label: 'items/ — item', numbered: true }),
  Object.freeze({ id: 'wings', label: 'wings/ — ailes', numbered: true }),
  Object.freeze({ id: 'auras', label: 'auras/ — aura', numbered: true }),
  Object.freeze({ id: 'motes', label: "motes/ — objet volant d'aura", numbered: true }),
  Object.freeze({ id: 'blocks', label: 'blocks/ — bloc décoratif', numbered: true }),
  Object.freeze({ id: 'ores', label: 'ores/ — minerai (bloc hôte)', numbered: false }),
]);

export function category(id: string): TextureCategory | null {
  return CATEGORIES.find((c) => c.id === id) ?? null;
}

/** Free name to a plausible identifier: lower case, accents dropped, runs of other characters to "_". */
export function sanitizeId(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Why an identifier would be refused or skipped, as data; `idProblemText` phrases it in French. */
export type IdProblem =
  | { readonly code: 'unknown-category'; readonly category: string }
  | { readonly code: 'missing-host' }
  | { readonly code: 'missing-id' }
  | { readonly code: 'invalid-id'; readonly id: string }
  | { readonly code: 'unknown-host'; readonly id: string; readonly hosts: readonly string[] };

/** Checks in the legacy order: category, empty id, character set, ore host. */
export function idProblem(cat: string, id: string): IdProblem | null {
  if (!category(cat)) return { code: 'unknown-category', category: cat };
  if (!id) return cat === 'ores' ? { code: 'missing-host' } : { code: 'missing-id' };
  if (!ID_RE.test(id)) return { code: 'invalid-id', id };
  if (cat === 'ores' && !ORE_HOSTS.includes(id)) return { code: 'unknown-host', id, hosts: ORE_HOSTS };
  return null;
}

export function idProblemText(p: IdProblem): string {
  switch (p.code) {
    case 'unknown-category':
      return 'Catégorie inconnue : ' + p.category;
    case 'missing-host':
      return "Choisissez le bloc hôte : c'est le nom du dossier ores/<hôte>/.";
    case 'missing-id':
      return "Identifiant requis : c'est le nom du dossier de l'entrée.";
    case 'invalid-id':
      return `« ${p.id} » : identifiant invalide, attendu en minuscules sur [a-z0-9_.-] - c'est un nom de dossier et une valeur de marqueur.`;
    case 'unknown-host':
      return `ores/${p.id} : aucun bloc hôte de ce nom, BC saute le dossier. Hôtes : ${p.hosts.join(', ')}.`;
  }
}

export class TextureNameError extends Error {
  override readonly name = 'TextureNameError';
}

/**
 * texture.png when no number is given (undefined, null or ""), texture_<n>.png for an integer n >= 1.
 * The number goes through Number() as on the page: " 2 ", "2.0" and "0x2" all read as 2.
 */
export function textureName(n?: string | number | null): string {
  if (n === undefined || n === null || n === '') return 'texture.png';
  const k = Number(n);
  if (!Number.isInteger(k) || k < 1) throw new TextureNameError('Numéro de texture : entier ≥ 1 attendu, reçu « ' + String(n) + ' ».');
  return `texture_${String(k)}.png`;
}

/** The entry folder as shown on screen, `<category>/<id>/`, with `<id>` standing in for an empty id. */
export function entryFolder(cat: string, id: string): string {
  return `${cat}/${id || '<id>'}/`;
}

/** Where the file goes in the pack sources, and what the pack build does with it (French). */
export function folderHint(cat: string, id: string, png: string): string {
  let tail: string;
  if (cat === 'ores') tail = ' — habille le bloc hôte ; seul texture.png (+ .mcmeta) est lu.';
  else if (/_\d+\.png$/.test(png) && cat === 'items') tail = ' — sans model.json, BC ne cite que texture.png ; texture_<n> sert quand le modèle désigne ./texture_<n>.';
  else if (cat === 'items') tail = " — texture seule : retexture l'item ; avec model.json, celui-ci désigne ./texture.";
  else tail = ' — model.json désigne ./texture, ./texture_2…';
  return `Dossier BC : pack-src/${entryFolder(cat, id)}${png} + ${png}.mcmeta${tail}`;
}

/** Names of the downloaded files; `bc` is the name the pack expects (null when the number is invalid). */
export interface ExportNames {
  readonly png: string | null;
  readonly mcmeta: string | null;
  readonly bc: string | null;
}

/**
 * The download names. `mode` is the name picker: "texture", "numbered", or `freeMode` (the GIF page's
 * "gif" or the forge's "item"), which names the strip after `freeName`. A numbered name is used only
 * when the category reads numbered textures.
 */
function exportNamesWith(cat: string, mode: string, n: string, freeMode: string, freeName: string): ExportNames {
  const c = category(cat);
  if (!c) throw new TextureNameError('Catégorie inconnue : ' + cat);
  const numbered = mode === 'numbered' && c.numbered;
  let bc: string | null;
  try {
    bc = textureName(numbered ? n : null);
  } catch {
    bc = null;
  }
  const png = mode === freeMode ? freeName : bc;
  return { png, mcmeta: png ? png + '.mcmeta' : null, bc };
}

/** GIF page: the "gif" mode keeps the GIF's name, `<name>_spritesheet.png`. */
export function gifExportNames(cat: string, mode: string, n: string, gifFileName: string): ExportNames {
  return exportNamesWith(cat, mode, n, 'gif', `${gifFileName}_spritesheet.png`);
}

/** Animation forge: the "item" mode keeps the item's name, `<item>.png`. */
export function forgeExportNames(cat: string, mode: string, n: string, itemName: string): ExportNames {
  return exportNamesWith(cat, mode, n, 'item', `${itemName}.png`);
}

/** The name picker falls back to "texture" when the category cannot hold a numbered texture. */
export function effectiveNameMode(cat: string, mode: string): string {
  const c = category(cat);
  return c && !c.numbered && mode === 'numbered' ? 'texture' : mode;
}

export type ExportProblem = IdProblem | { readonly code: 'bad-number' };

/** What blocks the entry zip: the identifier first, then an invalid texture number. */
export function exportProblem(cat: string, id: string, names: ExportNames): ExportProblem | null {
  return idProblem(cat, id) ?? (names.bc ? null : { code: 'bad-number' });
}

export function exportProblemText(p: ExportProblem): string {
  return p.code === 'bad-number' ? 'Numéro <n> : entier ≥ 1 attendu.' : idProblemText(p);
}

/** File name without its last extension, as both pages strip it (`a.b.gif` gives `a.b`). */
export function baseName(fileName: string): string {
  return fileName.replace(/\.[^/.]+$/, '');
}

/** The forge's item name from an imported file: base name, or `item_anime` when the file has no name. */
export function itemNameFromFile(fileName: string): string {
  return (fileName || 'item_anime').replace(/\.[^/.]+$/, '');
}

/**
 * The identifier pre-filled from a file or item name: kept as typed for ores/ (the host is chosen),
 * otherwise sanitised. `current` is the identifier already in the field.
 */
export function suggestedId(cat: string, name: string, current: string): string {
  return cat === 'ores' ? current : sanitizeId(name);
}

/** Choosing ores/ clears an identifier that is not a host block. */
export function idAfterCategoryChange(cat: string, id: string): { readonly id: string; readonly cleared: boolean } {
  return cat === 'ores' && !ORE_HOSTS.includes(id) ? { id: '', cleared: true } : { id, cleared: false };
}

/** The forge warns when its image is not square: 1.8 cuts frames of width x width. */
export function nonSquareWarning(width: number, height: number): string | null {
  if (width === height) return null;
  return `Image ${String(width)}×${String(height)} non carrée : Minecraft 1.8 lit des frames ${String(width)}×${String(width)}, l'animation serait coupée de travers. Utilisez une image carrée.`;
}
