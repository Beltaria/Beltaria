// Opening one entry: its model.json text, the first frame of each texture, the flat image of an entry
// without model.json, and its pack.json settings (the starting point of the edits). Async, cancelled by
// a newer load through the signal; the result is a plain immutable value.
import type { JsonObject } from '../../src/rules/items/common';
import { firstFrame, flatImageName, textureSlot, type FolderEntry } from '../../src/rules/items/folder';
import type { RgbaImage } from '../../src/rules/items/pixels';
import { checkpoint, textOf, type FileMap, type Indexed } from './files';

export type Decode = (bytes: Uint8Array) => Promise<RgbaImage>;

export interface TextureImage {
  readonly image: RgbaImage;
  /** A .mcmeta was read beside it. */
  readonly animated: boolean;
}

export interface Selection {
  readonly key: string;
  readonly category: string;
  readonly id: string;
  readonly dir: string | null;
  readonly names: readonly string[];
  readonly loose: boolean;
  readonly declared: boolean;
  readonly modelText: string | null;
  /** '' for texture.png, '_<n>' for texture_<n>.png. */
  readonly textures: Readonly<Record<string, TextureImage>>;
  readonly flatImage: TextureImage | null;
  /** pack.json's settings of this entry when it was opened ({} when undeclared). */
  readonly original: JsonObject;
  /** Files of the entry that could not be read, in French. */
  readonly problems: readonly string[];
}

/** An area of an image, copied. */
export function crop(img: RgbaImage, x: number, y: number, w: number, h: number): RgbaImage {
  const cw = Math.max(0, Math.min(w, img.width - x));
  const ch = Math.max(0, Math.min(h, img.height - y));
  const data = new Uint8ClampedArray(cw * ch * 4);
  for (let row = 0; row < ch; row++) {
    const from = ((y + row) * img.width + x) * 4;
    data.set(img.data.subarray(from, from + cw * 4), row * cw * 4);
  }
  return { width: cw, height: ch, data };
}

function ownSettings(pack: Readonly<Record<string, unknown>> | null, category: string, id: string): { declared: boolean; settings: JsonObject } {
  const sec = pack ? pack[category] : undefined;
  if (sec === null || typeof sec !== 'object' || Array.isArray(sec) || !Object.prototype.hasOwnProperty.call(sec, id)) return { declared: false, settings: {} };
  const raw = (sec as Record<string, unknown>)[id];
  return { declared: true, settings: JSON.parse(JSON.stringify(raw ?? {})) as JsonObject };
}

async function frameOf(files: FileMap, dir: string, name: string, decode: Decode, problems: string[], signal: AbortSignal): Promise<TextureImage | null> {
  const file = files.get(dir + name);
  if (!file) return null;
  let image: RgbaImage;
  try {
    image = await decode(await file.read());
  } catch (e) {
    checkpoint(signal);
    problems.push(`${name} : ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
  checkpoint(signal);
  let meta: unknown = null;
  const metaFile = files.get(dir + name + '.mcmeta');
  if (metaFile) {
    const text = await textOf(metaFile);
    checkpoint(signal);
    try {
      meta = JSON.parse(text) as unknown;
    } catch {
      problems.push(`${name}.mcmeta illisible : première image entière utilisée.`);
    }
  }
  const fr = firstFrame(image.width, image.height, meta);
  return { image: crop(image, fr.x, fr.y, fr.w, fr.h), animated: metaFile !== undefined && meta !== null };
}

/** Reads one entry of the index. */
export async function loadSelection(files: FileMap, indexed: Indexed, e: FolderEntry, decode: Decode, signal: AbortSignal): Promise<Selection> {
  const problems: string[] = [];
  const dir = e.dir;
  const modelFile = dir != null ? files.get(dir + 'model.json') : undefined;
  const modelText = modelFile ? await textOf(modelFile) : null;
  checkpoint(signal);
  const textures: Record<string, TextureImage> = {};
  let flatImage: TextureImage | null = null;
  if (dir != null) {
    for (const name of e.names) {
      const slot = textureSlot(name);
      if (slot === null) continue;
      const t = await frameOf(files, dir, name, decode, problems, signal);
      if (t) textures[slot] = t;
    }
    if (modelText === null && e.category !== 'ores') {
      const flatName = flatImageName(e.names);
      if (flatName) flatImage = await frameOf(files, dir, flatName, decode, problems, signal);
    }
  }
  const { declared, settings } = ownSettings(indexed.pack, e.category, e.id);
  return { key: e.key, category: e.category, id: e.id, dir, names: [...e.names], loose: e.loose, declared, modelText, textures, flatImage, original: settings, problems };
}

