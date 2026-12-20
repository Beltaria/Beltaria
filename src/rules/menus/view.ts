// Reads one menu of the `menus:` block as BeltariaContent does: its size, the slot of every fixed
// button, the configurable buttons, and the refusals the plugin raises at load for that menu
// (rows, slots, buttons and actions, filler and fixed icons, entry states, sounds), each naming its
// dotted path. Not checked, and listed as such: content-id and message keys when items.yml or
// lang.yml was not read, and sound names (no 1.8.8 sound table here). Unknown keys, which the
// plugin only warns about, are not reported. Then lays the chest out cell by cell for the preview.
// Pure: the parsed YAML in, a view out; a value it cannot use falls back to the default and is
// reported, never thrown.
import { matchMaterial } from '../ores/catalog';
import { hasOwn, isMap, JDouble, jstr } from '../ores/values';
import {
  AUTO_PER_PAGE, CATALOGUE_SLOTS, catalogueDefault, COLUMNS, isCatalogue, MAX_ROWS, MIN_ROWS, menuInfo,
  plainText, PREFERENCE_SLOTS, preferenceDefault, PREFERENCES_ROWS, TITLE_MAX,
} from './model';
import type { MenuKey } from './model';
import { MAX_MENU_NODES, withinNodes } from './bounds';

export type Tone = 'ok' | 'warn' | 'refused';

export interface Check {
  readonly tone: Tone;
  readonly text: string;
}

/** What the rest of the folder tells about a menu. */
export interface MenuContext {
  /** Entries of the catalogue (keys of its config.yml map). */
  readonly entryCount: number;
  /** Item ids of items.yml; null when items.yml was not read. */
  readonly items: ReadonlySet<string> | null;
  /** Parsed lang.yml; null when lang.yml was not read. */
  readonly lang: Readonly<Record<string, unknown>> | null;
}

export type ActionView =
  | { readonly kind: 'command'; readonly type: 'player' | 'console'; readonly command: string }
  | { readonly kind: 'message'; readonly key: string }
  | { readonly kind: 'close' }
  | { readonly kind: 'other'; readonly text: string };

export interface ButtonView {
  readonly index: number;
  /** Slot as written when it is an integer, else null. */
  readonly slot: number | null;
  /** `icon.name` as written, colour codes kept; null when absent. */
  readonly name: string | null;
  /** Short label for the preview: the plain name, or "Bouton N". */
  readonly label: string;
  readonly actions: readonly ActionView[];
}

export interface Placed {
  readonly slot: number;
  /** The field that claims the slot, as the plugin names it: `remove-slot`, `buttons[0].slot`. */
  readonly owner: string;
  readonly label: string;
  readonly kind: 'fixed' | 'added';
}

export interface Clash {
  readonly slot: number;
  readonly owner: string;
  readonly first: string;
}

export type CellKind = 'entry' | 'fixed' | 'added' | 'clash' | 'filler';

export interface Cell {
  readonly slot: number;
  readonly kind: CellKind;
  readonly label: string;
}

export interface MenuView {
  readonly key: MenuKey;
  /** Automatic size (catalogues only): `rows` absent or "auto". */
  readonly auto: boolean;
  readonly rows: number;
  readonly size: number;
  /** Entries per page, pages, entries on the first page; 0/1/0 for the preferences menu. */
  readonly perPage: number;
  readonly pages: number;
  readonly onPage: number;
  readonly entryCount: number;
  /** Effective slot of every fixed button, by field (-1: removed). */
  readonly slots: Readonly<Record<string, number>>;
  readonly buttons: readonly ButtonView[];
  readonly placed: readonly Placed[];
  readonly clashes: readonly Clash[];
  /** Refusals as `path : problem`, in the order the plugin meets them. */
  readonly problems: readonly string[];
  /** What could not be checked (a file not read). */
  readonly unchecked: readonly string[];
  readonly cells: readonly Cell[];
  readonly title: string;
}

const MAX_SHOWN = 40;

const stringify: (v: unknown) => string | undefined = JSON.stringify;

/** A YAML value as the refusal quotes it. */
export function shown(v: unknown): string {
  let s: string;
  if (v instanceof JDouble) s = String(v.v);
  else if (typeof v === 'string') s = v;
  else if (v === null || v === undefined) s = 'rien';
  else if (typeof v === 'number' || typeof v === 'boolean') s = String(v);
  // A refusal quotes MAX_SHOWN characters: a bigger tree (an alias chain can stand for billions of
  // values) is never walked to print it.
  else if (!withinNodes(v, MAX_SHOWN)) s = 'valeur trop grande pour être citée';
  else {
    try {
      // JSON.stringify gives undefined for values it cannot write, whatever its declared type says.
      s = stringify(v) ?? 'valeur illisible';
    } catch {
      s = 'valeur illisible';
    }
  }
  return s.length > MAX_SHOWN ? s.slice(0, MAX_SHOWN - 1) + '…' : s;
}

/** A Java int: an integer number within 32 bits. Decimals and texts are not integers. */
export const isInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= -2147483648 && v <= 2147483647;

const valueAt = (map: Readonly<Record<string, unknown>>, key: string): unknown => (hasOwn(map, key) ? map[key] : undefined);
const valueAtExact = valueAt;
// The plugin lower-cases the keys of the maps it reads inside a YAML list (a button, and the maps
// nested in it: icon, actions), so `Slot:` or `Material:` load there. Maps directly under a key
// (filler, fixed icons, entries, sounds) keep their case and are matched exactly with valueAt.
const lowerAt = (map: Readonly<Record<string, unknown>>, key: string): unknown => {
  let found: unknown;
  for (const k of Object.keys(map)) if (k.toLowerCase() === key) found = map[k];
  return found;
};
type Reader = typeof valueAt;
const present = (v: unknown): boolean => v !== undefined && v !== null;

/** The `menus.<key>` map as parsed; `{}` when absent. Reports a block that is not a map. */
export function menuMap(config: Readonly<Record<string, unknown>> | null, key: MenuKey, problems: string[]): Readonly<Record<string, unknown>> {
  if (!config) return {};
  const menus = valueAt(config, 'menus');
  if (!present(menus)) return {};
  if (!isMap(menus)) {
    problems.push(`menus : bloc attendu (menus: puis un menu par ligne), reçu ${shown(menus)}`);
    return {};
  }
  const menu = valueAt(menus, key);
  if (!present(menu)) return {};
  if (!isMap(menu)) {
    problems.push(`menus.${key} : bloc attendu, reçu ${shown(menu)}`);
    return {};
  }
  if (!withinNodes(menu)) {
    problems.push(`menus.${key} : plus de ${String(MAX_MENU_NODES)} valeurs (alias YAML en chaîne ?), bloc ignoré`);
    return {};
  }
  return menu;
}

/** Number of entries of a catalogue: the keys of its config.yml map, 0 when absent or not a map. */
export function entryCount(config: Readonly<Record<string, unknown>> | null, key: MenuKey): number {
  const section = menuInfo(key).entries;
  if (!config || section === null) return 0;
  const map = valueAt(config, section);
  return isMap(map) ? Object.keys(map).length : 0;
}

/** Value of a dotted lang.yml key: undefined when absent. */
export function langValue(lang: Readonly<Record<string, unknown>>, dotted: string): unknown {
  let cur: unknown = lang;
  for (const part of dotted.split('.')) {
    if (!isMap(cur) || !hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

/** The menu's window title: lang.yml's text, or the plugin's default when absent. */
export function menuTitle(lang: Readonly<Record<string, unknown>> | null, key: MenuKey, problems: string[]): string {
  const info = menuInfo(key);
  if (!lang) return info.defaultTitle;
  const dotted = info.titlePath.join('.');
  const v = langValue(lang, dotted);
  if (!present(v)) return info.defaultTitle;
  if (typeof v !== 'string') {
    problems.push(`lang.yml > ${dotted} : texte attendu, reçu ${shown(v)}`);
    return info.defaultTitle;
  }
  return v;
}

/**
 * The common icon block: `material` (+ `data`) or `content-id`, with `name`, `lore`, `glow`.
 * `required`: an absent icon is refused (configurable buttons); otherwise it keeps the default
 * (filler, fixed icons).
 */
function readIcon(raw: unknown, path: string, ctx: MenuContext, problems: string[], unchecked: string[], required = true, valueAt: Reader = valueAtExact): string | null {
  if (!present(raw)) {
    if (required) problems.push(`${path} : icône absente (material: … ou content-id: …)`);
    return null;
  }
  if (!isMap(raw)) {
    problems.push(`${path} : bloc d’icône attendu, reçu ${shown(raw)}`);
    return null;
  }
  const glow = valueAt(raw, 'glow');
  if (present(glow) && typeof glow !== 'boolean') problems.push(`${path}.glow : true ou false attendu, reçu ${shown(glow)}`);
  const name = valueAt(raw, 'name');
  const lore = valueAt(raw, 'lore');
  if (present(lore) && !Array.isArray(lore)) problems.push(`${path}.lore : liste de lignes attendue, reçu ${shown(lore)}`);
  const contentId = valueAt(raw, 'content-id');
  if (present(contentId)) {
    if (present(valueAt(raw, 'material')) || present(valueAt(raw, 'data'))) {
      problems.push(`${path} : material ou content-id, pas les deux : l’item d’items.yml porte déjà sa matière`);
    } else {
      const id = shown(contentId).trim();
      if (id === '') problems.push(`${path}.content-id : identifiant d’items.yml attendu`);
      else if (ctx.items === null) unchecked.push(`${path}.content-id : items.yml non lu, l’item ${id} n’est pas vérifié`);
      else if (!ctx.items.has(id)) problems.push(`${path}.content-id : item inconnu de items.yml : ${id}`);
    }
  } else {
    const material = valueAt(raw, 'material');
    if (!present(material)) {
      problems.push(`${path}.material : matière absente (material: ARROW), ou un item d’items.yml (content-id: <id>)`);
    } else if (isMap(material)) {
      // A block is a section on the server: its text names no material.
      problems.push(`${path}.material : nom de matière attendu, reçu ${shown(material)}`);
    } else {
      // The server reads the value as Java text (a list too: "[ARROW]") and resolves it like
      // Material.matchMaterial: a numeric id, or the name in any case, spaces as "_", other
      // characters dropped. The menu is bounded in nodes (menuMap), so jstr stays small.
      const found = matchMaterial(jstr(material));
      if (found === null) problems.push(`${path}.material : matière inconnue de la 1.8.8 : ${shown(material)}`);
      else if (found.name === 'AIR') problems.push(`${path}.material : l’air n’a pas d’icône`);
    }
    const data = valueAt(raw, 'data');
    if (present(data)) {
      if (!isInt(data)) problems.push(`${path}.data : nombre entier attendu, reçu ${shown(data)}`);
      else if (data < 0 || data > 32767) problems.push(`${path}.data : valeur entre 0 et 32767 attendue, reçu ${String(data)}`);
    }
  }
  return present(name) ? shown(name) : null;
}

const CATALOGUE_ICONS = ['remove-icon', 'remove-none-icon', 'options-icon', 'previous-icon', 'next-icon'] as const;
const PREFERENCES_ICONS = ['back-icon', 'toggle-on-icon', 'toggle-off-icon'] as const;
const ENTRY_STATES = ['selected', 'available', 'locked'] as const;
const CATALOGUE_SOUNDS = ['equip', 'remove', 'denied', 'page', 'options', 'button'] as const;
const PREFERENCES_SOUNDS = ['toggle', 'back', 'button'] as const;

/** `filler` then each fixed icon, all optional, in the server's order. */
function readDecor(menu: Readonly<Record<string, unknown>>, path: string, icons: readonly string[], ctx: MenuContext, problems: string[], unchecked: string[]): void {
  readIcon(valueAt(menu, 'filler'), `${path}.filler`, ctx, problems, unchecked, false);
  for (const key of icons) readIcon(valueAt(menu, key), `${path}.${key}`, ctx, problems, unchecked, false);
}

const isBool = (v: unknown): boolean => !present(v) || typeof v === 'boolean';

/** `entries:` of a catalogue: per state, a block with a `lore` list and a `glow` boolean. */
function readEntries(raw: unknown, path: string, problems: string[]): void {
  if (!present(raw)) return;
  if (!isMap(raw)) {
    problems.push(`${path} : bloc attendu (${ENTRY_STATES.join(', ')}), reçu ${shown(raw)}`);
    return;
  }
  for (const state of ENTRY_STATES) {
    const entry = valueAt(raw, state);
    if (!present(entry)) continue;
    const at = `${path}.${state}`;
    if (!isMap(entry)) {
      problems.push(`${at} : bloc attendu (lore, glow), reçu ${shown(entry)}`);
      continue;
    }
    const lore = valueAt(entry, 'lore');
    if (present(lore) && !Array.isArray(lore)) problems.push(`${at}.lore : liste de lignes attendue, reçu ${shown(lore)}`);
    const glow = valueAt(entry, 'glow');
    if (!isBool(glow)) problems.push(`${at}.glow : true ou false attendu, reçu ${shown(glow)}`);
  }
}

const numberOf = (v: unknown): number | null => (v instanceof JDouble ? v.v : typeof v === 'number' ? v : null);

/**
 * `sounds:`: per key, a sound name or `{ sound, volume, pitch }`; volume in ]0, 10], pitch in
 * [0.5, 2], checked before the name as the server does. The Studio has no 1.8.8 sound table, so a
 * name is refused only when no enum constant could have it (empty, characters outside A-Z 0-9 _);
 * the others are listed as not checked, one line per block.
 */
function readSounds(raw: unknown, path: string, keys: readonly string[], problems: string[], unchecked: string[]): void {
  if (!present(raw)) return;
  if (!isMap(raw)) {
    problems.push(`${path} : bloc attendu (${keys.join(', ')}), reçu ${shown(raw)}`);
    return;
  }
  const names: string[] = [];
  for (const key of keys) {
    const sound = valueAt(raw, key);
    if (!present(sound)) continue;
    const at = `${path}.${key}`;
    let name: string;
    let nameAt = at;
    let volume = 1;
    let pitch = 1;
    if (typeof sound === 'string') name = sound;
    else if (!isMap(sound)) {
      problems.push(`${at} : nom de son (CLICK) ou bloc (sound, volume, pitch) attendu, reçu ${shown(sound)}`);
      continue;
    } else {
      const rawName = valueAt(sound, 'sound');
      if (!present(rawName)) {
        problems.push(`${at}.sound : nom de son absent (sound: CLICK)`);
        continue;
      }
      name = jstr(rawName);
      nameAt = `${at}.sound`;
      const rawVolume = valueAt(sound, 'volume');
      const rawPitch = valueAt(sound, 'pitch');
      const v = present(rawVolume) ? numberOf(rawVolume) : 1;
      const p = present(rawPitch) ? numberOf(rawPitch) : 1;
      if (v === null) {
        problems.push(`${at}.volume : nombre attendu, reçu ${shown(rawVolume)}`);
        continue;
      }
      if (p === null) {
        problems.push(`${at}.pitch : nombre attendu, reçu ${shown(rawPitch)}`);
        continue;
      }
      volume = v;
      pitch = p;
    }
    if (!(volume > 0 && volume <= 10)) {
      problems.push(`${at}.volume : volume entre 0 (exclu) et 10 attendu, reçu ${String(volume)}`);
      continue;
    }
    if (!(pitch >= 0.5 && pitch <= 2)) {
      problems.push(`${at}.pitch : hauteur entre 0.5 et 2 attendue, reçu ${String(pitch)}`);
      continue;
    }
    const constant = name.trim().toUpperCase();
    if (!/^[A-Z0-9_]+$/.test(constant)) {
      problems.push(`${nameAt} : son inconnu : ${constant === '' ? 'rien d’écrit' : shown(name)}`);
      continue;
    }
    names.push(constant);
  }
  if (names.length > 0) unchecked.push(`${path} : noms de son ${names.join(', ')} non vérifiés, le Studio n’a pas la liste des sons de la 1.8.8`);
}

// Only called for a button's actions, maps inside a list: keys are read in lower case.
function readAction(raw: unknown, path: string, ctx: MenuContext, problems: string[], unchecked: string[]): ActionView {
  const valueAt = lowerAt;
  if (!isMap(raw)) {
    problems.push(`${path} : action attendue ({ type: player, command: … }), reçu ${shown(raw)}`);
    return { kind: 'other', text: shown(raw) };
  }
  const type = present(valueAt(raw, 'type')) ? shown(valueAt(raw, 'type')).trim().toLowerCase() : '';
  if (type === 'player' || type === 'console') {
    const rawCommand = valueAt(raw, 'command');
    let command = present(rawCommand) ? (typeof rawCommand === 'string' ? rawCommand : shown(rawCommand)).trim() : '';
    if (command.startsWith('/')) command = command.slice(1).trim();
    if (command === '') problems.push(`${path}.command : commande absente`);
    return { kind: 'command', type, command: present(rawCommand) ? shown(rawCommand) : '' };
  }
  if (type === 'message') {
    const key = present(valueAt(raw, 'key')) ? shown(valueAt(raw, 'key')).trim() : '';
    if (key === '') problems.push(`${path}.key : clé de lang.yml absente (key: <clé>)`);
    else if (ctx.lang === null) unchecked.push(`${path}.key : lang.yml non lu, la clé ${key} n’est pas vérifiée`);
    else {
      const v = langValue(ctx.lang, key);
      if (!present(v)) problems.push(`${path}.key : clé ${key} absente de lang.yml : ajoute-la`);
      else if (isMap(v)) problems.push(`${path}.key : ${key} est une section de lang.yml, pas un texte : nomme une clé de texte`);
    }
    return { kind: 'message', key };
  }
  if (type === 'close') return { kind: 'close' };
  problems.push(`${path}.type : player, console, message ou close attendu, reçu ${shown(valueAt(raw, 'type'))}`);
  return { kind: 'other', text: type };
}

function readButtons(raw: unknown, path: string, size: number, ctx: MenuContext, problems: string[], unchecked: string[]): ButtonView[] {
  if (!present(raw)) return [];
  if (!Array.isArray(raw)) {
    problems.push(`${path} : liste de boutons attendue (- slot: …), reçu ${shown(raw)}`);
    return [];
  }
  return (raw as readonly unknown[]).map((entry, index): ButtonView => {
    const at = `${path}[${String(index)}]`;
    const fallback = `Bouton ${String(index + 1)}`;
    if (!isMap(entry)) {
      problems.push(`${at} : bouton attendu (slot, icon, actions), reçu ${shown(entry)}`);
      return { index, slot: null, name: null, label: fallback, actions: [] };
    }
    const rawSlot = lowerAt(entry, 'slot');
    let slot: number | null = null;
    if (!present(rawSlot)) problems.push(`${at}.slot : case du bouton absente`);
    else if (!isInt(rawSlot)) problems.push(`${at}.slot : nombre entier attendu, reçu ${shown(rawSlot)}`);
    else {
      slot = rawSlot;
      if (slot < 0 || slot >= size) problems.push(`${at}.slot : case ${String(slot)} hors du menu, qui va de 0 à ${String(size - 1)}`);
    }
    const name = readIcon(lowerAt(entry, 'icon'), `${at}.icon`, ctx, problems, unchecked, true, lowerAt);
    const rawActions = lowerAt(entry, 'actions');
    let actions: ActionView[] = [];
    if (!Array.isArray(rawActions) || rawActions.length === 0) {
      problems.push(`${at}.actions : au moins une action attendue (player, console, message, close)`);
    } else {
      actions = (rawActions as readonly unknown[]).map((a, i) => readAction(a, `${at}.actions[${String(i)}]`, ctx, problems, unchecked));
    }
    const plain = name === null ? '' : plainText(name).trim();
    return { index, slot, name, label: plain === '' ? fallback : plain, actions };
  });
}

/** A fixed slot as the plugin reads it: absent, the default; else an integer within the chest. */
function readSlot(menu: Readonly<Record<string, unknown>>, path: string, field: string, def: number, size: number, removable: boolean, problems: string[]): number {
  const raw = valueAt(menu, field);
  if (!present(raw)) return def;
  if (!isInt(raw)) {
    problems.push(`${path}.${field} : nombre entier attendu, reçu ${shown(raw)}`);
    return def;
  }
  const min = removable ? -1 : 0;
  if (raw < min || raw >= size) {
    problems.push(`${path}.${field} : case ${String(raw)} hors du menu, qui va de 0 à ${String(size - 1)}` + (removable ? ' (-1 retire ce bouton)' : ' (cette flèche ne se retire pas)'));
    return raw;
  }
  return raw;
}

const ENTRIES_OWNER = (perPage: number): string => `les entrées (cases 0 à ${String(perPage - 1)}, toutes les lignes sauf la dernière)`;

/** Claims slots in order; a slot claimed twice is a clash naming both. Slots outside the chest are skipped. */
function claim(placed: readonly Placed[], size: number, reserved: number, path: string, problems: string[]): Clash[] {
  const taken = new Map<number, string>();
  for (let i = 0; i < reserved; i++) taken.set(i, ENTRIES_OWNER(reserved));
  const clashes: Clash[] = [];
  for (const p of placed) {
    if (p.slot < 0 || p.slot >= size) continue;
    const first = taken.get(p.slot);
    if (first !== undefined) {
      clashes.push({ slot: p.slot, owner: p.owner, first });
      problems.push(`${path}.${p.owner} : case ${String(p.slot)} déjà prise par ${first}`);
    } else taken.set(p.slot, p.owner);
  }
  return clashes;
}

function layCells(size: number, onPage: number, reserved: number, placed: readonly Placed[]): Cell[] {
  const cells: { slot: number; kind: CellKind; label: string; claims: number }[] = [];
  for (let slot = 0; slot < size; slot++) {
    cells.push({ slot, kind: slot < onPage ? 'entry' : 'filler', label: '', claims: slot < reserved ? 1 : 0 });
  }
  for (const p of placed) {
    const c = cells[p.slot];
    if (!c) continue;
    c.claims += 1;
    c.label = p.label;
    c.kind = c.claims > 1 ? 'clash' : p.kind;
  }
  return cells.map(({ slot, kind, label }) => ({ slot, kind, label }));
}

/** The whole view of menu `key` from the parsed config.yml and what the folder tells. */
export function menuView(config: Readonly<Record<string, unknown>> | null, key: MenuKey, ctx: MenuContext): MenuView {
  const problems: string[] = [];
  const unchecked: string[] = [];
  const path = `menus.${key}`;
  const menu = menuMap(config, key, problems);
  const title = menuTitle(ctx.lang, key, problems);
  const n = Math.max(0, ctx.entryCount);
  const slots: Record<string, number> = {};
  const placed: Placed[] = [];

  if (!isCatalogue(key)) {
    const rawRows = valueAt(menu, 'rows');
    let rows = PREFERENCES_ROWS;
    if (present(rawRows)) {
      if (!isInt(rawRows)) problems.push(`${path}.rows : nombre entier attendu, reçu ${shown(rawRows)}`);
      else if (rawRows < MIN_ROWS || rawRows > MAX_ROWS) problems.push(`${path}.rows : ${String(MIN_ROWS)} à ${String(MAX_ROWS)} attendu, reçu ${String(rawRows)}`);
      else rows = rawRows;
    }
    const size = rows * COLUMNS;
    readDecor(menu, path, PREFERENCES_ICONS, ctx, problems, unchecked);
    const buttons = readButtons(valueAt(menu, 'buttons'), `${path}.buttons`, size, ctx, problems, unchecked);
    readSounds(valueAt(menu, 'sounds'), `${path}.sounds`, PREFERENCES_SOUNDS, problems, unchecked);
    for (const s of PREFERENCE_SLOTS) {
      const slot = readSlot(menu, path, s.field, preferenceDefault(s.field, rows), size, true, problems);
      slots[s.field] = slot;
      placed.push({ slot, owner: s.field, label: s.short, kind: 'fixed' });
    }
    for (const b of buttons) if (b.slot !== null) placed.push({ slot: b.slot, owner: `buttons[${String(b.index)}].slot`, label: b.label, kind: 'added' });
    const clashes = claim(placed, size, 0, path, problems);
    return { key, auto: false, rows, size, perPage: 0, pages: 1, onPage: 0, entryCount: 0, slots, buttons, placed, clashes, problems, unchecked, cells: layCells(size, 0, 0, placed), title };
  }

  readDecor(menu, path, CATALOGUE_ICONS, ctx, problems, unchecked);
  readEntries(valueAt(menu, 'entries'), `${path}.entries`, problems);
  readSounds(valueAt(menu, 'sounds'), `${path}.sounds`, CATALOGUE_SOUNDS, problems, unchecked);
  const rawRows = valueAt(menu, 'rows');
  const autoWord = typeof rawRows === 'string' && rawRows.trim().toLowerCase() === 'auto';
  let fixedRows: number | null = null;
  if (present(rawRows) && !autoWord) {
    if (!isInt(rawRows)) problems.push(`${path}.rows : ${String(MIN_ROWS)} à ${String(MAX_ROWS)} ou auto attendu, reçu ${shown(rawRows)}`);
    else if (rawRows < MIN_ROWS || rawRows > MAX_ROWS) problems.push(`${path}.rows : ${String(MIN_ROWS)} à ${String(MAX_ROWS)} ou auto attendu (une ligne d’entrées au moins, puis la ligne du bas), reçu ${String(rawRows)}`);
    else fixedRows = rawRows;
  }

  if (fixedRows === null) {
    // Automatic size: the bottom row follows the number of entries, so no slot may be named.
    const perPage = AUTO_PER_PAGE;
    const pages = Math.max(1, Math.ceil(n / perPage));
    const onPage = Math.min(perPage, n);
    const entryRows = Math.max(1, Math.ceil(onPage / COLUMNS));
    const size = pages > 1 ? MAX_ROWS * COLUMNS : (entryRows + 1) * COLUMNS;
    const rows = size / COLUMNS;
    for (const s of CATALOGUE_SLOTS) {
      if (present(valueAt(menu, s.field))) problems.push(`${path}.${s.field} : demande une taille fixe : choisis un nombre de lignes (2 à 6), la taille auto suit le catalogue`);
    }
    const rawButtons = valueAt(menu, 'buttons');
    if (Array.isArray(rawButtons) && rawButtons.length > 0) {
      problems.push(`${path}.buttons : demande une taille fixe : choisis un nombre de lignes (2 à 6), la taille auto suit le catalogue et déplacerait les boutons`);
    }
    const buttons = readButtons(rawButtons, `${path}.buttons`, MAX_ROWS * COLUMNS, ctx, problems, unchecked);
    const bottom = size - COLUMNS;
    const auto: Record<string, number> = { 'remove-slot': bottom + 4, 'options-slot': bottom + 6, 'previous-slot': bottom, 'next-slot': size - 1 };
    for (const s of CATALOGUE_SLOTS) {
      const slot = auto[s.field] ?? -1;
      slots[s.field] = slot;
      placed.push({ slot, owner: s.field, label: s.short, kind: 'fixed' });
    }
    return { key, auto: true, rows, size, perPage, pages, onPage, entryCount: n, slots, buttons, placed, clashes: [], problems, unchecked, cells: layCells(size, onPage, 0, placed), title };
  }

  const rows = fixedRows;
  const size = rows * COLUMNS;
  const perPage = (rows - 1) * COLUMNS;
  const pages = Math.max(1, Math.ceil(n / perPage));
  const onPage = Math.min(perPage, n);
  for (const s of CATALOGUE_SLOTS) {
    const slot = readSlot(menu, path, s.field, catalogueDefault(s.field, rows), size, s.removable, problems);
    slots[s.field] = slot;
    placed.push({ slot, owner: s.field, label: s.short, kind: 'fixed' });
  }
  const buttons = readButtons(valueAt(menu, 'buttons'), `${path}.buttons`, size, ctx, problems, unchecked);
  for (const b of buttons) if (b.slot !== null) placed.push({ slot: b.slot, owner: `buttons[${String(b.index)}].slot`, label: b.label, kind: 'added' });
  const clashes = claim(placed, size, perPage, path, problems);
  return { key, auto: false, rows, size, perPage, pages, onPage, entryCount: n, slots, buttons, placed, clashes, problems, unchecked, cells: layCells(size, onPage, perPage, placed), title };
}

/** Whether a button is the menu's « Retour » (its plain name). */
export const isBackButton = (b: ButtonView): boolean => b.name !== null && plainText(b.name).trim().toLowerCase() === 'retour';

/** Beltaria rule: one « Retour » button, in the last slot (bottom right), back to the parent menu. */
export function backCheck(view: MenuView): Check {
  const last = view.size - 1;
  const backs: number[] = [];
  if (view.key === 'preferences') {
    const back = view.slots['back-slot'] ?? -1;
    if (back >= 0) backs.push(back);
  }
  for (const b of view.buttons) if (isBackButton(b) && b.slot !== null) backs.push(b.slot);
  if (backs.length > 1) return { tone: 'warn', text: `Règle Beltaria : un seul bouton Retour, en dernière case, la ${String(last)} ; il y en a ${String(backs.length)}.` };
  if (backs.length === 1 && backs[0] === last) return { tone: 'ok', text: `Règle Beltaria : le bouton Retour est en dernière case, la ${String(last)}.` };
  if (view.auto) return { tone: 'warn', text: `Règle Beltaria : le bouton Retour va en dernière case ; choisis d’abord un nombre de lignes, la taille auto refuse les boutons ajoutés.` };
  return { tone: 'warn', text: `Règle Beltaria : le bouton Retour va en dernière case, la ${String(last)}.` };
}

const noun = (key: MenuKey, count: number): string => menuInfo(key).noun[count > 1 ? 1 : 0];

/** "12 auras sur 25 affichées, 27 par page, 1 page". */
export function pageText(view: MenuView): string {
  const shownWord = view.onPage > 1 ? 'affichées' : 'affichée';
  return `${String(view.onPage)} ${noun(view.key, view.onPage)} sur ${String(view.entryCount)} ${shownWord}, ${String(view.perPage)} par page, ${String(view.pages)} ${view.pages > 1 ? 'pages' : 'page'}`;
}

/** Several pages need both arrows inside the chest. */
export function pagesCheck(view: MenuView): Check {
  const n = view.entryCount;
  if (view.pages <= 1) {
    if (n === 0) return { tone: 'ok', text: `Conforme : aucune ${noun(view.key, 1)} pour l’instant, une page de ${String(view.perPage)}.` };
    return { tone: 'ok', text: `Conforme : ${String(n)} ${noun(view.key, n)} ${n > 1 ? 'tiennent' : 'tient'} sur une page de ${String(view.perPage)}.` };
  }
  const inside = (f: string): boolean => {
    const s = view.slots[f] ?? -1;
    return s >= 0 && s < view.size;
  };
  if (!inside('previous-slot') || !inside('next-slot')) {
    return { tone: 'warn', text: `À corriger : ${String(n)} ${noun(view.key, n)} font ${String(view.pages)} pages, et une flèche de page est hors du menu.` };
  }
  return { tone: 'ok', text: `Conforme : ${String(view.pages)} pages, les deux flèches sont là.` };
}

/** The 1.8 client refuses a window title over 32 characters, colour codes included. */
export function titleCheck(title: string): Check {
  return title.length <= TITLE_MAX
    ? { tone: 'ok', text: `Conforme : titre de ${String(TITLE_MAX)} caractères au plus.` }
    : { tone: 'refused', text: `Refusé : le titre dépasse ${String(TITLE_MAX)} caractères, codes couleur compris.` };
}

/** Every check of the Vérifications card, refusals first. */
export function checks(view: MenuView): Check[] {
  const out: Check[] = view.problems.map((p) => ({ tone: 'refused', text: `Refusé : ${p}.` }));
  if (view.clashes.length === 0) out.push({ tone: 'ok', text: 'Conforme : aucune case prise deux fois.' });
  for (const u of view.unchecked) out.push({ tone: 'warn', text: `Non vérifié : ${u}.` });
  out.push(backCheck(view));
  if (isCatalogue(view.key)) out.push(pagesCheck(view));
  out.push(titleCheck(view.title));
  return out;
}
