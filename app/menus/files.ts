// The screen boundary for the three yml files the Menus screen reads. Every file is untrusted: its size
// is bounded before any decoding, it must be UTF-8, and a text the YAML reader cannot read is kept out
// with a French message naming the file. Nothing here throws on bad input.
import { load as yamlLoad } from 'js-yaml';
import { withinNodes } from '../../src/rules/menus/bounds';
import { atLine, yamlReason } from '../../src/rules/menus/reason';
import { load, ORES_SCHEMA } from '../../src/rules/ores/yaml';
import type { Loaded } from '../../src/rules/ores/yaml';

export type MenuFile = 'config' | 'lang' | 'items';

export const MENU_FILES: readonly MenuFile[] = ['config', 'lang', 'items'];

export const FILE_NAMES: Readonly<Record<MenuFile, string>> = { config: 'config.yml', lang: 'lang.yml', items: 'items.yml' };

/** Where each file lives in the opened folder. */
export const FOLDER_PATHS: Readonly<Record<MenuFile, string>> = {
  config: 'src/main/resources/config.yml',
  lang: 'src/main/resources/lang.yml',
  items: 'src/main/resources/items.yml',
};

/** A yml file of the content project is a few hundred KiB at most; past this, it is not read. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;

/** Which of the three files a picked or dropped name is, or null. */
export function fileOf(name: string): MenuFile | null {
  const base = (name.split('/').pop() ?? name).toLowerCase();
  for (const f of MENU_FILES) if (FILE_NAMES[f] === base) return f;
  return null;
}

export type Decoded = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly problem: string };

const mib = (n: number): string => (n / (1024 * 1024)).toFixed(1).replace('.', ',');

/** The text of a file's bytes, or why it is refused (size first, then UTF-8, then YAML). */
export function decodeFile(name: string, bytes: Uint8Array): Decoded {
  if (bytes.byteLength > MAX_FILE_BYTES) {
    return { ok: false, problem: `${name} : fichier trop gros (${mib(bytes.byteLength)} Mo, ${mib(MAX_FILE_BYTES)} Mo au plus), il n’est pas lu.` };
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, problem: `${name} : ce n’est pas du texte UTF-8, il n’est pas lu.` };
  }
  if (text.startsWith('\uFEFF')) text = text.slice(1);
  const l = boundedLoad(text);
  if (l === 'too-many') return { ok: false, problem: `${name} : plus de ${String(MAX_FILE_NODES)} valeurs une fois les alias YAML déroulés (alias en chaîne ?), il n’est pas lu.` };
  if (l.kind !== 'ok') return { ok: false, problem: `${name} illisible${atLine(l.line)} : ${yamlReason(l.message)}. Il n’est pas lu.` };
  return { ok: true, text };
}

/**
 * Most values a whole file may stand for, aliases counted each time they are met. A real items.yml
 * holds a few thousand; a chain of anchors of a few hundred bytes stands for billions.
 */
export const MAX_FILE_NODES = 500_000;

/**
 * The shared YAML reader, run only once the tree behind the aliases is known to be small: js-yaml
 * shares an aliased value, but the reader walks every map of the result, so an unbounded chain hangs.
 */
function boundedLoad(text: string): Loaded | 'too-many' {
  let raw: unknown;
  try {
    raw = yamlLoad(text, { schema: ORES_SCHEMA, json: true });
  } catch {
    return load(text); // the reader reports the syntax error with its line
  }
  return withinNodes(raw, MAX_FILE_NODES) ? load(text) : 'too-many';
}

/** The parsed top level of a text already accepted by decodeFile (or written by the rules), or null. */
export function parsed(text: string | null): Readonly<Record<string, unknown>> | null {
  if (text === null) return null;
  const l = boundedLoad(text);
  return l !== 'too-many' && l.kind === 'ok' ? l.data : null;
}
