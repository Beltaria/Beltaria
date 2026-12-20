// Edits of one menu's settings, as pure transforms of its parsed map: the result is the map to
// write, or the reason the edit is refused (in French). Keys the screen does not handle (icons,
// sounds, entries, filler, unknown keys) are carried over untouched.
import { hasOwn, isMap } from '../ores/values';
import { catalogueDefault, COLUMNS, isCatalogue, MAX_ROWS, MIN_ROWS, PREFERENCE_SLOTS, preferenceDefault, PREFERENCES_ROWS, CATALOGUE_SLOTS } from './model';
import type { CatalogueSlotField, MenuKey } from './model';
import { backCheck, isBackButton } from './view';
import type { MenuView } from './view';

export type RawMap = Readonly<Record<string, unknown>>;
export type Edited = { readonly ok: true; readonly menu: RawMap } | { readonly ok: false; readonly reason: string };

const ok = (menu: RawMap): Edited => ({ ok: true, menu });
const refuse = (reason: string): Edited => ({ ok: false, reason });

export const RETOUR_NAME = '&eRetour';

const without = (map: RawMap, key: string): RawMap => Object.fromEntries(Object.entries(map).filter(([k]) => k !== key));

const slotFields = (key: MenuKey): readonly string[] =>
  isCatalogue(key) ? CATALOGUE_SLOTS.map((s) => s.field) : PREFERENCE_SLOTS.map((s) => s.field);

const defaultOf = (key: MenuKey, field: string, rows: number): number =>
  isCatalogue(key) ? catalogueDefault(field as CatalogueSlotField, rows) : preferenceDefault(field, rows);

/** The raw buttons list, or null when `buttons` is present and not a list. */
function rawButtons(menu: RawMap): unknown[] | null {
  const b = hasOwn(menu, 'buttons') ? menu['buttons'] : undefined;
  if (b === undefined || b === null) return [];
  return Array.isArray(b) ? (b as unknown[]).slice() : null;
}

const isLower = (map: RawMap): boolean => Object.keys(map).every((k) => k === k.toLowerCase());

/**
 * True when the button, its icon or one of its actions has a key that is not all lower-case. The
 * screen reads such a button (the plugin lower-cases keys inside a list) but never edits it: an edit
 * writes lower-case keys and would leave both spellings side by side.
 */
export function hasMixedCaseKeys(b: unknown): boolean {
  if (!isMap(b)) return false;
  if (!isLower(b)) return true;
  for (const [k, v] of Object.entries(b)) {
    if (k === 'icon' && isMap(v) && !isLower(v)) return true;
    if (k === 'actions' && Array.isArray(v) && (v as unknown[]).some((a) => isMap(a) && !isLower(a))) return true;
  }
  return false;
}

const mixedCaseReason = (index: number): string =>
  `Le bouton ${String(index + 1)} a des clés en majuscules dans config.yml (Slot, Icon, Actions, Type…) : mets-les en minuscules à la main avant de le modifier.`;

const NOT_A_LIST ='buttons n’est pas une liste dans config.yml : corrige le fichier avant d’ajouter ou de changer un bouton.';

function withButtons(menu: RawMap, buttons: readonly unknown[]): RawMap {
  return buttons.length === 0 ? without(menu, 'buttons') : { ...menu, buttons };
}

/**
 * New number of rows (or "auto" for a catalogue). A slot set in the old bottom row moves with it,
 * buttons included; a slot that lands on its new default is dropped, so the menu keeps its form.
 */
export function setRows(menu: RawMap, view: MenuView, rows: number | 'auto'): Edited {
  const key = view.key;
  if (rows === 'auto') {
    if (!isCatalogue(key)) return refuse('Le menu des préférences a une taille fixe, de 2 à 6 lignes.');
    const named = slotFields(key).filter((f) => hasOwn(menu, f) && menu[f] !== null);
    const buttons = rawButtons(menu);
    if (named.length > 0 || (buttons !== null && buttons.length > 0) || buttons === null) {
      return refuse('La taille auto suit le catalogue : remets les boutons fixes par défaut et retire les boutons ajoutés d’abord.');
    }
    return ok(without(menu, 'rows'));
  }
  if (!Number.isInteger(rows) || rows < MIN_ROWS || rows > MAX_ROWS) return refuse(`Nombre de lignes refusé : de ${String(MIN_ROWS)} à ${String(MAX_ROWS)}.`);
  const oldBottom = view.size - COLUMNS;
  const shift = rows * COLUMNS - view.size;
  const move = (v: unknown): unknown => (typeof v === 'number' && Number.isInteger(v) && v >= oldBottom && v < view.size ? v + shift : v);
  let out: RawMap = !isCatalogue(key) && rows === PREFERENCES_ROWS ? without(menu, 'rows') : { ...menu, rows };
  if (!view.auto) {
    for (const f of slotFields(key)) {
      if (!hasOwn(out, f)) continue;
      const moved = move(out[f]);
      out = moved === defaultOf(key, f, rows) ? without(out, f) : { ...out, [f]: moved };
    }
    const buttons = rawButtons(out);
    if (buttons !== null && buttons.length > 0) {
      for (const [i, b] of buttons.entries()) {
        if (!isMap(b) || !hasMixedCaseKeys(b)) continue;
        let slot: unknown;
        for (const k of Object.keys(b)) if (k.toLowerCase() === 'slot') slot = b[k];
        if (move(slot) !== slot) return refuse(mixedCaseReason(i));
      }
      out = { ...out, buttons: buttons.map((b) => (isMap(b) && !hasMixedCaseKeys(b) && hasOwn(b, 'slot') ? { ...b, slot: move(b['slot']) } : b)) };
    }
  }
  return ok(out);
}

/** A fixed button's slot; its default value drops the key. */
export function setSlot(menu: RawMap, view: MenuView, field: string, slot: number): Edited {
  if (!slotFields(view.key).includes(field)) return refuse(`Case inconnue : ${field}.`);
  if (view.auto) return refuse('Taille auto : les boutons fixes gardent leur place. Choisis un nombre de lignes pour les déplacer.');
  if (!Number.isInteger(slot)) return refuse('Numéro de case attendu : un nombre entier.');
  return ok(slot === defaultOf(view.key, field, view.rows) ? without(menu, field) : { ...menu, [field]: slot });
}

/** First slot no entry, fixed button or button claims; null when the chest is full. */
export function freeSlot(view: MenuView, prefer: number | null): number | null {
  const taken = new Set<number>();
  for (let i = 0; i < view.perPage; i++) taken.add(i);
  for (const p of view.placed) taken.add(p.slot);
  if (prefer !== null && prefer >= 0 && prefer < view.size && !taken.has(prefer)) return prefer;
  for (let s = view.size - 1; s >= 0; s--) if (!taken.has(s)) return s;
  return null;
}

/**
 * Adds a button. The first one is the menu's « Retour », in the last slot when it is free (Beltaria
 * rule); the next ones take the last free slot and close the menu until edited.
 */
export function addButton(menu: RawMap, view: MenuView): Edited {
  if (view.auto) return refuse('Un bouton ajouté demande une taille fixe : choisis un nombre de lignes d’abord.');
  const buttons = rawButtons(menu);
  if (buttons === null) return refuse(NOT_A_LIST);
  const needsBack = backCheck(view).tone !== 'ok' && !view.buttons.some(isBackButton) && view.key !== 'preferences';
  const slot = freeSlot(view, needsBack ? view.size - 1 : null);
  if (slot === null) return refuse('Plus aucune case libre dans ce menu : agrandis-le ou retire un bouton.');
  const button = needsBack && slot === view.size - 1
    ? { slot, icon: { material: 'ARROW', name: RETOUR_NAME }, actions: [{ type: 'player', command: 'menu' }] }
    : { slot, icon: { material: 'PAPER', name: '&fBouton' }, actions: [{ type: 'close' }] };
  return ok(withButtons(menu, [...buttons, button]));
}

function editButton(menu: RawMap, index: number, change: (b: RawMap) => RawMap | string): Edited {
  const buttons = rawButtons(menu);
  if (buttons === null) return refuse(NOT_A_LIST);
  const b = buttons[index];
  if (b === undefined) return refuse(`Bouton ${String(index + 1)} introuvable.`);
  if (!isMap(b)) return refuse(`Le bouton ${String(index + 1)} n’est pas un bloc dans config.yml : corrige le fichier.`);
  if (hasMixedCaseKeys(b)) return refuse(mixedCaseReason(index));
  const next = change(b);
  if (typeof next === 'string') return refuse(next);
  buttons[index] = next;
  return ok(withButtons(menu, buttons));
}

export function removeButton(menu: RawMap, index: number): Edited {
  const buttons = rawButtons(menu);
  if (buttons === null) return refuse(NOT_A_LIST);
  if (index < 0 || index >= buttons.length) return refuse(`Bouton ${String(index + 1)} introuvable.`);
  buttons.splice(index, 1);
  return ok(withButtons(menu, buttons));
}

export function setButtonSlot(menu: RawMap, index: number, slot: number): Edited {
  if (!Number.isInteger(slot)) return refuse('Numéro de case attendu : un nombre entier.');
  return editButton(menu, index, (b) => ({ ...b, slot }));
}

/** The button's `icon.name`; an empty name drops the key. */
export function setButtonName(menu: RawMap, index: number, name: string): Edited {
  return editButton(menu, index, (b) => {
    const icon = hasOwn(b, 'icon') ? b['icon'] : undefined;
    if (icon !== undefined && icon !== null && !isMap(icon)) return `L’icône du bouton ${String(index + 1)} n’est pas un bloc dans config.yml : corrige le fichier.`;
    const base: RawMap = isMap(icon) ? icon : { material: 'PAPER' };
    return { ...b, icon: name === '' ? without(base, 'name') : { ...base, name } };
  });
}

function editActions(menu: RawMap, index: number, change: (actions: unknown[]) => unknown[] | string): Edited {
  return editButton(menu, index, (b) => {
    const raw = hasOwn(b, 'actions') ? b['actions'] : undefined;
    if (raw !== undefined && raw !== null && !Array.isArray(raw)) return `Les actions du bouton ${String(index + 1)} ne sont pas une liste dans config.yml : corrige le fichier.`;
    const next = change(Array.isArray(raw) ? (raw as unknown[]).slice() : []);
    return typeof next === 'string' ? next : { ...b, actions: next };
  });
}

/** Adds a command typed by the player; empty until filled (the check says so). */
export function addAction(menu: RawMap, index: number): Edited {
  return editActions(menu, index, (actions) => [...actions, { type: 'player', command: '' }]);
}

export function setActionCommand(menu: RawMap, index: number, action: number, command: string): Edited {
  return editActions(menu, index, (actions) => {
    const a = actions[action];
    if (!isMap(a) || typeof a['type'] !== 'string' || !['player', 'console'].includes(a['type'].trim().toLowerCase())) {
      return `L’action ${String(action + 1)} du bouton ${String(index + 1)} n’est pas une commande.`;
    }
    actions[action] = { ...a, command };
    return actions;
  });
}

export function removeAction(menu: RawMap, index: number, action: number): Edited {
  return editActions(menu, index, (actions) => {
    if (action < 0 || action >= actions.length) return `Action ${String(action + 1)} introuvable.`;
    if (actions.length === 1) return 'Un bouton garde au moins une action : retire le bouton à la place.';
    actions.splice(action, 1);
    return actions;
  });
}
