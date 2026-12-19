// Decisions the icon screen shows, kept out of the UI so they can be tested on their own:
// plain-language reading of a builder note, per-icon warnings, retired ids, memory-file state,
// preview subjects, placeholder costs and the export file list. No wording that names a server command.
import { HEIGHTS, trimOf, type RgbaImage, type Trim } from './atlas';
import type { Assembly } from './assemble';
import { CHARS_FILE } from './chars';
import { GLYPHS, TEXTURE_FILE, type Glyph } from './glyph';
import { lastCellGap, levelPieceIssues, levelStyles, PIECES, type LastCellGap, type LevelPieceIssue } from './level-checks';
import { NAMETAG_PREFIX_MAX } from './placeholders';

/** Number with at most two decimals, French decimal comma, trailing zeros dropped. */
export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace('.', ',');
}

/** The builder note explained in plain French, or '' when there is nothing to add. */
export function friendlyNote(text: string): string {
  if (/image haute de/.test(text)) return "Hauteur refusée : 8, 16, 32 ou 64 px seulement (l'image est toujours affichée à la hauteur d'une lettre).";
  if (/entierement transparente/.test(text)) return 'Image entièrement transparente : rien à dessiner.';
  if (/cases ; 32 au plus/.test(text)) return "Trop large : 32 cases au plus (256 px d'interface), marges transparentes déjà retirées.";
  if (/identifiant invalide/.test(text)) return 'Identifiant refusé : minuscules, chiffres, « _ », « . », « - » seulement, et pas de préfixe raw_ (il se confondrait avec %beltariacontent_glyph_raw_…%). Modifiez-le ci-dessus.';
  if (/texture\.png attendue/.test(text)) return 'Dossier sans texture.png : BeltariaContent le saute.';
  if (/pas une image lisible|image illisible/.test(text)) return 'Image illisible par Java (PNG, JPEG, GIF ou BMP attendu).';
  if (/caractere impose/.test(text)) return 'Le caractère imposé dans pack.json chevauche une autre icône imposée, ou sort de U+F900–U+FDFF.';
  if (/pack\.json : glyphs\./.test(text) && /reserves|hexadecimaux|chaine|objet attendu/.test(text)) return "Réglage pack.json invalide : l'icône est laissée de côté plutôt que placée ailleurs.";
  if (/ne tient plus/.test(text)) return "Image élargie : elle ne tient plus dans ses anciens caractères et sera déplacée — tout préfixe qui cite l'ancien caractère est à refaire.";
  if (/hors de la zone des icones/.test(text)) return "Caractère retenu d'avant la 6.4.0 (zone d'usage privé) : déplacé dans U+F900–U+FDFF, le placeholder ne change pas.";
  if (/attribue, retenu/.test(text)) return 'Nouvelle icône : premiers caractères libres, retenus dans chars.json.';
  if (/plus de .* libres consecutifs/.test(text)) return 'Zone pleine : plus assez de caractères consécutifs libres.';
  if (/absent, reglage ignore/.test(text)) return "pack.json règle une icône dont le dossier n'existe pas.";
  return '';
}

/** A warning about one icon image; the screen words it. */
export type IconWarning =
  | { readonly code: 'level-piece'; readonly width: number; readonly height: number; readonly issue: LevelPieceIssue }
  | { readonly code: 'last-cell-gap'; readonly height: number; readonly gap: LastCellGap }
  | { readonly code: 'margins'; readonly left: number; readonly right: number };

/**
 * Warnings for an icon image, only when its height is accepted and it is not blank: a level piece is
 * checked for width, any other icon for a wide last cell; trimmed margins are always reported.
 */
export function iconWarnings(image: RgbaImage, isLevelPiece: boolean): { readonly trim: Trim | null; readonly warnings: readonly IconWarning[] } {
  const trim = trimOf(image);
  const warnings: IconWarning[] = [];
  if (trim && HEIGHTS.includes(image.height)) {
    if (isLevelPiece) {
      for (const issue of levelPieceIssues(trim.width, image.height)) {
        warnings.push({ code: 'level-piece', width: trim.width, height: image.height, issue });
      }
    } else {
      const gap = lastCellGap(trim.width, image.height);
      if (gap) warnings.push({ code: 'last-cell-gap', height: image.height, gap });
    }
    if (trim.marginLeft || trim.marginRight) warnings.push({ code: 'margins', left: trim.marginLeft, right: trim.marginRight });
  }
  return { trim, warnings };
}

/** Ids the new memory keeps for icons that are not in the pack any more (found again if their folder returns). */
export function retiredIds(result: Assembly): string[] {
  if (!result.allocation) return [];
  return [...result.allocation.remembered.keys()].filter((id) => !result.glyphs.has(id) && !result.images.has(id));
}

/** What happens to the memory file: refused, nothing to write, first build (none given), rewritten, or unchanged. */
export type CharsState = 'broken' | 'nothing' | 'first' | 'changed' | 'same';

export function charsState(result: Assembly): CharsState {
  if (result.charsBroken) return 'broken';
  if (result.charsOut === null) return 'nothing';
  if (!result.charsInput) return 'first';
  return result.charsChanged ? 'changed' : 'same';
}

/** What the preview can show: one placed icon, or one level style with its missing pieces. */
export type Subject =
  | { readonly kind: 'glyph'; readonly key: string; readonly id: string; readonly glyph: Glyph }
  | { readonly kind: 'level'; readonly key: string; readonly style: string; readonly missing: readonly string[] };

/** Placed icons in sorted order ("g:<id>"), then level styles found among `ids` ("l:<style>"). */
export function subjects(result: Assembly, ids: Iterable<string>): Subject[] {
  const list: Subject[] = [];
  for (const id of [...result.glyphs.keys()].sort()) {
    const g = result.glyphs.get(id);
    if (g) list.push({ kind: 'glyph', key: 'g:' + id, id, glyph: g });
  }
  for (const st of levelStyles(ids)) {
    const missing = PIECES.map((p) => st.style + '_' + p).filter((id) => !result.glyphs.has(id));
    list.push({ kind: 'level', key: 'l:' + st.style, style: st.style, missing });
  }
  return list;
}

/**
 * The subject to keep selected: the current one while it exists; else the first; but when there is
 * no icon subject at all, the first complete level style.
 */
export function selectSubject(list: readonly Subject[], current: string): string {
  if (list.some((s) => s.key === current)) return current;
  const firstLevel = list.find((s) => s.kind === 'level' && s.missing.length === 0);
  let selected = list[0]?.key ?? '';
  if (!list.some((s) => s.kind === 'glyph') && firstLevel) selected = firstLevel.key;
  return selected;
}

/** Characters each form of an icon costs once resolved, and what the team prefix costs. */
export interface GlyphCosts {
  /** Coloured form: 3 x cells. */
  readonly text: number;
  /** Raw form: 3 x cells - 2. */
  readonly raw: number;
  /** Raw form plus a colour code and a space, as a team prefix. */
  readonly tag: number;
  /** The tag fits the 1.8 team prefix limit. */
  readonly tagFits: boolean;
}

export function glyphCosts(g: Glyph): GlyphCosts {
  const tag = g.raw.length + 3;
  return { text: g.text.length, raw: g.raw.length, tag, tagFits: tag <= NAMETAG_PREFIX_MAX };
}

/** Badge cost for a level of `digits` digits: 3 per digit plus 6. */
export function levelCost(digits: number): number {
  return 3 * digits + 6;
}

/** Archive entries of the icon export, sorted: one texture per valid icon, then the memory file when asked and present. */
export function exportEntryNames(result: Assembly, iconIds: Iterable<string>, withChars: boolean): string[] {
  const ids = [...new Set(iconIds)].filter((id) => result.images.has(id)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const names = ids.map((id) => GLYPHS + '/' + id + '/' + TEXTURE_FILE);
  if (names.length > 0 && withChars && result.charsOut) names.push(GLYPHS + '/' + CHARS_FILE);
  return names;
}
