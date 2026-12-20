// What a cosmetics menu is in BeltariaContent: the four menus of the `menus:` block of config.yml,
// their sizes, their default slots and where their titles live in lang.yml. Pure data, no DOM.

/** Slots per chest row. */
export const COLUMNS = 9;
export const MIN_ROWS = 2;
export const MAX_ROWS = 6;
/** Rows of the preferences menu when `rows` is absent. */
export const PREFERENCES_ROWS = 3;
/** Entries per page of an automatic-size catalogue: five rows above the bottom row. */
export const AUTO_PER_PAGE = 45;
/** Longest window title the 1.8 client accepts, colour codes included; longer disconnects it. */
export const TITLE_MAX = 32;

export type CatalogueKey = 'wings' | 'aura' | 'trail';
export type MenuKey = CatalogueKey | 'preferences';

export interface MenuInfo {
  readonly key: MenuKey;
  /** Tab label. */
  readonly label: string;
  /** Top-level map of config.yml whose keys are the catalogue's entries; null for preferences. */
  readonly entries: string | null;
  /** Where the window title lives in lang.yml. */
  readonly titlePath: readonly [string, string];
  /** Title the plugin uses when lang.yml has none. */
  readonly defaultTitle: string;
  /** Entry noun, singular and plural (all feminine). */
  readonly noun: readonly [string, string];
}

export const MENUS: readonly MenuInfo[] = [
  { key: 'wings', label: 'Ailes', entries: 'wings', titlePath: ['wings', 'menu-title'], defaultTitle: '&8Ailes', noun: ['aile', 'ailes'] },
  { key: 'aura', label: 'Auras', entries: 'auras', titlePath: ['aura', 'menu-title'], defaultTitle: '&8Auras', noun: ['aura', 'auras'] },
  { key: 'trail', label: 'Traînées', entries: 'trails', titlePath: ['trail', 'menu-title'], defaultTitle: '&8Traînées', noun: ['traînée', 'traînées'] },
  { key: 'preferences', label: 'Préférences', entries: null, titlePath: ['menu', 'options-title'], defaultTitle: '&8Préférences d\'affichage', noun: ['', ''] },
];

export const menuInfo = (key: MenuKey): MenuInfo => {
  const m = MENUS.find((x) => x.key === key);
  if (!m) throw new Error(`unknown menu ${key}`);
  return m;
};

export const isCatalogue = (key: MenuKey): key is CatalogueKey => key !== 'preferences';

/** The fixed buttons of a catalogue, in the order the plugin claims their slots. */
export const CATALOGUE_SLOTS = [
  { field: 'remove-slot', label: 'Retirer le cosmétique', short: 'Retirer', removable: true },
  { field: 'options-slot', label: 'Préférences', short: 'Options', removable: true },
  { field: 'previous-slot', label: 'Page précédente', short: 'Préc.', removable: false },
  { field: 'next-slot', label: 'Page suivante', short: 'Suiv.', removable: false },
] as const;

export type CatalogueSlotField = (typeof CATALOGUE_SLOTS)[number]['field'];

/** The three cosmetic kinds the preferences menu toggles, one column each (2, 4, 6). */
export const PREFERENCE_KINDS = [
  { kind: 'wings', label: 'Ailes', column: 2 },
  { kind: 'aura', label: 'Aura', column: 4 },
  { kind: 'trail', label: 'Traînée', column: 6 },
] as const;

export interface PreferenceSlot {
  readonly field: string;
  readonly label: string;
  readonly short: string;
}

/** The slots of the preferences menu, in claim order: each kind's two toggles, then the back button. */
export const PREFERENCE_SLOTS: readonly PreferenceSlot[] = [
  ...PREFERENCE_KINDS.flatMap((k) => [
    { field: `${k.kind}-self-slot`, label: `${k.label} : les miennes`, short: `${k.label} moi` },
    { field: `${k.kind}-others-slot`, label: `${k.label} : les autres`, short: `${k.label} autres` },
  ]),
  { field: 'back-slot', label: 'Retour', short: 'Retour' },
];

/** Default slot of a preferences field for `rows` rows. */
export function preferenceDefault(field: string, rows: number): number {
  if (field === 'back-slot') return (rows - 1) * COLUMNS + 4;
  for (const k of PREFERENCE_KINDS) {
    if (field === `${k.kind}-self-slot`) return k.column;
    if (field === `${k.kind}-others-slot`) return COLUMNS + k.column;
  }
  throw new Error(`unknown preferences field ${field}`);
}

/** Default slot of a catalogue fixed button in a fixed-size menu of `rows` rows. */
export function catalogueDefault(field: CatalogueSlotField, rows: number): number {
  const bottom = (rows - 1) * COLUMNS;
  switch (field) {
    case 'remove-slot': return bottom + 4;
    case 'options-slot': return bottom + 6;
    case 'previous-slot': return bottom;
    case 'next-slot': return bottom + 8;
  }
}

const COLOUR_CODE = /&[0-9a-fk-or]/gi;

/** A title as the client shows it, colour codes removed. */
export const plainText = (s: string): string => s.replace(COLOUR_CODE, '');
