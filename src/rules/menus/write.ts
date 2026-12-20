// Writes a menu's settings into config.yml and its title into lang.yml, touching only the lines that
// change: comments, key order and the rest of the file stay as they were. Each write is read back and
// compared with what was asked; a text that would not give exactly that (anchor, alias, a style the
// line editor cannot place) is refused with an EditError, the text unchanged.
import { appendOre, applyValue, deepEq, EditError, flowText } from '../ores/edit';
import { findNode, indexLines } from '../ores/lines';
import { hasOwn, isMap } from '../ores/values';
import { load } from '../ores/yaml';
import { MAX_MENU_NODES, withinNodes } from './bounds';
import { menuInfo } from './model';
import { atLine, yamlReason } from './reason';
import type { MenuKey } from './model';
import type { RawMap } from './edit';

const present = (v: unknown): boolean => v !== undefined && v !== null;

/** A copy of the map without one key, the other keys in their order. */
const dropKey = (map: RawMap, key: string): Record<string, unknown> => Object.fromEntries(Object.entries(map).filter(([k]) => k !== key));

/** The file as given: a text that does not read is the file's fault, named in French. */
function parsed(text: string, file: string): Readonly<Record<string, unknown>> {
  const l = load(text);
  if (l.kind !== 'ok') throw new EditError(`${file} illisible${atLine(l.line)} : ${yamlReason(l.message)} ; corrige-le avant de régler un menu.`, []);
  return l.data;
}

/** The edited text read back; null when it does not read, which the caller refuses as its own edit. */
function readBack(text: string): Readonly<Record<string, unknown>> | null {
  const l = load(text);
  return l.kind === 'ok' ? l.data : null;
}

const tooBig = (): EditError => new EditError(`config.yml : le bloc menus dépasse ${String(MAX_MENU_NODES)} valeurs (alias YAML en chaîne ?), écriture refusée.`, ['menus']);

/** A menu map as written: an empty buttons list is left out. */
function cleaned(menu: RawMap): RawMap {
  const b = hasOwn(menu, 'buttons') ? menu['buttons'] : undefined;
  if (Array.isArray(b) && b.length === 0) {
    const out: Record<string, unknown> = { ...menu };
    delete out['buttons'];
    return out;
  }
  return menu;
}

/** `buttons: [{…}, {…}]` on one line becomes a block list, one button per line. */
function buttonsAsBlock(text: string, key: MenuKey): string {
  const idx = indexLines(text);
  const n = findNode(idx, ['menus', key, 'buttons']);
  if (!n || !n.inline || n.colon === undefined) return text;
  const raw = idx.lines[n.line] ?? '';
  if (!raw.slice(n.vs, n.ve).startsWith('[')) return text;
  const data = readBack(text);
  const menus = data ? data['menus'] : undefined;
  const menu = isMap(menus) ? menus[key] : undefined;
  const buttons = isMap(menu) ? menu['buttons'] : undefined;
  if (!Array.isArray(buttons)) return text;
  const pad = ' '.repeat(n.indent + 2);
  const comment = raw.slice(n.ve).trim();
  const lines = idx.lines.slice();
  lines.splice(n.line, n.end - n.line + 1,
    raw.slice(0, n.colon) + (comment.startsWith('#') ? ' ' + comment : ''),
    ...(buttons as readonly unknown[]).map((b) => `${pad}- ${flowText(b)}`));
  return lines.join(idx.nl);
}

/**
 * config.yml with `menus.<key>` set to `menu` (an empty map removes the menu's block). Throws an
 * EditError when the file cannot be read or the result would not read back as asked.
 */
export function writeMenu(text: string, key: MenuKey, menu: RawMap): string {
  const data = parsed(text, 'config.yml');
  const old = hasOwn(data, 'menus') ? data['menus'] : undefined;
  if (present(old) && !isMap(old)) throw new EditError('config.yml : menus n’est pas un bloc, corrige le fichier avant de régler un menu.', ['menus']);
  if (!withinNodes(old)) throw tooBig();
  const oldMap: RawMap = isMap(old) ? old : {};
  const value = cleaned(menu);
  const next: Record<string, unknown> = Object.keys(value).length > 0 ? { ...oldMap, [key]: value } : dropKey(oldMap, key);
  if (old === undefined && Object.keys(next).length === 0) return text;
  if (isMap(old) && deepEq(old, next)) return text;

  let out = old === undefined ? appendOre(text, 'menus', next) : applyValue(text, ['menus'], old, next);
  const oldButtons = isMap(oldMap[key]) ? oldMap[key]['buttons'] : undefined;
  if (!deepEq(oldButtons, value['buttons'])) out = buttonsAsBlock(out, key);

  // The whole document must read back as before with only menus changed: a line edit that spilled
  // into another block would otherwise be written. The files given here were bounded in values when
  // read (decodeFile), so walking them is cheap.
  const back = readBack(out);
  if (back === null || !deepEq(back, { ...data, menus: next })) throw new EditError(`config.yml : le réglage de menus.${key} ne se relit pas tel quel (ancre, alias ou style YAML non pris en charge) ; le fichier n’est pas modifié.`, ['menus', key]);
  return out;
}

/**
 * lang.yml with the menu's window title set to `title`; null removes the key (the plugin's default
 * title applies). Throws an EditError when the file cannot be read or the title would not read back.
 */
export function writeTitle(text: string, key: MenuKey, title: string | null): string {
  const data = parsed(text, 'lang.yml');
  const [section, field] = menuInfo(key).titlePath;
  const dotted = `${section}.${field}`;
  const old = hasOwn(data, section) ? data[section] : undefined;
  if (present(old) && !isMap(old)) throw new EditError(`lang.yml : ${section} n’est pas un bloc, corrige le fichier avant de changer le titre.`, [section]);
  if (!withinNodes(old)) throw new EditError(`lang.yml : le bloc ${section} dépasse ${String(MAX_MENU_NODES)} valeurs (alias YAML en chaîne ?), écriture refusée.`, [section]);
  const oldMap: RawMap = isMap(old) ? old : {};
  let out: string;
  let next: Record<string, unknown>;
  if (title === null) {
    if (!hasOwn(oldMap, field)) return text;
    next = dropKey(oldMap, field);
    out = applyValue(text, [section], old, next);
  } else {
    if (oldMap[field] === title) return text;
    next = { ...oldMap, [field]: title };
    out = old === undefined ? appendOre(text, section, next) : applyValue(text, [section], old, next);
  }
  // As for config.yml: the whole document reads back as before, only the title changed.
  const back = readBack(out);
  if (back === null || !deepEq(back, { ...data, [section]: next })) throw new EditError(`lang.yml : le titre ${dotted} ne se relit pas tel quel (ancre, alias ou style YAML non pris en charge) ; le fichier n’est pas modifié.`, [section, field]);
  return out;
}

/**
 * What config.yml will hold for this menu, as a block to paste; '' when the menu has no setting.
 * Throws the write's EditError for a menu too big to write.
 */
export function menuSnippet(key: MenuKey, menu: RawMap): string {
  if (!withinNodes(menu)) throw tooBig();
  return writeMenu('', key, menu).trimEnd();
}

/** What lang.yml will hold for the title, as a block to paste. */
export function titleSnippet(key: MenuKey, title: string): string {
  return writeTitle('', key, title).trimEnd();
}
