// What the pack builder does with the icon folder, as one pure function: folders and files in,
// icons, memory file, generated font and notes out. Nothing here reads or writes a disk.
import { buildAtlas, cellsOf, checkImage, SIZES_LENGTH, type Atlas, type AtlasSource, type RgbaImage } from './atlas';
import { allocate, readChars, sameRuns, sortedIds, writeChars, parseChar, type Allocation, type Run } from './chars';
import { checkGlyphId, DESCRIPTOR, glyph, GLYPHS, GlyphRuleError, TEXTURE_FILE, type Glyph } from './glyph';

/** One `glyphs/<id>/` folder as the caller found it. */
export interface GlyphFolder {
  readonly id: string;
  /** The folder holds a texture file. */
  readonly hasTexture: boolean;
  /** The decoded texture, or null when it could not be decoded. */
  readonly image: RgbaImage | null;
  /** Why the texture could not be read: 'format' (not an image) or 'io' (read failed, icon skipped with a note). */
  readonly unreadable: { readonly kind: 'format' | 'io'; readonly detail: string } | null;
}

export interface AssembleInput {
  readonly folders: readonly GlyphFolder[];
  /** Text of the pack descriptor, or null when absent. */
  readonly packJson: string | null;
  /** Text of the memory file, or null when absent. */
  readonly charsJson: string | null;
  /** Paths already in the pack under assets/, relative to the pack root: a generated file there is a collision. */
  readonly assetPaths: readonly string[];
  /** The client's width table (65536 bytes), or null: zeros then, only our pages matter. */
  readonly vanillaSizes: ArrayLike<number> | null;
}

export type NoteLevel = 'error' | 'warn' | 'ok';

export interface AssembleNote {
  /** The icon concerned, or null for the memory file as a whole. */
  readonly id: string | null;
  /** The pack builder's text, verbatim. */
  readonly text: string;
  readonly level: NoteLevel;
}

export interface Assembly {
  readonly notes: readonly AssembleNote[];
  /** Errors that fail the whole pack build. */
  readonly fatal: readonly string[];
  readonly imposed: ReadonlyMap<string, number>;
  readonly images: ReadonlyMap<string, RgbaImage>;
  readonly cells: ReadonlyMap<string, number>;
  readonly glyphs: ReadonlyMap<string, Glyph>;
  /** The memory as read (empty when absent or broken). */
  readonly remembered: ReadonlyMap<string, Run>;
  readonly allocation: Allocation | null;
  /** The memory file the builder would write, or null when nothing was allocated. */
  readonly charsOut: string | null;
  /** The builder would rewrite the memory file. */
  readonly charsChanged: boolean;
  /** A memory file was given. */
  readonly charsInput: boolean;
  /** The memory file was refused: no icon until it is fixed. */
  readonly charsBroken: boolean;
  readonly atlas: Atlas | null;
  /** Generated paths that already exist in the pack. */
  readonly collisions: readonly string[];
}

function isJsonObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Builds the icons the way the pack builder does. A rule refusal on one icon becomes a note and the
 * icon is left out; a broken descriptor or a generated path that already exists is fatal; a broken
 * memory file stops before any allocation. Anything that is not a rule refusal (malformed pixel data,
 * a width table of the wrong length) is thrown.
 */
export function assemble(input: AssembleInput): Assembly {
  const notes: AssembleNote[] = [];
  const note = (id: string | null, text: string, level: NoteLevel = 'error'): void => {
    notes.push({ id, text, level });
  };
  const fatal: string[] = [];
  const folders = [...input.folders].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const folderIds = new Set(folders.map((f) => f.id));
  const images = new Map<string, RgbaImage>();
  const cells = new Map<string, number>();

  for (const f of folders) {
    const id = f.id;
    const what = GLYPHS + '/' + id;
    try {
      checkGlyphId(id, what);
      if (!f.hasTexture) throw new GlyphRuleError(what + ' : ' + TEXTURE_FILE + ' attendue dans ' + what);
      if (f.unreadable?.kind === 'io') {
        note(id, what + ' : image illisible (' + f.unreadable.detail + ') ; icone laissee de cote');
        continue;
      }
      if (!f.image) throw new GlyphRuleError(what + ' : ' + what + '/' + TEXTURE_FILE + " n'est pas une image lisible");
      checkImage(f.image, what);
      cells.set(id, cellsOf(f.image, what));
      images.set(id, f.image);
    } catch (e) {
      if (!(e instanceof GlyphRuleError)) throw e;
      note(id, e.message + ' ; icone laissee de cote');
    }
  }

  const imposed = new Map<string, number>();
  let declared: Record<string, unknown> = {};
  if (input.packJson !== null) {
    let root: unknown = null;
    try {
      root = JSON.parse(input.packJson);
    } catch (e) {
      fatal.push(DESCRIPTOR + ' : JSON invalide : ' + errorMessage(e));
    }
    if (root !== null && !isJsonObject(root)) fatal.push(DESCRIPTOR + ' : objet attendu a la racine');
    else if (isJsonObject(root) && Object.prototype.hasOwnProperty.call(root, GLYPHS)) {
      const section = root[GLYPHS];
      if (!isJsonObject(section)) fatal.push(DESCRIPTOR + ' : ' + GLYPHS + ' doit etre un objet identifiant -> reglages');
      else declared = section;
    }
  }
  for (const key of Object.keys(declared)) {
    const what = DESCRIPTOR + ' : ' + GLYPHS + '.' + key;
    try {
      const settings = declared[key];
      if (!isJsonObject(settings)) throw new GlyphRuleError(what + ' : objet attendu, { "char": "F900" } pour imposer un caractere');
      if (Object.prototype.hasOwnProperty.call(settings, 'char')) imposed.set(key, parseChar(settings.char, what + '.char'));
    } catch (e) {
      if (!(e instanceof GlyphRuleError)) throw e;
      cells.delete(key);
      images.delete(key);
      note(key, e.message + ' ; icone laissee de cote');
      continue;
    }
    if (!images.has(key) && !folderIds.has(key)) {
      note(key, what + ' : dossier ' + GLYPHS + '/' + key + ' absent, reglage ignore', 'warn');
    }
  }
  for (const k of [...imposed.keys()]) if (!images.has(k)) imposed.delete(k);

  const charsInput = input.charsJson !== null;
  const empty = {
    notes, fatal, imposed, images, cells, glyphs: new Map<string, Glyph>(), allocation: null, charsOut: null,
    charsChanged: false, charsInput, atlas: null, collisions: [],
  };
  let remembered: Map<string, Run>;
  try {
    remembered = readChars(input.charsJson);
  } catch (e) {
    if (!(e instanceof GlyphRuleError)) throw e;
    note(null, e.message + " ; aucune icone tant qu'il n'est pas repare");
    return { ...empty, remembered: new Map(), charsBroken: true };
  }
  if (images.size === 0 && remembered.size === 0) return { ...empty, remembered, charsBroken: false };

  const allocation = allocate(cells, imposed, remembered);
  allocation.notes.forEach((t, i) => {
    const level: NoteLevel = / attribue, retenu dans /.test(t) ? 'ok' : /deplacee|oublie$/.test(t) ? 'warn' : 'error';
    note(allocation.noteIds[i] ?? null, t, level);
  });

  const sources: AtlasSource[] = [];
  const glyphs = new Map<string, Glyph>();
  for (const id of sortedIds(allocation.firsts.keys())) {
    const image = images.get(id);
    const g = glyph(id, allocation.firsts.get(id) ?? 0, cells.get(id) ?? 1);
    if (!image) throw new Error(`${GLYPHS}/${id} : icone placee sans image`);
    sources.push({ glyph: g, image, what: GLYPHS + '/' + id });
    glyphs.set(id, g);
  }
  const vanilla = sources.length > 0 && input.vanillaSizes !== null ? input.vanillaSizes : new Uint8Array(SIZES_LENGTH);
  const atlas = buildAtlas(sources, vanilla);
  const assets = new Set(input.assetPaths);
  const collisions: string[] = [];
  for (const file of atlas.files) {
    if (assets.has(file.path)) {
      collisions.push(file.path);
      fatal.push('Chemin deja present dans le pack : ' + file.path);
    }
  }
  return {
    notes, fatal, imposed, images, cells, glyphs, remembered, allocation,
    charsOut: writeChars(allocation.remembered),
    charsChanged: !sameRuns(allocation.remembered, remembered),
    charsInput, charsBroken: false, atlas, collisions,
  };
}
