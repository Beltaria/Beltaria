// The icon workspace as plain data: what the user loaded (icons, memory file, descriptor, client font),
// and the pure operations on it. The store (store.ts) owns the one current value; every change here
// returns a new value and never mutates the old one.
import type { AssembleInput, GlyphFolder } from '../../src/rules/glyphs/assemble';
import type { RgbaImage } from '../../src/rules/glyphs/atlas';
import { charsKeyProblem, dotsIdProblem, duplicateMessage } from './boundary';

/** An image as the rules want it: decoded pixels, or why there are none. */
export interface Decoded {
  readonly image: RgbaImage | null;
  readonly unreadable: GlyphFolder['unreadable'];
}

/** One icon texture, with its original bytes (exported as is) and its decoded pixels. */
export interface IconEntry extends Decoded {
  /** Stable identity for the screen while the id is renamed. */
  readonly key: number;
  readonly id: string;
  /** Where it came from, shown to the user. */
  readonly origin: string;
  readonly bytes: Uint8Array;
}

/** Why an icon was set aside before the assembly. */
export type RefusalReason = 'dots' | 'duplicate';

/** An icon refused at the boundary: kept with its pixels so that a rename can bring it back. */
export interface RefusedEntry extends IconEntry {
  readonly reason: RefusalReason;
  readonly message: string;
}

export interface TextFile {
  readonly text: string;
  readonly origin: string;
}

/** The client's ascii.png, for exact Latin text in the preview. */
export interface AsciiFont {
  readonly size: number;
  readonly data: ArrayLike<number>;
  readonly widths: readonly number[];
  readonly origin: string;
}

/** The client's glyph_sizes.bin. */
export interface VanillaSizes {
  readonly sizes: Uint8Array;
  readonly origin: string;
}

export interface Workspace {
  readonly icons: readonly IconEntry[];
  /** glyphs/<id>/ folders seen without a texture.png: id -> origin. */
  readonly folders: ReadonlyMap<string, string>;
  readonly refused: readonly RefusedEntry[];
  readonly packJson: TextFile | null;
  readonly charsJson: TextFile | null;
  /** Why the last chars.json offered was refused at the boundary, or null. */
  readonly charsRefusal: string | null;
  /** Files under the pack's assets/ folder, relative to the pack root. */
  readonly assetPaths: ReadonlySet<string>;
  readonly ascii: AsciiFont | null;
  readonly vanilla: VanillaSizes | null;
  /** Files of no use counted so far. */
  readonly ignored: number;
  readonly nextKey: number;
  /** Name of the opened pack folder this workspace starts from, or null; whether its read landed is the store's `packRead`. */
  readonly pack: string | null;
}

export const EMPTY_WORKSPACE: Workspace = Object.freeze({
  icons: [],
  folders: new Map<string, string>(),
  refused: [],
  packJson: null,
  charsJson: null,
  charsRefusal: null,
  assetPaths: new Set<string>(),
  ascii: null,
  vanilla: null,
  ignored: 0,
  nextKey: 1,
  pack: null,
});

/** One icon read by a load, before it enters the workspace. */
export interface LoadedIcon extends Decoded {
  readonly id: string;
  readonly origin: string;
  readonly bytes: Uint8Array;
}

/** Everything one load read (an archive, a drop, the opened pack), committed in one step. */
export interface LoadedBatch {
  readonly icons: readonly LoadedIcon[];
  readonly folders: readonly { readonly id: string; readonly origin: string }[];
  readonly chars: TextFile | null;
  readonly pack: TextFile | null;
  readonly ascii: AsciiFont | null;
  readonly vanilla: VanillaSizes | null;
  readonly assetPaths: readonly string[];
  readonly ignored: number;
  /** Files refused while reading (client font of the wrong size, unreadable archive...), in French. */
  readonly problems: readonly string[];
}

export const EMPTY_BATCH: LoadedBatch = Object.freeze({
  icons: [],
  folders: [],
  chars: null,
  pack: null,
  ascii: null,
  vanilla: null,
  assetPaths: [],
  ignored: 0,
  problems: [],
});

/** What a commit did, for the status line. */
export interface CommitSummary {
  readonly icons: number;
  readonly refused: readonly RefusedEntry[];
  readonly chars: boolean;
  readonly charsRefused: string | null;
  readonly pack: boolean;
  readonly ascii: boolean;
  readonly vanilla: boolean;
  readonly ignored: number;
  readonly problems: readonly string[];
}

/** Adds one batch to the workspace. */
export function commitBatch(ws: Workspace, batch: LoadedBatch): { readonly workspace: Workspace; readonly summary: CommitSummary } {
  let nextKey = ws.nextKey;
  const icons = [...ws.icons];
  const refused = [...ws.refused];
  const folders = new Map(ws.folders);
  const added: RefusedEntry[] = [];
  const problems = [...batch.problems];
  for (const icon of batch.icons) {
    const entry: IconEntry = { key: nextKey++, id: icon.id, origin: icon.origin, bytes: icon.bytes, image: icon.image, unreadable: icon.unreadable };
    const refusal = refusalFor(icons, entry);
    if (refusal) {
      refused.push(refusal);
      added.push(refusal);
      continue;
    }
    icons.push(entry);
    folders.delete(icon.id);
  }
  for (const f of batch.folders) {
    const dots = dotsIdProblem(f.id);
    if (dots) problems.push(dots);
    else if (!icons.some((e) => e.id === f.id) && !folders.has(f.id)) folders.set(f.id, f.origin);
  }
  const charsRefused = batch.chars ? charsKeyProblem(batch.chars.text, batch.chars.origin, ws.charsJson?.origin ?? null) : null;
  const chars = charsRefused ? null : batch.chars;
  const assetPaths = new Set(ws.assetPaths);
  for (const p of batch.assetPaths) assetPaths.add(p);
  const workspace: Workspace = {
    ...ws,
    icons,
    refused,
    folders,
    packJson: batch.pack ?? ws.packJson,
    charsJson: chars ?? ws.charsJson,
    charsRefusal: batch.chars ? charsRefused : ws.charsRefusal,
    assetPaths,
    ascii: batch.ascii ?? ws.ascii,
    vanilla: batch.vanilla ?? ws.vanilla,
    ignored: ws.ignored + batch.ignored,
    nextKey,
  };
  return {
    workspace,
    summary: {
      icons: batch.icons.length - added.length,
      refused: added,
      chars: chars !== null,
      charsRefused,
      pack: batch.pack !== null,
      ascii: batch.ascii !== null,
      vanilla: batch.vanilla !== null,
      ignored: batch.ignored,
      problems,
    },
  };
}

/** Why `entry` cannot join `icons` (an id of dots only, or an id already taken), or null. */
function refusalFor(icons: readonly IconEntry[], entry: IconEntry): RefusedEntry | null {
  const dots = dotsIdProblem(entry.id);
  if (dots) return { ...entry, reason: 'dots', message: dots };
  const taken = icons.find((e) => e.id === entry.id);
  if (taken) return { ...entry, reason: 'duplicate', message: duplicateMessage(entry.id, taken.origin, entry.origin) };
  return null;
}

/**
 * Gives a refused icon a new id. Returns the new workspace, or a French reason when the new id is still
 * refused (then nothing changes). The rules' own id check (pattern, reserved prefixes) runs in the
 * assembly as for any other icon.
 */
export function renameRefused(ws: Workspace, key: number, id: string): { readonly workspace: Workspace } | { readonly error: string } {
  const entry = ws.refused.find((e) => e.key === key);
  if (!entry) return { error: 'Icône introuvable.' };
  const next: IconEntry = { key: entry.key, id, origin: entry.origin, bytes: entry.bytes, image: entry.image, unreadable: entry.unreadable };
  const refusal = refusalFor(ws.icons, next);
  if (refusal) return { error: refusal.message };
  const folders = new Map(ws.folders);
  folders.delete(id);
  return { workspace: { ...ws, icons: [...ws.icons, next], refused: ws.refused.filter((e) => e.key !== key), folders } };
}

/** Renames a placed icon; refused (unchanged) when the id is of dots only or taken by another icon. */
export function renameIcon(ws: Workspace, key: number, id: string): { readonly workspace: Workspace } | { readonly error: string } {
  const entry = ws.icons.find((e) => e.key === key);
  if (!entry) return { error: 'Icône introuvable.' };
  if (entry.id === id) return { workspace: ws };
  const refusal = refusalFor(ws.icons.filter((e) => e.key !== key), { ...entry, id });
  if (refusal) return { error: refusal.message };
  const folders = new Map(ws.folders);
  folders.delete(id);
  return { workspace: { ...ws, icons: ws.icons.map((e) => (e.key === key ? { ...e, id } : e)), folders } };
}

/** Puts a refused duplicate in the place of the icon holding its id (the user chose the newcomer). */
export function replaceWithRefused(ws: Workspace, key: number): { readonly workspace: Workspace } | { readonly error: string } {
  const entry = ws.refused.find((e) => e.key === key);
  if (!entry) return { error: 'Icône introuvable.' };
  if (entry.reason !== 'duplicate') return { error: entry.message };
  const next: IconEntry = { key: entry.key, id: entry.id, origin: entry.origin, bytes: entry.bytes, image: entry.image, unreadable: entry.unreadable };
  const icons = ws.icons.filter((e) => e.id !== entry.id);
  icons.push(next);
  return { workspace: { ...ws, icons, refused: ws.refused.filter((e) => e.key !== key) } };
}

/** Removes a placed or refused icon. */
export function removeIcon(ws: Workspace, key: number): Workspace {
  return { ...ws, icons: ws.icons.filter((e) => e.key !== key), refused: ws.refused.filter((e) => e.key !== key) };
}

/** The rules' input: one folder per icon, then the folders without a texture. */
export function assembleInput(ws: Workspace): AssembleInput {
  const folders: GlyphFolder[] = ws.icons.map((e) => ({ id: e.id, hasTexture: true, image: e.image, unreadable: e.unreadable }));
  for (const id of ws.folders.keys()) {
    if (!ws.icons.some((e) => e.id === id)) folders.push({ id, hasTexture: false, image: null, unreadable: null });
  }
  return {
    folders,
    packJson: ws.packJson?.text ?? null,
    charsJson: ws.charsJson?.text ?? null,
    assetPaths: [...ws.assetPaths],
    vanillaSizes: ws.vanilla?.sizes ?? null,
  };
}
