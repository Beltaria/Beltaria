// Rules of the cosmetics menus, on synthetic config.yml / lang.yml / items.yml texts made up here.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { EditError } from '../ores/edit';
import { load } from '../ores/yaml';
import { MAX_MENU_NODES, withinNodes } from './bounds';
import { atLine, yamlReason } from './reason';
import { addAction, addButton, removeAction, removeButton, setActionCommand, setButtonName, setButtonSlot, setRows, setSlot } from './edit';
import type { RawMap } from './edit';
import { catalogueDefault, MENUS, plainText, preferenceDefault } from './model';
import type { MenuKey } from './model';
import { backCheck, checks, entryCount, menuView, pagesCheck, pageText, titleCheck } from './view';
import type { MenuContext } from './view';
import { menuSnippet, titleSnippet, writeMenu, writeTitle } from './write';

const data = (text: string): Readonly<Record<string, unknown>> => {
  const l = load(text);
  if (l.kind !== 'ok') throw new Error(l.message);
  return l.data;
};
const ctx = (entries: number, extra: Partial<MenuContext> = {}): MenuContext => ({ entryCount: entries, items: null, lang: null, ...extra });
const view = (text: string, key: MenuKey, c: MenuContext = ctx(0)) => menuView(data(text), key, c);
const menuOf = (text: string, key: MenuKey): RawMap => {
  const m = data(text)['menus'];
  const v = (m as Record<string, unknown> | undefined)?.[key];
  return (v ?? {}) as RawMap;
};
const must = (e: ReturnType<typeof setRows>): RawMap => {
  if (!e.ok) throw new Error(e.reason);
  return e.menu;
};

describe('catalogue size', () => {
  it('auto when rows is absent: one entry row per 9 entries plus the bottom row, 45 per page', () => {
    for (const [n, size, pages] of [[0, 18, 1], [9, 18, 1], [10, 27, 1], [45, 54, 1], [46, 54, 2], [200, 54, 5]] as const) {
      const v = view('', 'wings', ctx(n));
      expect([v.auto, v.size, v.pages, v.perPage]).toEqual([true, size, pages, 45]);
      expect(v.slots).toEqual({ 'remove-slot': size - 5, 'options-slot': size - 3, 'previous-slot': size - 9, 'next-slot': size - 1 });
    }
  });

  it('"auto" in any case is the automatic size', () => {
    expect(view('menus:\n  aura:\n    rows: " AUTO "\n', 'aura').auto).toBe(true);
  });

  it('fixed rows: entries fill every row but the last, buttons default to the bottom row', () => {
    const v = view('menus:\n  aura:\n    rows: 4\n', 'aura', ctx(25));
    expect([v.size, v.perPage, v.pages, v.onPage]).toEqual([36, 27, 1, 25]);
    expect(v.slots).toEqual({ 'remove-slot': 31, 'options-slot': 33, 'previous-slot': 27, 'next-slot': 35 });
    expect(v.problems).toEqual([]);
    expect(v.cells.filter((c) => c.kind === 'entry')).toHaveLength(25);
    expect(v.cells[31]).toEqual({ slot: 31, kind: 'fixed', label: 'Retirer' });
  });

  it('refuses rows outside 2..6, decimals and words, naming the path', () => {
    expect(view('menus:\n  wings:\n    rows: 7\n', 'wings').problems[0]).toMatch(/^menus\.wings\.rows : 2 à 6 ou auto attendu .*reçu 7$/);
    expect(view('menus:\n  wings:\n    rows: 1\n', 'wings').problems[0]).toContain('reçu 1');
    expect(view('menus:\n  wings:\n    rows: 3.0\n', 'wings').problems[0]).toBe('menus.wings.rows : 2 à 6 ou auto attendu, reçu 3');
    expect(view('menus:\n  wings:\n    rows: grand\n', 'wings').problems[0]).toBe('menus.wings.rows : 2 à 6 ou auto attendu, reçu grand');
  });

  it('auto size refuses named slots and a non-empty buttons list', () => {
    const v = view('menus:\n  trail:\n    next-slot: 3\n    buttons:\n      - { slot: 1, icon: { material: ARROW }, actions: [{ type: close }] }\n', 'trail');
    expect(v.problems).toEqual([
      'menus.trail.next-slot : demande une taille fixe : choisis un nombre de lignes (2 à 6), la taille auto suit le catalogue',
      'menus.trail.buttons : demande une taille fixe : choisis un nombre de lignes (2 à 6), la taille auto suit le catalogue et déplacerait les boutons',
    ]);
    expect(view('menus:\n  trail:\n    buttons: []\n', 'trail').problems).toEqual([]);
  });
});

describe('slots', () => {
  it('remove and options take -1, the arrows do not', () => {
    const v = view('menus:\n  wings:\n    rows: 3\n    remove-slot: -1\n    options-slot: -1\n    previous-slot: -1\n', 'wings');
    expect(v.problems).toEqual(['menus.wings.previous-slot : case -1 hors du menu, qui va de 0 à 26 (cette flèche ne se retire pas)']);
    expect(v.cells.filter((c) => c.kind === 'fixed').map((c) => c.slot)).toEqual([26]);
  });

  it('a slot past the chest is refused with the range', () => {
    expect(view('menus:\n  wings:\n    rows: 2\n    remove-slot: 18\n', 'wings').problems).toEqual(['menus.wings.remove-slot : case 18 hors du menu, qui va de 0 à 17 (-1 retire ce bouton)']);
  });

  it('two on one slot are refused, naming both, in claim order', () => {
    const v = view('menus:\n  wings:\n    rows: 3\n    options-slot: 22\n    buttons:\n      - { slot: 4, icon: { material: ARROW }, actions: [{ type: close }] }\n', 'wings');
    expect(v.problems).toEqual([
      'menus.wings.options-slot : case 22 déjà prise par remove-slot',
      'menus.wings.buttons[0].slot : case 4 déjà prise par les entrées (cases 0 à 17, toutes les lignes sauf la dernière)',
    ]);
    expect(v.cells[22]?.kind).toBe('clash');
    expect(v.cells[4]?.kind).toBe('clash');
    expect(checks(v).some((c) => c.text === 'Conforme : aucune case prise deux fois.')).toBe(false);
  });

  it('a button outside the chest is refused like the mockup says', () => {
    const v = view('menus:\n  aura:\n    rows: 4\n    buttons:\n      - { slot: 40, icon: { material: ARROW }, actions: [{ type: close }] }\n', 'aura');
    expect(checks(v)[0]?.text).toBe('Refusé : menus.aura.buttons[0].slot : case 40 hors du menu, qui va de 0 à 35.');
  });
});

describe('preferences', () => {
  it('defaults: three columns of toggles on two rows, the back button in the middle of the bottom row', () => {
    const v = view('', 'preferences');
    expect(v.size).toBe(27);
    expect(v.slots).toEqual({ 'wings-self-slot': 2, 'wings-others-slot': 11, 'aura-self-slot': 4, 'aura-others-slot': 13, 'trail-self-slot': 6, 'trail-others-slot': 15, 'back-slot': 22 });
    expect(v.problems).toEqual([]);
  });

  it('two rows put the default back button on a toggle: refused', () => {
    expect(view('menus:\n  preferences:\n    rows: 2\n', 'preferences').problems).toEqual(['menus.preferences.back-slot : case 13 déjà prise par aura-others-slot']);
  });

  it('rows is an integer from 2 to 6', () => {
    expect(view('menus:\n  preferences:\n    rows: auto\n', 'preferences').problems).toEqual(['menus.preferences.rows : nombre entier attendu, reçu auto']);
    expect(view('menus:\n  preferences:\n    rows: 9\n', 'preferences').problems).toEqual(['menus.preferences.rows : 2 à 6 attendu, reçu 9']);
  });
});

describe('buttons', () => {
  const items = new Set(['ruby_like']);
  const lang = data('prefix: "x"\nmenu:\n  hello: "Salut"\n');
  const one = (body: string, c: MenuContext = ctx(0, { items, lang })) => view(`menus:\n  wings:\n    rows: 3\n    buttons:\n      - ${body}\n`, 'wings', c).problems;

  it('accepts a material or a content-id icon with commands, a message and close', () => {
    expect(one('{ slot: 25,icon: { material: ARROW, name: "&eRetour", lore: [a], glow: true }, actions: [{ type: player, command: "/menu" }, { type: Console, command: x }, { type: message, key: menu.hello }, { type: close }] }')).toEqual([]);
    expect(one('{ slot: 25,icon: { content-id: ruby_like }, actions: [{ type: close }] }')).toEqual([]);
  });

  it('refuses each broken field with its path', () => {
    expect(one('{ icon: { material: ARROW }, actions: [{ type: close }] }')).toEqual(['menus.wings.buttons[0].slot : case du bouton absente']);
    expect(one('{ slot: 25,actions: [{ type: close }] }')).toEqual(['menus.wings.buttons[0].icon : icône absente (material: … ou content-id: …)']);
    expect(one('{ slot: 25,icon: { material: ARROW, content-id: ruby_like }, actions: [{ type: close }] }')[0]).toContain('pas les deux');
    expect(one('{ slot: 25,icon: { content-id: nope }, actions: [{ type: close }] }')).toEqual(['menus.wings.buttons[0].icon.content-id : item inconnu de items.yml : nope']);
    expect(one('{ slot: 25,icon: { material: AIR }, actions: [{ type: close }] }')).toEqual(['menus.wings.buttons[0].icon.material : l’air n’a pas d’icône']);
    expect(one('{ slot: 25,icon: { material: ARROW, data: 40000 }, actions: [{ type: close }] }')[0]).toContain('entre 0 et 32767');
    expect(one('{ slot: 25,icon: { material: ARROW }, actions: [] }')[0]).toContain('au moins une action');
    expect(one('{ slot: 25,icon: { material: ARROW }, actions: [{ type: player, command: " / " }] }')).toEqual(['menus.wings.buttons[0].actions[0].command : commande absente']);
    expect(one('{ slot: 25,icon: { material: ARROW }, actions: [{ type: message, key: menu.nope }] }')).toEqual(['menus.wings.buttons[0].actions[0].key : clé menu.nope absente de lang.yml : ajoute-la']);
    expect(one('{ slot: 25,icon: { material: ARROW }, actions: [{ type: message, key: menu }] }')[0]).toContain('est une section de lang.yml');
    expect(one('{ slot: 25,icon: { material: ARROW }, actions: [{ type: jump }] }')).toEqual(['menus.wings.buttons[0].actions[0].type : player, console, message ou close attendu, reçu jump']);
  });

  it('reads the material as the server does: known names in any case, numeric ids; unknown names refused', () => {
    // Spaces become "_" before the lookup, edges included: " Arrow " is "_ARROW_", unknown.
    expect(one('{ slot: 25,icon: { material: " Arrow " }, actions: [{ type: close }] }')).toEqual(['menus.wings.buttons[0].icon.material : matière inconnue de la 1.8.8 :  Arrow ']);
    for (const m of ['arrow', 'Arrow', '262', 'stained glass pane', 'STAINED_GLASS_PANE']) {
      expect(one(`{ slot: 25,icon: { material: "${m}" }, actions: [{ type: close }] }`)).toEqual([]);
    }
    expect(one('{ slot: 25,icon: { material: 262 }, actions: [{ type: close }] }')).toEqual([]);
    expect(one('{ slot: 25,icon: { material: ARROWW }, actions: [{ type: close }] }')).toEqual(['menus.wings.buttons[0].icon.material : matière inconnue de la 1.8.8 : ARROWW']);
    expect(one('{ slot: 25,icon: { material: 99999 }, actions: [{ type: close }] }')).toEqual(['menus.wings.buttons[0].icon.material : matière inconnue de la 1.8.8 : 99999']);
    expect(one('{ slot: 25,icon: { material: "" }, actions: [{ type: close }] }')).toEqual(['menus.wings.buttons[0].icon.material : matière inconnue de la 1.8.8 : ']);
    // The server reads a list as its Java text "[ARROW]", whose letters still name the material.
    expect(one('{ slot: 25,icon: { material: [ARROW] }, actions: [{ type: close }] }')).toEqual([]);
    expect(one('{ slot: 25,icon: { material: { a: 1 } }, actions: [{ type: close }] }')).toEqual(['menus.wings.buttons[0].icon.material : nom de matière attendu, reçu {"a":1}']);
    expect(one('{ slot: 25,icon: { material: 0 }, actions: [{ type: close }] }')).toEqual(['menus.wings.buttons[0].icon.material : l’air n’a pas d’icône']);
  });

  it('reads a button, its icon and its actions in any key case, as the plugin does inside a list', () => {
    expect(one('{ Slot: 25, Icon: { Material: ARROW, Name: "&eRetour" }, Actions: [{ Type: player, Command: "/menu" }] }')).toEqual([]);
    const v = view('menus:\n  wings:\n    rows: 3\n    buttons:\n      - { Slot: 25, ICON: { Material: ARROW, Name: "&eRetour" }, Actions: [{ type: close }] }\n', 'wings');
    expect(v.buttons[0]?.slot).toBe(25);
    expect(v.buttons[0]?.name).toBe('&eRetour');
  });

  it('still matches the keys of filler, fixed icons, entries and sounds exactly', () => {
    const cat = (body: string) => view(`menus:\n  aura:\n    rows: 3\n${body}`, 'aura').problems;
    expect(cat('    filler: { Material: ARROW }\n')).toEqual(['menus.aura.filler.material : matière absente (material: ARROW), ou un item d’items.yml (content-id: <id>)']);
    expect(cat('    next-icon: { Material: ARROW }\n')).toEqual(['menus.aura.next-icon.material : matière absente (material: ARROW), ou un item d’items.yml (content-id: <id>)']);
  });

  it('says what it could not check when items.yml or lang.yml was not read', () => {
    const v = view('menus:\n  wings:\n    rows: 3\n    buttons:\n      - { slot: 25, icon: { content-id: x }, actions: [{ type: message, key: k }] }\n', 'wings');
    expect(v.problems).toEqual([]);
    expect(v.unchecked).toHaveLength(2);
  });
});

describe('filler, fixed icons, entries and sounds', () => {
  const items = new Set(['ruby_like']);
  const cat = (body: string, c: MenuContext = ctx(0, { items })) => view(`menus:\n  aura:\n    rows: 3\n${body}`, 'aura', c);
  const prefs = (body: string, c: MenuContext = ctx(0, { items })) => view(`menus:\n  preferences:\n${body}`, 'preferences', c);

  it('accepts well-formed blocks and leaves absent ones alone', () => {
    const v = cat('    filler: { material: STAINED_GLASS_PANE, data: 7, name: " " }\n    remove-icon: { material: BARRIER, glow: true }\n    remove-none-icon: { content-id: ruby_like }\n    options-icon: { material: REDSTONE_COMPARATOR, lore: [a] }\n    previous-icon: { material: ARROW }\n    next-icon: { material: arrow }\n    entries:\n      selected: { lore: ["&a{name}"], glow: true }\n      available: {}\n      locked: { glow: false }\n    sounds:\n      equip: { sound: CLICK, volume: 10, pitch: 2 }\n      page: { sound: CLICK, volume: 0.1, pitch: 0.5 }\n');
    expect(v.problems).toEqual([]);
    expect(cat('').problems).toEqual([]);
    expect(prefs('    back-icon: { material: ARROW }\n    toggle-on-icon: { material: INK_SACK, data: 10 }\n    toggle-off-icon: { content-id: ruby_like }\n').problems).toEqual([]);
  });

  it('refuses a broken filler or fixed icon, naming its path', () => {
    expect(cat('    filler: 5\n').problems).toEqual(['menus.aura.filler : bloc d’icône attendu, reçu 5']);
    expect(cat('    filler: { material: ARROWW }\n').problems).toEqual(['menus.aura.filler.material : matière inconnue de la 1.8.8 : ARROWW']);
    expect(cat('    filler: { name: x }\n').problems).toEqual(['menus.aura.filler.material : matière absente (material: ARROW), ou un item d’items.yml (content-id: <id>)']);
    for (const key of ['remove-icon', 'remove-none-icon', 'options-icon', 'previous-icon', 'next-icon']) {
      expect(cat(`    ${key}: { material: PAPER, glow: 2 }\n`).problems).toEqual([`menus.aura.${key}.glow : true ou false attendu, reçu 2`]);
      expect(cat(`    ${key}: { content-id: nope }\n`).problems).toEqual([`menus.aura.${key}.content-id : item inconnu de items.yml : nope`]);
    }
    for (const key of ['back-icon', 'toggle-on-icon', 'toggle-off-icon']) {
      expect(prefs(`    ${key}: { material: PAPER, lore: x }\n`).problems).toEqual([`menus.preferences.${key}.lore : liste de lignes attendue, reçu x`]);
    }
    expect(prefs('    filler: { material: AIR }\n').problems).toEqual(['menus.preferences.filler.material : l’air n’a pas d’icône']);
  });

  it('refuses broken entry states', () => {
    expect(cat('    entries: 3\n').problems).toEqual(['menus.aura.entries : bloc attendu (selected, available, locked), reçu 3']);
    expect(cat('    entries: [a]\n').problems).toEqual(['menus.aura.entries : bloc attendu (selected, available, locked), reçu ["a"]']);
    expect(cat('    entries: { locked: x }\n').problems).toEqual(['menus.aura.entries.locked : bloc attendu (lore, glow), reçu x']);
    expect(cat('    entries: { selected: { lore: a, glow: 2 } }\n').problems).toEqual([
      'menus.aura.entries.selected.lore : liste de lignes attendue, reçu a',
      'menus.aura.entries.selected.glow : true ou false attendu, reçu 2',
    ]);
  });

  it('refuses broken sounds: shape, volume in ]0, 10], pitch in [0.5, 2]', () => {
    expect(cat('    sounds: CLICK\n').problems).toEqual(['menus.aura.sounds : bloc attendu (equip, remove, denied, page, options, button), reçu CLICK']);
    expect(cat('    sounds: { equip: 5 }\n').problems).toEqual(['menus.aura.sounds.equip : nom de son (CLICK) ou bloc (sound, volume, pitch) attendu, reçu 5']);
    expect(cat('    sounds: { equip: { volume: 1 } }\n').problems).toEqual(['menus.aura.sounds.equip.sound : nom de son absent (sound: CLICK)']);
    expect(cat('    sounds: { equip: { sound: CLICK, volume: 0 } }\n').problems).toEqual(['menus.aura.sounds.equip.volume : volume entre 0 (exclu) et 10 attendu, reçu 0']);
    expect(cat('    sounds: { equip: { sound: CLICK, volume: 10.5 } }\n').problems).toEqual(['menus.aura.sounds.equip.volume : volume entre 0 (exclu) et 10 attendu, reçu 10.5']);
    expect(cat('    sounds: { equip: { sound: CLICK, volume: fort } }\n').problems).toEqual(['menus.aura.sounds.equip.volume : nombre attendu, reçu fort']);
    expect(cat('    sounds: { equip: { sound: CLICK, pitch: 0.4 } }\n').problems).toEqual(['menus.aura.sounds.equip.pitch : hauteur entre 0.5 et 2 attendue, reçu 0.4']);
    expect(cat('    sounds: { equip: { sound: CLICK, pitch: 2.01 } }\n').problems).toEqual(['menus.aura.sounds.equip.pitch : hauteur entre 0.5 et 2 attendue, reçu 2.01']);
    expect(cat('    sounds: { equip: "" }\n').problems).toEqual(['menus.aura.sounds.equip : son inconnu : rien d’écrit']);
    expect(cat('    sounds: { equip: { sound: "a b" } }\n').problems).toEqual(['menus.aura.sounds.equip.sound : son inconnu : a b']);
    expect(prefs('    sounds: { toggle: { sound: CLICK, pitch: 3 } }\n').problems).toEqual(['menus.preferences.sounds.toggle.pitch : hauteur entre 0.5 et 2 attendue, reçu 3']);
  });

  it('says that sound names are not checked, one line per sounds block', () => {
    const v = cat('    sounds:\n      equip: click\n      page: { sound: LEVEL_UP }\n');
    expect(v.problems).toEqual([]);
    expect(v.unchecked).toEqual(['menus.aura.sounds : noms de son CLICK, LEVEL_UP non vérifiés, le Studio n’a pas la liste des sons de la 1.8.8']);
    expect(cat('').unchecked).toEqual([]);
    expect(checks(v).some((c) => c.tone === 'warn' && c.text.startsWith('Non vérifié : menus.aura.sounds : noms de son'))).toBe(true);
  });

  it('meets the blocks in the server’s order: catalogue icons, entries and sounds before rows', () => {
    const v = view('menus:\n  aura:\n    rows: 9\n    sounds: { equip: 1 }\n    entries: 1\n    next-icon: 1\n    filler: 1\n', 'aura');
    expect(v.problems.map((p) => p.split(' : ')[0])).toEqual(['menus.aura.filler', 'menus.aura.next-icon', 'menus.aura.entries', 'menus.aura.sounds.equip', 'menus.aura.rows']);
    const auto = view('menus:\n  aura:\n    filler: 1\n', 'aura');
    expect(auto.problems).toEqual(['menus.aura.filler : bloc d’icône attendu, reçu 1']);
  });
});

describe('checks', () => {
  it('Retour: one button, in the last slot', () => {
    const at = (slot: number) => view(`menus:\n  aura:\n    rows: 4\n    next-slot: 34\n    buttons:\n      - { slot: ${String(slot)}, icon: { material: ARROW, name: "&eRetour" }, actions: [{ type: close }] }\n`, 'aura');
    expect(backCheck(at(35))).toEqual({ tone: 'ok', text: 'Règle Beltaria : le bouton Retour est en dernière case, la 35.' });
    expect(backCheck(at(30))).toEqual({ tone: 'warn', text: 'Règle Beltaria : le bouton Retour va en dernière case, la 35.' });
    expect(backCheck(view('', 'preferences')).tone).toBe('warn');
    expect(backCheck(view('menus:\n  preferences:\n    back-slot: 26\n', 'preferences')).tone).toBe('ok');
  });

  it('pages and the page text', () => {
    const v = view('menus:\n  wings:\n    rows: 2\n', 'wings', ctx(20));
    expect(pageText(v)).toBe('9 ailes sur 20 affichées, 9 par page, 3 pages');
    expect(pagesCheck(v).text).toBe('Conforme : 3 pages, les deux flèches sont là.');
    expect(pagesCheck(view('menus:\n  wings:\n    rows: 2\n    next-slot: 30\n', 'wings', ctx(20))).tone).toBe('warn');
    expect(pagesCheck(view('', 'trail', ctx(1))).text).toBe('Conforme : 1 traînée tient sur une page de 45.');
  });

  it('title: 32 characters at most, colour codes included', () => {
    expect(titleCheck('&8' + 'a'.repeat(30)).tone).toBe('ok');
    expect(titleCheck('&8' + 'a'.repeat(31)).tone).toBe('refused');
    expect(plainText('&8&lAu&Zras')).toBe('Au&Zras');
    expect(view('', 'aura', ctx(0, { lang: data('aura:\n  menu-title: "&5Mes auras"\n') })).title).toBe('&5Mes auras');
    expect(view('', 'preferences', ctx(0, { lang: {} })).title).toBe(MENUS[3]?.defaultTitle);
    // The plugin's default, ASCII apostrophe included (the 1.8 client shows it as typed).
    expect(MENUS[3]?.defaultTitle).toBe('&8Préférences d\'affichage');
  });

  it('counts entries from the catalogue map of config.yml', () => {
    expect(entryCount(data('wings:\n  a: {}\n  b: {}\nauras: {}\n'), 'wings')).toBe(2);
    expect(entryCount(data('trails: [x]\n'), 'trail')).toBe(0);
    expect(entryCount(null, 'preferences')).toBe(0);
  });
});

describe('edits', () => {
  it('moving to another size carries the bottom row along and drops values back on their default', () => {
    const text = 'menus:\n  aura:\n    rows: 4\n    remove-slot: 32\n    options-slot: 10\n    buttons:\n      - { slot: 35, icon: { material: ARROW }, actions: [{ type: close }] }\n';
    const m = must(setRows(menuOf(text, 'aura'), view(text, 'aura'), 5));
    expect(m).toEqual({ rows: 5, 'remove-slot': 41, 'options-slot': 10, buttons: [{ slot: 44, icon: { material: 'ARROW' }, actions: [{ type: 'close' }] }] });
    const back = must(setRows(menuOf(text, 'aura'), view(text, 'aura'), 4));
    expect(back['remove-slot']).toBe(32);
  });

  it('auto is refused while slots or buttons are set', () => {
    const text = 'menus:\n  aura:\n    rows: 4\n    remove-slot: 30\n';
    expect(setRows(menuOf(text, 'aura'), view(text, 'aura'), 'auto').ok).toBe(false);
    expect(must(setRows({ rows: 4 }, view('menus:\n  aura:\n    rows: 4\n', 'aura'), 'auto'))).toEqual({});
    expect(setRows({}, view('', 'preferences'), 'auto').ok).toBe(false);
    expect(must(setRows({ rows: 4 }, view('menus:\n  preferences:\n    rows: 4\n', 'preferences'), 3))).toEqual({});
  });

  it('a slot on its default drops the key; slots are refused in auto size', () => {
    const v = view('menus:\n  wings:\n    rows: 3\n', 'wings');
    expect(must(setSlot({ rows: 3 }, v, 'remove-slot', catalogueDefault('remove-slot', 3)))).toEqual({ rows: 3 });
    expect(must(setSlot({ rows: 3 }, v, 'remove-slot', -1))).toEqual({ rows: 3, 'remove-slot': -1 });
    expect(setSlot({}, view('', 'wings'), 'remove-slot', 3).ok).toBe(false);
    expect(setSlot({}, view('', 'preferences'), 'nope', 3).ok).toBe(false);
    expect(must(setSlot({}, view('', 'preferences'), 'back-slot', preferenceDefault('back-slot', 3)))).toEqual({});
  });

  it('the first added button is the Retour in the last slot; later ones take a free slot', () => {
    const t1 = 'menus:\n  aura:\n    rows: 4\n    next-slot: 34\n';
    const m1 = must(addButton(menuOf(t1, 'aura'), view(t1, 'aura')));
    expect(m1['buttons']).toEqual([{ slot: 35, icon: { material: 'ARROW', name: '&eRetour' }, actions: [{ type: 'player', command: 'menu' }] }]);
    const t2 = writeMenu(t1, 'aura', m1);
    const m2 = must(addButton(menuOf(t2, 'aura'), view(t2, 'aura')));
    expect((m2['buttons'] as RawMap[])[1]?.['slot']).toBe(32);
    expect(view(writeMenu(t2, 'aura', m2), 'aura').problems).toEqual([]);
    expect(addButton({}, view('', 'aura')).ok).toBe(false);
  });

  it('button fields and actions', () => {
    let m: RawMap = { rows: 3, buttons: [{ slot: 26, icon: { material: 'ARROW', name: 'a' }, actions: [{ type: 'close' }] }] };
    m = must(setButtonSlot(m, 0, 25));
    m = must(setButtonName(m, 0, ''));
    m = must(addAction(m, 0));
    m = must(setActionCommand(m, 0, 1, 'spawn'));
    expect(m['buttons']).toEqual([{ slot: 25, icon: { material: 'ARROW' }, actions: [{ type: 'close' }, { type: 'player', command: 'spawn' }] }]);
    expect(setActionCommand(m, 0, 0, 'x').ok).toBe(false);
    m = must(removeAction(m, 0, 0));
    expect(removeAction(m, 0, 0).ok).toBe(false);
    expect(must(removeButton(m, 0))).toEqual({ rows: 3 });
    expect(setButtonName({ buttons: 'x' }, 0, 'a').ok).toBe(false);
    expect(setButtonName({ buttons: [{ icon: 'x' }] }, 0, 'a').ok).toBe(false);
  });

  describe('a button with keys that are not lower-case is shown but never edited', () => {
    const upper = { Slot: 32, Icon: { Material: 'ARROW', Name: '&eRetour' }, Actions: [{ Type: 'player', Command: 'menu' }] };
    const text = 'menus:\n  aura:\n    rows: 4\n    buttons:\n      - { Slot: 32, Icon: { Material: ARROW, Name: "&eRetour" }, Actions: [{ Type: player, Command: menu }] }\n';
    const refused = (e: ReturnType<typeof setRows>): void => {
      expect(e.ok).toBe(false);
      if (!e.ok) expect(e.reason).toMatch(/minuscules à la main/);
    };

    it('is still read as valid', () => {
      expect(view(text, 'aura').problems).toEqual([]);
    });

    it('setRows refuses whole when the button would have to move', () => {
      refused(setRows(menuOf(text, 'aura'), view(text, 'aura'), 5));
    });

    it('setRows still resizes when the button stays where it is', () => {
      const t = text.replace('Slot: 32', 'Slot: 10');
      expect(must(setRows(menuOf(t, 'aura'), view(t, 'aura'), 5))['rows']).toBe(5);
    });

    it('setRows never rewrites the lower-case slot of a button that has mixed-case keys', () => {
      const t = 'menus:\n  aura:\n    rows: 6\n    buttons:\n      - { slot: 53, SLOT: 10, icon: { material: PAPER }, actions: [{ type: close }] }\n';
      const out = must(setRows(menuOf(t, 'aura'), view(t, 'aura'), 5));
      expect(out['rows']).toBe(5);
      expect(out['buttons']).toEqual([{ slot: 53, SLOT: 10, icon: { material: 'PAPER' }, actions: [{ type: 'close' }] }]);
    });

    it.each([
      ['setButtonSlot', (m: RawMap) => setButtonSlot(m, 0, 20)],
      ['setButtonName', (m: RawMap) => setButtonName(m, 0, 'x')],
      ['addAction', (m: RawMap) => addAction(m, 0)],
      ['removeAction', (m: RawMap) => removeAction(m, 0, 0)],
      ['setActionCommand', (m: RawMap) => setActionCommand(m, 0, 0, 'spawn')],
    ])('%s is refused and the menu is unchanged', (_name, edit) => {
      const m: RawMap = { rows: 4, buttons: [upper, { slot: 3, icon: { material: 'PAPER' }, actions: [{ type: 'close' }, { type: 'close' }] }] };
      const before = structuredClone(m);
      refused(edit(m));
      expect(m).toEqual(before);
    });

    it.each([
      ['icon keys only', { slot: 3, Icon: { material: 'ARROW' }, actions: [{ type: 'close' }, { type: 'close' }] }],
      ['nested icon keys only', { slot: 3, icon: { Material: 'ARROW' }, actions: [{ type: 'close' }, { type: 'close' }] }],
      ['action keys only', { slot: 3, icon: { material: 'ARROW' }, actions: [{ type: 'close' }, { Type: 'close' }] }],
    ])('refuses on %s', (_name, button) => {
      refused(setButtonName({ buttons: [button] }, 0, 'x'));
      refused(removeAction({ buttons: [button] }, 0, 0));
    });

    it('an all lower-case button is still edited, next to a refused one', () => {
      const m: RawMap = { rows: 4, buttons: [upper, { slot: 3, icon: { material: 'PAPER' }, actions: [{ type: 'close' }] }] };
      expect(must(setButtonName(m, 1, 'x'))['buttons']).toEqual([upper, { slot: 3, icon: { material: 'PAPER', name: 'x' }, actions: [{ type: 'close' }] }]);
      expect(must(setButtonSlot(m, 1, 4))['buttons']).toEqual([upper, { slot: 4, icon: { material: 'PAPER' }, actions: [{ type: 'close' }] }]);
      expect(must(removeButton(m, 0))['buttons']).toEqual([{ slot: 3, icon: { material: 'PAPER' }, actions: [{ type: 'close' }] }]);
    });
  });
});

describe('writing config.yml', () => {
  const FILE = '# en-tête gardé\nwings:\n  test_a: {}   # une aile\n\nmenus:\n  # commentaire du bloc\n  wings:\n    rows: 3\n    filler: { material: STAINED_GLASS_PANE, data: 7 }\n  preferences:\n    rows: 3\n';

  it('touches only the lines that change and keeps comments and unknown keys', () => {
    const out = writeMenu(FILE, 'wings', { ...menuOf(FILE, 'wings'), rows: 4, 'remove-slot': 30 });
    expect(out).toContain('# en-tête gardé');
    expect(out).toContain('test_a: {}   # une aile');
    expect(out).toContain('  # commentaire du bloc');
    expect(out).toContain('    filler: { material: STAINED_GLASS_PANE, data: 7 }');
    expect(menuOf(out, 'wings')).toEqual({ rows: 4, filler: { material: 'STAINED_GLASS_PANE', data: 7 }, 'remove-slot': 30 });
    expect(menuOf(out, 'preferences')).toEqual({ rows: 3 });
  });

  it('adds the menus block or a menu when absent, removes an empty menu, keeps CRLF', () => {
    expect(writeMenu('a: 1\n', 'aura', { rows: 4 })).toBe('a: 1\n\nmenus:\n  aura:\n    rows: 4\n');
    expect(menuOf(writeMenu(FILE, 'trail', { rows: 2 }), 'trail')).toEqual({ rows: 2 });
    expect(menuOf(writeMenu(FILE, 'wings', {}), 'wings')).toEqual({});
    expect(writeMenu('a: 1\n', 'aura', {})).toBe('a: 1\n');
    expect(writeMenu('menus: {}\r\n', 'aura', { rows: 5 })).toBe('menus:\r\n  aura:\r\n    rows: 5\r\n');
  });

  it('writes buttons as a block list, one button per line', () => {
    const buttons = [{ slot: 35, icon: { material: 'ARROW', name: '&eRetour' }, actions: [{ type: 'player', command: 'menu' }] }];
    const out = writeMenu(FILE, 'wings', { rows: 4, buttons });
    expect(out).toContain('    buttons:\n      - { slot: 35, icon: { material: ARROW, name: "&eRetour" }, actions: [{ type: player, command: menu }] }\n');
    expect(menuOf(out, 'wings')['buttons']).toEqual(buttons);
    expect(menuSnippet('aura', { rows: 4, buttons })).toBe('menus:\n  aura:\n    rows: 4\n    buttons:\n      - { slot: 35, icon: { material: ARROW, name: "&eRetour" }, actions: [{ type: player, command: menu }] }');
  });

  it('refuses unreadable files, a menus value that is not a block and aliases it cannot place', () => {
    expect(() => writeMenu('a: [\n', 'wings', { rows: 3 })).toThrow(/config\.yml illisible/);
    expect(() => writeMenu('menus: 3\n', 'wings', { rows: 3 })).toThrow(/menus n’est pas un bloc/);
    const aliased = 'base: &b { rows: 3 }\nmenus:\n  wings: *b\n';
    expect(() => writeMenu(aliased, 'wings', { rows: 4 })).not.toThrow();
    expect(menuOf(writeMenu(aliased, 'wings', { rows: 4 }), 'wings')).toEqual({ rows: 4 });
  });

  it('refuses a menus block of chained aliases instead of walking it', () => {
    let text = 'a0: &a0 [x, x, x, x, x, x, x, x, x, x]\n';
    for (let i = 1; i < 8; i++) {
      const prev = `*a${String(i - 1)}`;
      text += `a${String(i)}: &a${String(i)} [${Array.from({ length: 10 }, () => prev).join(', ')}]\n`;
    }
    const bomb = text + 'menus:\n  aura:\n    lore: *a7\n';
    expect(withinNodes(data(bomb)['a7'])).toBe(false);
    expect(view(bomb, 'aura').problems[0]).toContain('alias YAML en chaîne');
    expect(() => writeMenu(bomb, 'wings', { rows: 3 })).toThrow(/alias YAML en chaîne/);
  });

  it('quotes a chained-alias value without walking it, wherever the refusal stands', () => {
    // Depth 9 of fan-out 10: a billion values behind a few hundred bytes.
    let text = 'l0: &l0 [x, x, x, x, x, x, x, x, x, x]\n';
    for (let i = 1; i < 10; i++) {
      const prev = `*l${String(i - 1)}`;
      text += `l${String(i)}: &l${String(i)} [${Array.from({ length: 10 }, () => prev).join(', ')}]\n`;
    }
    const started = Date.now();
    expect(view(text + 'menus: *l9\n', 'wings').problems.join(' ')).toContain('valeur trop grande pour être citée');
    expect(view(text + 'menus:\n  wings: *l9\n', 'wings').problems.join(' ')).toContain('valeur trop grande pour être citée');
    const lang = data(text + 'wings:\n  menu-title: *l9\n');
    expect(view('menus: {}\n', 'wings', ctx(0, { lang })).problems.join(' ')).toContain('valeur trop grande pour être citée');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('a value the writer cannot give back as read is refused with a French EditError', () => {
    for (const odd of ['2020-01-01', '.nan', '1e400']) {
      const menu = menuOf(`menus:\n  wings:\n    rows: ${odd}\n`, 'wings');
      expect(() => menuSnippet('wings', menu)).toThrow(EditError);
      expect(() => menuSnippet('wings', menu)).toThrow(/ne se relit pas tel quel/);
    }
  });

  it('edits a file whose lists sit at their key’s indent, as well as indented ones', () => {
    const flat = '# listes au ras de la clé\nmenus:\n  wings:\n    rows: 3\n    buttons:\n    - slot: 20\n      icon:\n        material: ARROW\n        lore:\n        - "&7a"\n        - "&7b"\n    - slot: 21\n    next-slot: 8\n  aura:\n    rows: 2\nother:\n- x\n- y\n';
    const menu = menuOf(flat, 'wings');
    const buttons = [{ slot: 22, icon: { material: 'ARROW', lore: ['&7a', '&7b'] } }, { slot: 21 }];
    const out = writeMenu(flat, 'wings', { ...menu, rows: 4, buttons });
    expect(menuOf(out, 'wings')).toEqual({ rows: 4, buttons, 'next-slot': 8 });
    expect(menuOf(out, 'aura')).toEqual({ rows: 2 });
    expect(data(out)['other']).toEqual(['x', 'y']);
    expect(out.startsWith('# listes au ras de la clé\nmenus:\n  wings:\n    rows: 4\n')).toBe(true);
    expect(writeMenu(flat, 'wings', { ...menu, rows: 5 })).toBe(flat.replace('rows: 3', 'rows: 5'));
    expect(menuOf(writeMenu(flat, 'wings', { ...menu, buttons: [] }), 'wings')).toEqual({ rows: 3, 'next-slot': 8 });
    const indented = flat.replace(/\n(\s*)- /g, '\n$1  - ').replace('      icon:', '        icon:').replace('        material', '          material').replace('        lore:', '          lore:');
    expect(menuOf(indented, 'wings')).toEqual(menu);
    expect(menuOf(writeMenu(indented, 'wings', { ...menu, rows: 4, buttons }), 'wings')).toEqual({ rows: 4, buttons, 'next-slot': 8 });
  });

  it('a list style the line editor cannot place is refused as not reading back, not as an unreadable file', () => {
    const anchored = 'menus:\n  wings:\n    buttons: &b\n    - slot: 20\n';
    expect(menuOf(anchored, 'wings')).toEqual({ buttons: [{ slot: 20 }] });
    expect(() => writeMenu(anchored, 'wings', { buttons: [{ slot: 21 }] })).toThrow('config.yml : le réglage de menus.wings ne se relit pas tel quel (ancre, alias ou style YAML non pris en charge) ; le fichier n’est pas modifié.');
  });

  it('names what makes a file unreadable in French, with its line', () => {
    expect(() => writeMenu('a: [\n', 'wings', { rows: 3 })).toThrow('config.yml illisible (ligne 2) : un crochet [ ou une accolade { n’est pas refermé ; corrige-le avant de régler un menu.');
    expect(() => writeMenu('- a\n', 'wings', { rows: 3 })).toThrow('config.yml illisible (ligne 1) : le fichier n’est pas un bloc de lignes « clé: valeur » ; corrige-le avant de régler un menu.');
    expect(() => writeTitle('a:\n\tb: 1\n', 'wings', 'x')).toThrow(/^lang\.yml illisible \(ligne \d\) : une tabulation sert d’indentation \(seuls les espaces sont permis\) ; corrige-le/);
  });

  it('the snippet of an oversized menu is refused like the write', () => {
    const huge: RawMap = { rows: 3, lore: Array.from({ length: MAX_MENU_NODES + 1 }, () => 'x') };
    expect(() => menuSnippet('wings', huge)).toThrow(EditError);
    expect(() => menuSnippet('wings', huge)).toThrow(`config.yml : le bloc menus dépasse ${String(MAX_MENU_NODES)} valeurs (alias YAML en chaîne ?), écriture refusée.`);
  });

  it('round trip on a file whose lists sit at their key’s indent (property)', () => {
    const flat = 'menus:\n  wings:\n    rows: 3\n    buttons:\n    - slot: 20\n      icon:\n        lore:\n        - a\n    - slot: 21\n    next-slot: 8\n  aura:\n    buttons:\n    - slot: 1\nkeep:\n- 1\n';
    const buttonArb = fc.record({ slot: fc.integer({ min: 0, max: 53 }), icon: fc.record({ lore: fc.array(fc.string({ maxLength: 6 }), { maxLength: 3 }) }) });
    const menuArb = fc.record({ rows: fc.integer({ min: 2, max: 6 }), buttons: fc.array(buttonArb, { maxLength: 3 }) });
    return fc.assert(fc.property(fc.constantFrom<MenuKey>('wings', 'aura'), menuArb, (key, m) => {
      const out = writeMenu(flat, key, m);
      const want: RawMap = m.buttons.length ? m : { rows: m.rows };
      expect(menuOf(out, key)).toEqual(want);
      expect(data(out)['keep']).toEqual([1]);
      const other = key === 'wings' ? 'aura' : 'wings';
      expect(menuOf(out, other)).toEqual(menuOf(flat, other));
    }), { numRuns: 150 });
  });

  it('round trip: any edit reads back as asked and leaves the rest of the file alone (property)', () => {
    const slot = fc.integer({ min: -1, max: 53 });
    const menuArb = fc.record({
      rows: fc.option(fc.integer({ min: 2, max: 6 }), { nil: undefined }),
      'remove-slot': fc.option(slot, { nil: undefined }),
      'next-slot': fc.option(slot, { nil: undefined }),
      buttons: fc.option(fc.array(fc.record({ slot, icon: fc.record({ material: fc.constantFrom('ARROW', 'PAPER'), name: fc.string({ maxLength: 12 }) }), actions: fc.constant([{ type: 'close' }]) }), { maxLength: 3 }), { nil: undefined }),
    }, { requiredKeys: [] });
    const clean = (m: Record<string, unknown>): RawMap => Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined));
    return fc.assert(fc.property(fc.constantFrom<MenuKey>('wings', 'aura', 'trail', 'preferences'), menuArb, menuArb, (key, a, b) => {
      const first = writeMenu(FILE, key, clean(a));
      const second = writeMenu(first, key, clean(b));
      const want = clean(b);
      const got = menuOf(second, key);
      const wantNoEmpty = Array.isArray(want['buttons']) && (want['buttons'] as unknown[]).length === 0 ? Object.fromEntries(Object.entries(want).filter(([k]) => k !== 'buttons')) : want;
      expect(got).toEqual(wantNoEmpty);
      expect(second.startsWith('# en-tête gardé\nwings:\n  test_a: {}   # une aile\n')).toBe(true);
      for (const other of ['wings', 'preferences'] as const) if (other !== key) expect(menuOf(second, other)).toEqual(menuOf(FILE, other));
    }), { numRuns: 150 });
  });
});

describe('writing lang.yml', () => {
  it('sets, adds and removes the title, keeping the rest', () => {
    const lang = '# textes\nprefix: "&7"\naura:\n  equipped: "ok"   # gardé\n';
    const out = writeTitle(lang, 'aura', '&8Auras rares');
    expect(out).toBe('# textes\nprefix: "&7"\naura:\n  equipped: "ok"   # gardé\n  menu-title: "&8Auras rares"\n');
    expect(writeTitle(out, 'aura', null)).toBe(lang);
    expect(writeTitle(lang, 'preferences', 'Réglages')).toBe(lang + '\nmenu:\n  options-title: "Réglages"\n');
    expect(writeTitle(lang, 'aura', null)).toBe(lang);
    expect(() => writeTitle('aura: x\n', 'aura', 'a')).toThrow(/aura n’est pas un bloc/);
    expect(titleSnippet('wings', '&8Ailes')).toBe('wings:\n  menu-title: "&8Ailes"');
  });

  it('refuses an edit that would also change another block of the file (whole-document read-back)', () => {
    // The appended menus block reads back fine, but the blank line separating it joins the kept
    // text above (`|+`): `other` goes from "text\n" to "text\n\n". Only the whole document shows it.
    expect(() => writeMenu('other: |+\n  text\n', 'wings', { rows: 4 })).toThrow(/ne se relit pas tel quel/);
    expect(writeMenu('menus:\n  aura:\n    rows: 3\nother: |+\n  text\n', 'wings', { rows: 4 })).toContain('other: |+\n  text\n');
  });

  it('refuses an anchor reused elsewhere, which the edit would leave dangling', () => {
    const shared = 'menus:\n  wings: &w\n    rows: 3\nother: *w\n';
    expect(() => writeMenu(shared, 'wings', { rows: 4 })).toThrow(/ne se relit pas tel quel/);
    const lang = 'aura: &a\n  menu-title: "x"\nother: *a\n';
    expect(() => writeTitle(lang, 'aura', 'y')).toThrow(/ne se relit pas tel quel/);
    expect(() => writeTitle(lang, 'aura', null)).toThrow(/ne se relit pas tel quel/);
  });

  it('titles with quotes, colons and accents read back exactly (property)', () => {
    return fc.assert(fc.property(fc.string({ maxLength: 40 }), fc.constantFrom<MenuKey>('wings', 'preferences'), (title) => {
      const out = writeTitle('menu:\n  other: x\n', 'preferences', title);
      expect((data(out)['menu'] as RawMap)['options-title']).toBe(title);
      expect((data(out)['menu'] as RawMap)['other']).toBe('x');
    }));
  });
});

describe('reader errors in French', () => {
  const reasonOf = (text: string): { message: string; line: number | null } => {
    const l = load(text);
    if (l.kind === 'ok') throw new Error('expected a failure');
    return l;
  };

  it('maps each known failure to a French sentence without a final stop', () => {
    const cases: readonly (readonly [string, string])[] = [
      ['- a\n', 'le fichier n’est pas un bloc de lignes « clé: valeur »'],
      ['a:\n  b: 1\n c: 2\n', 'une clé est mal indentée'],
      ['a:\n\tb: 1\n', 'une tabulation sert d’indentation (seuls les espaces sont permis)'],
      ['a: [1, 2\n', 'un crochet [ ou une accolade { n’est pas refermé'],
      ['a: "x\n', 'un guillemet n’est pas refermé'],
      ['a: ["x" "y"]\n', 'une virgule manque entre deux éléments entre crochets ou accolades'],
      ['a: b\nc\n', 'une ligne n’est ni une clé « clé: valeur » ni un élément de liste'],
      ['a: 1\n- b\n', 'du texte suit la fin du bloc au mauvais endroit'],
      ['a: *nope\n', 'un alias YAML (*nom) renvoie à une ancre (&nom) absente'],
      ['a: !weird x\n', 'une étiquette YAML (!nom) est inconnue'],
    ];
    for (const [text, fr] of cases) expect(yamlReason(reasonOf(text).message), text).toBe(fr);
  });

  it('an unmapped reason gives a generic French sentence, never the English one', () => {
    expect(yamlReason('some reason the reader may add later')).toBe('la syntaxe YAML est incorrecte');
    return fc.assert(fc.property(fc.string({ maxLength: 60 }), (s) => {
      expect(yamlReason('zz' + s)).toBe('la syntaxe YAML est incorrecte');
      expect(yamlReason(s).endsWith('.')).toBe(false);
    }));
  });

  it('the line part is left out when the reader gives none', () => {
    expect(atLine(3)).toBe(' (ligne 3)');
    expect(atLine(null)).toBe('');
    expect(atLine(undefined)).toBe('');
  });
});
