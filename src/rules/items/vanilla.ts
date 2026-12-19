// Flat items: the 1.8.9 client's vanilla placements (its models/item/*.json), picked by material.
import { jsonClone } from './common';
import { CONTEXTS, type Context, type Transform } from './constants';

export type VanillaKind = 'simple' | 'outil' | 'arc' | 'canne';

export interface VanillaPreset {
  readonly label: string;
  readonly display: Readonly<Partial<Record<Context, Transform>>>;
}

const FIRST_PERSON: Transform = { rotation: [0, -135, 25], translation: [0, 4, 2], scale: [1.7, 1.7, 1.7] };

export const VANILLA: Readonly<Record<VanillaKind, VanillaPreset>> = Object.freeze({
  simple: {
    label: 'item simple vanilla (apple.json)',
    display: { thirdperson: { rotation: [-90, 0, 0], translation: [0, 1, -3], scale: [0.55, 0.55, 0.55] }, firstperson: FIRST_PERSON },
  },
  outil: {
    label: 'outil / épée vanilla (diamond_sword.json)',
    display: { thirdperson: { rotation: [0, 90, -35], translation: [0, 1.25, -3.5], scale: [0.85, 0.85, 0.85] }, firstperson: FIRST_PERSON },
  },
  arc: {
    label: 'arc vanilla (bow.json)',
    display: { thirdperson: { rotation: [5, 80, -45], translation: [0.75, 0, 0.25], scale: [1, 1, 1] }, firstperson: FIRST_PERSON },
  },
  canne: {
    label: 'canne à pêche vanilla (fishing_rod.json)',
    display: {
      thirdperson: { rotation: [180, 90, -35], translation: [0, 0, -3.5], scale: [0.85, 0.85, 0.85] },
      firstperson: { rotation: [0, 45, 25], translation: [0, 4, 2], scale: [1.7, 1.7, 1.7] },
    },
  },
});

/** Which vanilla placement a material uses. */
export function vanillaKind(material: unknown): VanillaKind {
  // eslint-disable-next-line @typescript-eslint/no-base-to-string -- any value is stringified as in the legacy page
  const m = String(material || '');
  if (/^bow$/.test(m)) return 'arc';
  if (/^(fishing_rod|carrot_on_a_stick)$/.test(m)) return 'canne';
  if (/_(sword|axe|pickaxe|shovel|hoe)$|^(stick|bone|blaze_rod)$/.test(m)) return 'outil';
  return 'simple';
}

export function identityT(): Transform {
  return { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] };
}

export interface VanillaDisplay {
  readonly kind: VanillaKind;
  readonly label: string;
  /** Every context: the preset's transform, identity elsewhere. */
  readonly display: Readonly<Record<Context, Transform>>;
}

export function vanillaDisplay(material: unknown): VanillaDisplay {
  const kind = vanillaKind(material);
  const p = VANILLA[kind];
  const d = {} as Record<Context, Transform>;
  CONTEXTS.forEach((c) => {
    const t = p.display[c];
    d[c] = t ? jsonClone(t) : identityT();
  });
  return { kind, label: p.label, display: d };
}
