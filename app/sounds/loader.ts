// Reads the sounds of the opened pack folder through its PackSource (read-only): every file under the
// pack's sounds folder (each `.ogg` read for its header), pack.json, the hand-placed sounds.json and the
// files already in the build's sound output folder. The rules that judge them are in src/rules/sounds.
import { PACK_DIR } from '../../src/pack/layout';
import { joinPath, type PackSource } from '../../src/pack/source';
import { OUTPUT_DIR, SOUNDS_DIR, SOUNDS_JSON } from '../../src/rules/sounds/names';
import { buildListing, type FoundFile, type Listing } from '../../src/rules/sounds/pack';
import { checkpoint } from '../glyphs/loader';

const detail = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Every file under `dir` (relative to it), folders walked depth first, in listing order. */
async function walk(source: PackSource, dir: string, signal: AbortSignal, prefix = ''): Promise<string[]> {
  const entries = (await source.list(dir)) ?? [];
  checkpoint(signal);
  const out: string[] = [];
  for (const e of entries) {
    const rel = prefix === '' ? e.name : `${prefix}/${e.name}`;
    if (e.kind === 'directory') out.push(...(await walk(source, joinPath(dir, e.name), signal, rel)));
    else out.push(rel);
  }
  return out;
}

/** A JSON file: parsed, absent (undefined), or the parse error. */
async function readJson(source: PackSource, path: string, signal: AbortSignal): Promise<{ value: unknown; error?: string }> {
  if (!(await source.exists(path))) return { value: undefined };
  const bytes = await source.readFile(path);
  checkpoint(signal);
  try {
    return { value: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  } catch (e) {
    return { value: undefined, error: detail(e) };
  }
}

/** The pack path of a sound under the sounds folder. */
export const soundFilePath = (path: string): string => joinPath(PACK_DIR, SOUNDS_DIR, ...path.split('/'));

/** Reads and judges the folder's sounds. Stops at its next checkpoint once `signal` is aborted. */
export async function readSoundsFolder(source: PackSource, signal: AbortSignal): Promise<Listing> {
  const paths = await walk(source, joinPath(PACK_DIR, SOUNDS_DIR), signal);
  const files: FoundFile[] = [];
  for (const path of paths) {
    if (!path.endsWith('.ogg')) { files.push({ path, bytes: null }); continue; }
    try {
      const bytes = await source.readFile(soundFilePath(path));
      checkpoint(signal);
      files.push({ path, bytes });
    } catch (e) {
      checkpoint(signal);
      files.push({ path, bytes: null, unread: `illisible : ${detail(e)}` });
    }
  }
  const pack = await readJson(source, joinPath(PACK_DIR, 'pack.json'), signal);
  const sounds = await readJson(source, joinPath(PACK_DIR, ...SOUNDS_JSON.split('/')), signal);
  const outputFiles = await walk(source, joinPath(PACK_DIR, ...OUTPUT_DIR.split('/')), signal);
  return buildListing({
    files,
    packJson: pack.value,
    ...(pack.error !== undefined ? { packJsonError: pack.error } : {}),
    soundsJson: sounds.value,
    ...(sounds.error !== undefined ? { soundsJsonError: sounds.error } : {}),
    outputFiles,
  });
}
