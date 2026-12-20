// Colour selection rules of the palette page. Selections are insertion-ordered sets of hex keys:
// their order is the tie-break of the L* sorts downstream, so every operation keeps the page's order
// (an added key goes last, a removed then re-added key moves last).
import { deltaE } from '../../core/colour';
import { familyGroups, type FamilyGroup, type Palette } from './extract';

export type Selection = ReadonlySet<string>;

export const EMPTY_SELECTION: Selection = new Set<string>();

/** Image 1 on load: every colour of the family with the most pixels (outlines excluded; first family wins a tie). */
export function autoSelectMainFamily(palette: Palette): Selection {
  const countsByFam = new Map<string, number>();
  for (const col of palette.values()) {
    if (col.family.id === 'dark_outline') continue;
    countsByFam.set(col.family.id, (countsByFam.get(col.family.id) ?? 0) + col.count);
  }
  let bestFam: string | null = null;
  let maxCount = -1;
  for (const [fid, cnt] of countsByFam) {
    if (cnt > maxCount) {
      maxCount = cnt;
      bestFam = fid;
    }
  }
  const out = new Set<string>();
  if (bestFam) for (const col of palette.values()) if (col.family.id === bestFam) out.add(col.hex);
  return out;
}

/**
 * Image 2 on load (and the "auto" button): the purple family if any, else the non-grey family with
 * the most colours (first wins a tie), else the biggest family; outlines are never picked.
 */
export function autoSelectMainRamp(palette: Palette): Selection {
  const hexesByFam = new Map<string, string[]>();
  for (const col of palette.values()) {
    if (col.family.id === 'dark_outline') continue;
    const list = hexesByFam.get(col.family.id);
    if (list) list.push(col.hex);
    else hexesByFam.set(col.family.id, [col.hex]);
  }
  let chosen = hexesByFam.get('purple_amethyst') ?? [];
  if (chosen.length === 0) {
    for (const [fid, list] of hexesByFam) if (fid !== 'neutral_grey' && list.length > chosen.length) chosen = list;
  }
  if (chosen.length === 0) {
    for (const list of hexesByFam.values()) if (list.length > chosen.length) chosen = list;
  }
  return new Set(chosen);
}

/** Adds the key if absent, removes it if present (swatch click, image 2 canvas click). */
export function toggle(sel: Selection, hex: string): Selection {
  const next = new Set(sel);
  if (next.has(hex)) next.delete(hex);
  else next.add(hex);
  return next;
}

/** Every colour of the palette, added after the keys already selected. */
export function selectAll(sel: Selection, palette: Palette): Selection {
  const next = new Set(sel);
  for (const hex of palette.keys()) next.add(hex);
  return next;
}

/** The palette colours not selected, in palette order (selected keys absent from the palette are dropped). */
export function invertSelection(sel: Selection, palette: Palette): Selection {
  const next = new Set<string>();
  for (const hex of palette.keys()) if (!sel.has(hex)) next.add(hex);
  return next;
}

/**
 * Image 1 pipette: the clicked colour and, when tolerance > 0, every palette colour within delta-E
 * (CIE76) <= tolerance of it, all selected if the clicked colour was not, all unselected otherwise.
 * A hex absent from the palette changes nothing (null: the page does not even refresh).
 */
export function pickWithTolerance(sel: Selection, palette: Palette, hex: string, tolerance: number): Selection | null {
  const clicked = palette.get(hex);
  if (!clicked) return null;
  const willSelect = !sel.has(hex);
  const next = new Set(sel);
  for (const col of palette.values()) {
    if (col.hex === hex || (tolerance > 0 && deltaE(clicked.lab, col.lab) <= tolerance)) {
      if (willSelect) next.add(col.hex);
      else next.delete(col.hex);
    }
  }
  return next;
}

export interface FamilyChip extends FamilyGroup {
  /** Image 1: every member selected. Image 2: the selection is a non-empty subset of the family. */
  readonly active: boolean;
}

/** Image 1 chips: every family, active when all its colours are selected. */
export function familyChips1(palette: Palette, sel: Selection): FamilyChip[] {
  return familyGroups(palette).map((g) => ({ ...g, active: g.hexes.every((h) => sel.has(h)) }));
}

/** Image 2 chips: the outline family is hidden as soon as another family exists. */
export function familyChips2(palette: Palette, sel: Selection): FamilyChip[] {
  const groups = familyGroups(palette);
  return groups
    .filter((g) => !(g.family.id === 'dark_outline' && groups.length > 1))
    .map((g) => ({ ...g, active: g.hexes.some((h) => sel.has(h)) && [...sel].every((h) => g.hexes.includes(h)) }));
}

/** Image 1 chip click: unselects the family when it was all selected, selects all of it otherwise. */
export function toggleFamily(sel: Selection, palette: Palette, familyId: string): Selection {
  const group = familyGroups(palette).find((g) => g.family.id === familyId);
  if (!group) return sel;
  const allSelected = group.hexes.every((h) => sel.has(h));
  const next = new Set(sel);
  for (const h of group.hexes) {
    if (allSelected) next.delete(h);
    else next.add(h);
  }
  return next;
}

/** Image 2 chip click: the selection becomes that family. */
export function chooseFamily(palette: Palette, familyId: string): Selection {
  const group = familyGroups(palette).find((g) => g.family.id === familyId);
  return new Set(group?.hexes ?? []);
}
