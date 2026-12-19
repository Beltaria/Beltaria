// Reads what the user offers (loose files, archives, the opened pack) into one LoadedBatch. Every file
// name, archive entry and text is untrusted: names only classify, ids go through the boundary checks at
// commit, JSON is parsed by the rules, and archives go through the checked zip reader. PNG decoding is
// injected (`decode`), so this module runs without a browser in the unit tests.
import { entryNameProblem } from '../../src/core/entry-name';
import { extractZipEntry, indexZip } from '../../src/core/zip-read';
import { asciiSizeProblem, classifyBatch, vanillaSizesProblem } from '../../src/rules/glyphs/files';
import { asciiWidths } from '../../src/rules/glyphs/font-metrics';
import { CHARS_FILE } from '../../src/rules/glyphs/chars';
import { GLYPHS, TEXTURE_FILE } from '../../src/rules/glyphs/glyph';
import { joinPath, type PackSource } from '../../src/pack/source';
import type { AsciiFont, Decoded, LoadedBatch, LoadedIcon, TextFile, VanillaSizes } from './workspace';
import { EMPTY_BATCH } from './workspace';

/** One file to read: its path in the batch and a lazy reader. */
export interface Item {
  readonly path: string;
  readonly read: () => Promise<Uint8Array>;
}

/** One file the user picked or dropped. `path` keeps the folder for a dropped folder. */
export interface OfferedFile {
  readonly name: string;
  readonly path: string;
  readonly read: () => Promise<Uint8Array>;
}

/** Which picker a file came from: `auto` classifies by name and place, the others force the kind. */
export type Forced = 'auto' | 'chars' | 'pack' | 'font';

export interface LoadContext {
  readonly decode: (bytes: Uint8Array) => Promise<Decoded>;
  readonly signal: AbortSignal;
  /** Images decoded so far out of those known to decode. */
  readonly progress: (done: number, total: number) => void;
  /** Yields to the page between images (a few hundred icons must not freeze it). */
  readonly pause: () => Promise<void>;
}

/** The loader stops at its next checkpoint once its load has been replaced. */
export function checkpoint(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('A newer load replaced this one', 'AbortError');
}

export const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

const detail = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const decodeText = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

interface Acc {
  icons: LoadedIcon[];
  folders: { id: string; origin: string }[];
  chars: TextFile | null;
  pack: TextFile | null;
  ascii: AsciiFont | null;
  vanilla: VanillaSizes | null;
  assetPaths: string[];
  ignored: number;
  problems: string[];
}

const emptyAcc = (): Acc => ({ ...EMPTY_BATCH, icons: [], folders: [], assetPaths: [], problems: [] });

/** Counts decoded images against the total announced at the start of a load. */
class Progress {
  done = 0;
  constructor(private readonly ctx: LoadContext, readonly total: number) {
    ctx.progress(0, total);
  }
  async step(): Promise<void> {
    this.done++;
    this.ctx.progress(this.done, this.total);
    await this.ctx.pause();
    checkpoint(this.ctx.signal);
  }
}

async function readAscii(bytes: Uint8Array, origin: string, ctx: LoadContext): Promise<AsciiFont | string> {
  const d = await ctx.decode(bytes);
  checkpoint(ctx.signal);
  const img = d.image;
  if (!img) return origin + ' : ascii.png illisible.';
  const problem = asciiSizeProblem(img.width, img.height);
  if (problem) return problem;
  return { size: img.width, data: img.data, widths: asciiWidths(img.data, img.width, img.height), origin };
}

function readVanilla(bytes: Uint8Array, origin: string): VanillaSizes | string {
  return vanillaSizesProblem(bytes.length) ?? { sizes: new Uint8Array(bytes), origin };
}

/** How many images a batch will decode, for the progress bar. */
function imagesIn(items: readonly Item[], isJar: boolean): number {
  return classifyBatch(items.map((i) => i.path), isJar).files.filter((f) => f.kind === 'icon' || f.kind === 'ascii').length;
}

/** One batch: an archive, or the loose files of one drop. */
async function readBatch(items: readonly Item[], label: string, isJar: boolean, acc: Acc, progress: Progress, ctx: LoadContext): Promise<void> {
  const { files, assetPaths } = classifyBatch(items.map((i) => i.path), isJar);
  acc.assetPaths.push(...assetPaths);
  for (let n = 0; n < files.length; n++) {
    const f = files[n];
    const item = items[n];
    if (!f || !item) continue;
    const at = (p: string) => label + (p.includes('/') ? ' (' + p + ')' : '');
    try {
      switch (f.kind) {
        case 'icon': {
          const bytes = await item.read();
          checkpoint(ctx.signal);
          const decoded = await ctx.decode(bytes);
          acc.icons.push({ id: f.id, origin: f.bareName ? f.path : label, bytes, ...decoded });
          await progress.step();
          break;
        }
        case 'folder':
          acc.folders.push({ id: f.id, origin: label });
          break;
        case 'chars':
          acc.chars = { text: decodeText(await item.read()), origin: at(f.path) };
          break;
        case 'pack':
          acc.pack = { text: decodeText(await item.read()), origin: at(f.path) };
          break;
        case 'ascii': {
          const a = await readAscii(await item.read(), label, ctx);
          if (typeof a === 'string') acc.problems.push(a);
          else acc.ascii = a;
          await progress.step();
          break;
        }
        case 'sizes': {
          const v = readVanilla(await item.read(), label);
          if (typeof v === 'string') acc.problems.push(v);
          else acc.vanilla = v;
          break;
        }
        case 'ignored':
          acc.ignored++;
          break;
        case 'skipped':
          break;
      }
    } catch (e) {
      if (isAbort(e)) throw e;
      acc.problems.push(at(f.path) + ' : lecture impossible (' + detail(e) + ').');
    }
    checkpoint(ctx.signal);
  }
}

/** The entries of an archive as items; entries with an unsafe name are left out and reported. */
function archiveItems(bytes: Uint8Array, label: string, problems: string[]): Item[] {
  const items: Item[] = [];
  for (const e of indexZip(bytes).values()) {
    const problem = entryNameProblem(e.name);
    if (problem) {
      problems.push(label + ' : entrée « ' + e.name + ' » ignorée (nom refusé).');
      continue;
    }
    items.push({ path: e.name, read: () => extractZipEntry(bytes, e) });
  }
  return items;
}

/**
 * Reads the files of one pick or drop, as the old page did: each archive is its own batch (a .jar keeps
 * only the client font), the forced pickers take their file whatever its name, and the loose files form
 * one more batch.
 */
export async function readOffered(files: readonly OfferedFile[], forced: Forced, ctx: LoadContext): Promise<LoadedBatch> {
  const acc = emptyAcc();
  const archives: { label: string; items: Item[]; isJar: boolean }[] = [];
  const loose: Item[] = [];
  const forcedFiles: OfferedFile[] = [];
  for (const f of files) {
    const lower = f.name.toLowerCase();
    if (/\.(zip|jar)$/.test(lower)) {
      try {
        const bytes = await f.read();
        checkpoint(ctx.signal);
        archives.push({ label: f.name, items: archiveItems(bytes, f.name, acc.problems), isJar: lower.endsWith('.jar') });
      } catch (e) {
        if (isAbort(e)) throw e;
        acc.problems.push('« ' + f.name + ' » : archive illisible (' + detail(e) + ').');
      }
    } else if (forced !== 'auto') {
      forcedFiles.push(f);
    } else {
      loose.push({ path: f.path, read: f.read });
    }
  }
  const total = archives.reduce((n, a) => n + imagesIn(a.items, a.isJar), 0) + imagesIn(loose, false) +
    forcedFiles.filter(() => forced === 'font').length;
  const progress = new Progress(ctx, total);
  for (const a of archives) await readBatch(a.items, a.label, a.isJar, acc, progress, ctx);
  for (const f of forcedFiles) {
    try {
      const bytes = await f.read();
      checkpoint(ctx.signal);
      if (forced === 'chars') acc.chars = { text: decodeText(bytes), origin: f.name };
      else if (forced === 'pack') acc.pack = { text: decodeText(bytes), origin: f.name };
      else {
        const a = await readAscii(bytes, f.name, ctx);
        if (typeof a === 'string') acc.problems.push(a);
        else acc.ascii = a;
        await progress.step();
      }
    } catch (e) {
      if (isAbort(e)) throw e;
      acc.problems.push('« ' + f.name + ' » : lecture impossible (' + detail(e) + ').');
    }
  }
  if (loose.length > 0) await readBatch(loose, loose.length === 1 ? (loose[0]?.path ?? '') : 'dépôt', false, acc, progress, ctx);
  return acc;
}

const PACK_SRC = 'pack-src';
const GLYPHS_DIR = joinPath(PACK_SRC, GLYPHS);
const ASSETS_DIR = 'assets';

/** Every file path under `dir` of the source, relative to `base`. */
async function listFiles(source: PackSource, dir: string, base: string, out: string[], ctx: LoadContext): Promise<void> {
  const entries = await source.list(dir);
  checkpoint(ctx.signal);
  if (!entries) return;
  for (const e of entries) {
    const path = joinPath(dir, e.name);
    if (e.kind === 'directory') await listFiles(source, path, base, out, ctx);
    else out.push(path.slice(base.length + 1));
  }
}

/** Reads the opened pack: pack-src/glyphs/<id>/texture.png, chars.json, pack.json and the assets/ paths. */
export async function readPack(source: PackSource, ctx: LoadContext): Promise<LoadedBatch> {
  const acc = emptyAcc();
  const label = source.name;
  const entries = (await source.list(GLYPHS_DIR)) ?? [];
  checkpoint(ctx.signal);
  const folders = entries.filter((e) => e.kind === 'directory').map((e) => e.name).sort();
  const textures: string[] = [];
  for (const id of folders) {
    const inside = (await source.list(joinPath(GLYPHS_DIR, id))) ?? [];
    checkpoint(ctx.signal);
    if (inside.some((e) => e.kind === 'file' && e.name === TEXTURE_FILE)) textures.push(id);
    else acc.folders.push({ id, origin: label });
  }
  acc.ignored += entries.filter((e) => e.kind === 'file' && e.name !== CHARS_FILE).length;
  const progress = new Progress(ctx, textures.length);
  for (const id of textures) {
    const path = joinPath(GLYPHS_DIR, id, TEXTURE_FILE);
    try {
      const bytes = await source.readFile(path);
      checkpoint(ctx.signal);
      acc.icons.push({ id, origin: label, bytes, ...(await ctx.decode(bytes)) });
    } catch (e) {
      if (isAbort(e)) throw e;
      acc.problems.push(path + ' : lecture impossible (' + detail(e) + ').');
    }
    await progress.step();
  }
  const text = async (path: string): Promise<TextFile | null> => {
    if (!(await source.exists(path))) return null;
    const bytes = await source.readFile(path);
    checkpoint(ctx.signal);
    return { text: decodeText(bytes), origin: label + ' (' + path + ')' };
  };
  try {
    acc.chars = await text(joinPath(GLYPHS_DIR, CHARS_FILE));
    acc.pack = await text(joinPath(PACK_SRC, 'pack.json'));
  } catch (e) {
    if (isAbort(e)) throw e;
    acc.problems.push(label + ' : lecture impossible (' + detail(e) + ').');
  }
  await listFiles(source, joinPath(PACK_SRC, ASSETS_DIR), PACK_SRC, acc.assetPaths, ctx);
  return acc;
}
