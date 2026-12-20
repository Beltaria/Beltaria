// Reads what the ore screen is given (picked or dropped files, a .zip, the opened folder) into one
// batch, as the old page did: the shallowest ores.yml, the pack's pack.json and the textures of
// ores/<host>/. Pure apart from the injected image decoder; names and paths stay untrusted.
import { extractZipEntry, indexZip } from '../../src/core/zip-read';
import type { RgbaImage } from '../../src/rules/glyphs/atlas';
import { animation, discoverPack, normPath, skippedZipEntry, textureFolders } from '../../src/rules/ores/pack';
import type { Animation, PackLayout } from '../../src/rules/ores/pack';
import { joinPath } from '../../src/pack/source';
import type { PackSource } from '../../src/pack/source';
import { checkpoint, isAbort } from '../glyphs/loader';
import type { LoadContext, OfferedFile } from '../glyphs/loader';
import { pathProblem } from './boundary';
import { entryRefused, loadSummary, packJsonInvalid } from './wording';
import type { Note } from './wording';

export interface OreTexture {
  readonly host: string;
  readonly folder: string;
  readonly path: string;
  readonly image: RgbaImage;
  readonly meta: unknown;
  readonly metaError: string | null;
  readonly anim: Animation;
}

/** What the screen knows of the pack: empty until files or a folder were read. */
export interface PackData {
  /** Whether files or a folder were read (the old page's "files.size > 0"). */
  readonly loaded: boolean;
  readonly layout: PackLayout | null;
  readonly packPath: string | null;
  readonly pack: unknown;
  readonly packError: string | null;
  readonly textures: ReadonlyMap<string, OreTexture>;
}

export const EMPTY_PACK: PackData = Object.freeze({ loaded: false, layout: null, packPath: null, pack: null, packError: null, textures: new Map<string, OreTexture>() });

/** One load's result, committed in one step. `yml` is null when no ores.yml was among the files. */
export interface OreBatch {
  readonly pack: PackData;
  readonly yml: { readonly text: string; readonly path: string } | null;
  readonly notes: readonly Note[];
}

interface Item {
  readonly path: string;
  readonly read: () => Promise<Uint8Array>;
}

const detail = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const decodeText = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

function zipItems(bytes: Uint8Array, label: string, notes: Note[]): Item[] {
  const items: Item[] = [];
  for (const e of indexZip(bytes).values()) {
    if (e.isDirectory || skippedZipEntry(e.name)) continue;
    if (pathProblem(e.name) !== null) {
      notes.push({ kind: 'warn', text: entryRefused(label, e.name) });
      continue;
    }
    items.push({ path: normPath(e.name), read: () => extractZipEntry(bytes, e) });
  }
  return items;
}

/** One texture.png (+ its .mcmeta), or why it cannot be shown. */
async function readTexture(
  host: string,
  f: { folder: string; texture: string; mcmeta: string | null },
  bytes: (path: string) => Promise<Uint8Array>,
  ctx: LoadContext,
): Promise<OreTexture | string> {
  const text = async (path: string): Promise<string> => decodeText(await bytes(path));
  const decoded = await ctx.decode(await bytes(f.texture));
  checkpoint(ctx.signal);
  if (!decoded.image) return decoded.unreadable?.detail ?? 'image illisible';
  let meta: unknown = null;
  let metaError: string | null = null;
  if (f.mcmeta) {
    const raw = await text(f.mcmeta);
    try {
      meta = JSON.parse(raw);
    } catch (e) {
      metaError = detail(e);
    }
  }
  const { width, height } = decoded.image;
  return { host, folder: f.folder, path: f.texture, image: decoded.image, meta, metaError, anim: animation(width, height, meta) };
}

/** Builds the batch from a path -> reader map in load order (a later path replaces an earlier one). */
async function readItems(list: readonly Item[], notes: Note[], ctx: LoadContext): Promise<OreBatch> {
  const files = new Map<string, Item>();
  for (const it of list) files.set(it.path, it);
  const layout = discoverPack([...files.keys()]);
  const bytes = async (path: string): Promise<Uint8Array> => {
    const item = files.get(path);
    if (!item) throw new Error('fichier introuvable : ' + path);
    const b = await item.read();
    checkpoint(ctx.signal);
    return b;
  };
  const text = async (path: string): Promise<string> => decodeText(await bytes(path));
  let pack: unknown = null;
  let packError: string | null = null;
  if (layout.packJson) {
    const raw = await text(layout.packJson);
    try {
      pack = JSON.parse(raw);
    } catch (e) {
      packError = packJsonInvalid(layout.packJson, detail(e));
    }
  }
  const textures = new Map<string, OreTexture>();
  const wanted = [...textureFolders(layout)];
  ctx.progress(0, wanted.length);
  let done = 0;
  for (const [host, f] of wanted) {
    try {
      const texture = await readTexture(host, f, bytes, ctx);
      if (typeof texture === 'string') notes.push({ kind: 'error', text: `${f.texture} : ${texture}` });
      else textures.set(host, texture);
    } catch (e) {
      if (isAbort(e)) throw e;
      notes.push({ kind: 'error', text: `${f.texture} : ${detail(e)}` });
    }
    done++;
    ctx.progress(done, wanted.length);
    await ctx.pause();
    checkpoint(ctx.signal);
  }
  const yml = layout.oresYml ? { text: await text(layout.oresYml), path: layout.oresYml } : null;
  const summary: Note = { kind: 'ok', text: loadSummary(files.size, layout.oresYml, layout.packJson, textures.size) };
  return { pack: { loaded: true, layout, packPath: layout.packJson, pack, packError, textures }, yml, notes: [summary, ...notes] };
}

/** Picked or dropped files: each .zip is unpacked in place, the others keep their (folder) path. */
export async function readOffered(offered: readonly OfferedFile[], ctx: LoadContext): Promise<OreBatch> {
  const notes: Note[] = [];
  const items: Item[] = [];
  for (const f of offered) {
    const path = normPath(f.path);
    if (/\.zip$/i.test(path)) {
      try {
        const bytes = await f.read();
        checkpoint(ctx.signal);
        items.push(...zipItems(bytes, f.name, notes));
      } catch (e) {
        if (isAbort(e)) throw e;
        notes.push({ kind: 'error', text: `${f.name} : archive .zip illisible (${detail(e)}).` });
      }
    } else items.push({ path, read: f.read });
  }
  return readItems(items, notes, ctx);
}

export const FOLDER_ORES_YML = 'src/main/resources/ores.yml';
const PACK_SRC = 'pack-src';
const ORES_DIR = joinPath(PACK_SRC, 'ores');

/** The opened folder: src/main/resources/ores.yml, pack-src/pack.json and pack-src/ores/<folder>/ files. */
export async function readFolder(source: PackSource, ctx: LoadContext): Promise<OreBatch> {
  const items: Item[] = [];
  const add = async (path: string): Promise<void> => {
    if (await source.exists(path)) items.push({ path, read: () => source.readFile(path) });
    checkpoint(ctx.signal);
  };
  await add(FOLDER_ORES_YML);
  await add(joinPath(PACK_SRC, 'pack.json'));
  const folders = (await source.list(ORES_DIR)) ?? [];
  checkpoint(ctx.signal);
  for (const d of folders) {
    if (d.kind !== 'directory') continue;
    const dir = joinPath(ORES_DIR, d.name);
    const inside = (await source.list(dir)) ?? [];
    checkpoint(ctx.signal);
    for (const e of inside) if (e.kind === 'file') items.push({ path: joinPath(dir, e.name), read: () => source.readFile(joinPath(dir, e.name)) });
  }
  return readItems(items, [], ctx);
}
