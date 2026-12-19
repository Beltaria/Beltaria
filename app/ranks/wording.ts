// What the Grades tab says about a badge, in French, as plain data: each line is text parts, some shown
// as code (paths, placeholders). The screen renders them as text, never as markup. Same facts and order
// as the old page; no server command anywhere (the site never shows one).
import type { LevelFacts, LevelIssue, RankFacts, RankIssue } from '../../src/rules/ranks/facts';
import { CELL, HEIGHT } from '../../src/rules/ranks/geometry';

export type Part = string | { readonly code: string };
export type FactTone = 'error' | 'warn' | '';

export interface FactLine {
  readonly tone: FactTone;
  /** The issue code the line reports (tests and styling find it by this), or null for a summary line. */
  readonly issue: string | null;
  readonly parts: readonly Part[];
}

/** The line as one string (for tests and accessible names). */
export const lineText = (l: FactLine): string => l.parts.map((p) => (typeof p === 'string' ? p : p.code)).join('');

const n = (v: number): string => String(v);
const plural = (v: number, word: string): string => n(v) + ' ' + word + (v > 1 ? 's' : '');
const code = (c: string): Part => ({ code: c });
const NAMETAG_SEAM = 'Nametag : sur les clients PvP qui redessinent les nametags, un joint d’un pixel apparaît entre les ';

function rankIssue(i: RankIssue): FactLine {
  switch (i.code) {
    case 'no-text':
      return { tone: 'error', issue: i.code, parts: ['Aucun caractère dessinable dans ce texte.'] };
    case 'letters-too-tall':
      return { tone: 'error', issue: i.code, parts: [`Les lettres (${n(i.blockH)} lignes avec contour et ombre) ne tiennent pas dans les ${n(i.room)} lignes que la bordure laisse sur 16 : réduire la hauteur des lettres ou la bordure, retirer le liseré, le contour ou l’ombre.`] };
    case 'id-problem':
      return i.problem === 'invalid'
        ? { tone: 'error', issue: i.code, parts: ['Identifiant ', code(i.id), ' invalide : minuscules, chiffres, ', code('_ . -'), ' seulement (c’est un nom de dossier et la fin d’un placeholder). Le pack refuserait cette icône.'] }
        : { tone: 'error', issue: i.code, parts: ['Un identifiant ne commence pas par ', code('raw_'), ' : ', code('%beltariacontent_glyph_raw_<id>%'), ' est la forme brute d’une autre icône. Le pack refuserait cette icône.'] };
    case 'too-wide':
      return { tone: 'error', issue: i.code, parts: [`Trop large : ${n(i.maxCells)} cases au plus (${n(i.maxWidth)} px). Le pack laissera cette icône de côté.`] };
    case 'gap':
      return { tone: 'warn', issue: i.code, parts: [`Trou après le badge : la dernière case n’a que ${n(i.last)} px sur ${n(CELL)}. Plus large qu’une demi-case, le client l’avance d’une case entière et laisse ${n(i.gap)} px vides (${n(i.gap / 2)} px d’interface) avant le texte qui suit. Rogner à ${n(i.trimTo)} px au plus (marge, espacement, bordure) ou remplir la case jusqu’à ${n(i.fillTo)} px (marge).`] };
    case 'nametag-too-long':
      return { tone: 'warn', issue: i.code, parts: ['Plus de 16 caractères : trop long pour un préfixe de nametag 1.8 (TAB coupe).'] };
    case 'nametag-seams':
      return { tone: 'warn', issue: i.code, parts: [NAMETAG_SEAM + 'cases. Pour le nametag, préférer une icône d’une seule case (16 px de large au plus). Le tab, lui, recolle les cases sans joint.'] };
  }
}

/**
 * The rank's lines: problems, the three summary lines, then the warnings. `dotsProblem` is the screen
 * boundary's refusal of an id made only of dots (the rules accept it), shown after the rules' problems.
 */
export function rankLines(f: RankFacts, dotsProblem: string | null): FactLine[] {
  const before = f.before.map(rankIssue);
  if (dotsProblem !== null) before.push({ tone: 'error', issue: 'id-dots', parts: [dotsProblem] });
  return [
    ...before,
    { tone: '', issue: null, parts: [`${n(f.width)} × ${n(f.height)} px, ${plural(f.cells, 'case')} (${n(f.guiWidth)} px d’interface de large dans le texte, ${n(f.guiAdvance)} avec l’espace qui suit).`] },
    { tone: '', issue: null, parts: ['Fichier du pack : ', code(`glyphs/${f.id}/texture.png`), ' ; dans TAB : ', code(f.placeholder), '.'] },
    { tone: '', issue: null, parts: [`Coût dans un préfixe : ${n(f.prefixCost)} caractères (`, code(f.placeholder), `), ${n(f.rawCost)} en forme brute.`] },
    ...f.after.map(rankIssue),
  ];
}

function levelIssue(i: LevelIssue): FactLine {
  switch (i.code) {
    case 'digits-too-tall':
      return { tone: 'error', issue: i.code, parts: [`Les chiffres (${n(i.blockH)} lignes avec contour et ombre) ne tiennent pas dans les ${n(i.room)} lignes que la bordure laisse sur 16.`] };
    case 'style-reserved':
      return { tone: 'error', issue: i.code, parts: ['Un style ne commence pas par ', code('raw_'), ' : le pack refuse ces identifiants.'] };
    case 'pieces-too-wide': {
      const parts: Part[] = ['Trop large : '];
      i.pieces.forEach((p, k) => { parts.push(...(k > 0 ? [', '] : []), code(p.name), ` (${n(p.width)} px)`); });
      parts.push(`. Une pièce fait au plus ${n(i.max)} px, une demi-case : au-delà, le client l’avance d’une case entière et un trou la sépare de la suivante. Réduire l’espacement, la marge, la bordure, retirer le contour ou la largeur ×2.`);
      return { tone: 'error', issue: i.code, parts };
    }
    case 'nametag-too-long':
      return { tone: 'warn', issue: i.code, parts: ['Plus de 16 caractères : trop long pour un préfixe de nametag 1.8 (TAB coupe). Le tab, lui, n’a pas cette limite.'] };
    case 'horizontal-background':
      return { tone: 'warn', issue: i.code, parts: ['Dégradé horizontal ou diagonal : chaque pièce a le sien, le badge assemblé le répète par morceaux. Préférer uni, vertical, bombé ou reflet.'] };
    case 'nametag-seams':
      return { tone: 'warn', issue: i.code, parts: [NAMETAG_SEAM + 'pièces. Le tab les recolle sans joint.'] };
  }
}

export function levelLines(f: LevelFacts): FactLine[] {
  return [
    ...f.before.map(levelIssue),
    { tone: '', issue: null, parts: [`Pièces : bord gauche ${n(f.leftWidth)} px, chiffres ${n(f.digitMin)} à ${n(f.digitMax)} px, bord droit ${n(f.rightWidth)} px, sur ${n(HEIGHT)} de haut. Niveau ${f.sample} : ${n(f.sampleWidth)} × ${n(HEIGHT)} px (${n(f.sampleWidth / 2)} px d’interface).`] },
    { tone: '', issue: null, parts: ['Archive ', code(f.archive), ' à décompresser dans ', code('glyphs/'), ' : douze dossiers, ', code(`${f.style}_left`), ', ', code(`${f.style}_0`), ' à ', code(`${f.style}_9`), ', ', code(`${f.style}_right`), '.'] },
    { tone: '', issue: null, parts: ['Dans TAB : ', code(f.placeholderTemplate), ' (le niveau d’un autre placeholder, entre accolades) ou ', code(f.placeholderSample), '.'] },
    { tone: '', issue: null, parts: [`Coût : ${n(f.cost)} caractères pour ${plural(f.sample.length, 'chiffre')} (3 par chiffre, plus 6).`] },
    ...f.after.map(levelIssue),
  ];
}
