// What the icon screen says, as pure functions of the assembly: card details, warnings, the texts each
// preview draws, the rows of "Texte à écrire", the file list and the report. French, plain data, no
// server command anywhere (the site never shows one).
import type { Assembly, NoteLevel } from '../../src/rules/glyphs/assemble';
import type { Trim } from '../../src/rules/glyphs/atlas';
import { codePoint, hex, type Glyph } from '../../src/rules/glyphs/glyph';
import { drawnAdvance, stringWidth } from '../../src/rules/glyphs/font-metrics';
import { PIECES } from '../../src/rules/glyphs/level-checks';
import {
  escapedHex,
  iconListChat,
  javaTrim,
  LEVEL_PREFIX,
  levelDigits,
  levelRender,
  NAMETAG_PREFIX_MAX,
  placeholder,
  resolve,
} from '../../src/rules/glyphs/placeholders';
import { charsState, fmt, friendlyNote, glyphCosts, retiredIds, type IconWarning, type Subject } from '../../src/rules/glyphs/report';
import type { Workspace } from './workspace';

export type Tone = 'ok' | 'warn' | 'error' | '';

export interface Line {
  readonly tone: Tone;
  readonly text: string;
  /** The pack builder's own words, shown small under the plain reading. */
  readonly raw?: string;
}

const SECTION = '\u00a7';

/** The character chip of a card: first code point, en dash, last one. */
export function charLabel(g: Glyph): string {
  return codePoint(g.first) + (g.cells > 1 ? '\u2013' + codePoint(g.first + g.cells - 1) : '');
}

export const cellsLabel = (n: number): string => String(n) + ' case' + (n > 1 ? 's' : '');

/** One per-icon warning in plain French. */
export function warningLine(w: IconWarning): Line {
  switch (w.code) {
    case 'level-piece': {
      const is = w.issue;
      if (is.code === 'wide') {
        return { tone: 'warn', text: "Pièce de badge plus large qu'une demi-case (" + String(w.width) + ' px pour ' + String(w.height) + ' de haut, ' + String(is.half) + ' au plus) : le client la compte pleine et un trou la sépare de la suivante.' };
      }
      return { tone: 'warn', text: 'Pièce de badge de largeur ' + (w.height === 16 ? 'impaire' : 'non multiple de ' + String(is.multiple)) + ' (' + String(w.width) + " px) : dessinée sur " + fmt(is.drawn) + " px d'interface, la suivante commence à " + String(is.next) + ' et recouvre sa dernière colonne.' };
    }
    case 'last-cell-gap':
      return { tone: '', text: 'Dernière case large de ' + String(w.gap.last) + ' px sur ' + String(w.height) + " (plus d'une demi-case) : déclarée pleine, le client avance de 8 px d'interface \u2014 " + fmt(w.gap.gap) + " px de vide après l'icône, avant l'espacement habituel." };
    case 'margins':
      return { tone: '', text: 'Marges transparentes retirées par BeltariaContent : ' + String(w.left) + ' px à gauche, ' + String(w.right) + ' px à droite.' };
  }
}

const toneOf = (level: NoteLevel): Tone => level;

/** The builder's notes about one id, each read in plain French when a reading exists. */
export function notesFor(result: Assembly, id: string): Line[] {
  return result.notes.filter((n) => n.id === id).map((n) => {
    const friendly = friendlyNote(n.text);
    return friendly ? { tone: toneOf(n.level), text: friendly, raw: n.text } : { tone: toneOf(n.level), text: n.text };
  });
}

export interface Detail {
  readonly label: string;
  readonly value: string;
}

/** The width details of a placed icon (its width-table bytes and advances). */
export function iconDetails(g: Glyph, trim: Trim, sizes: Uint8Array): { readonly summary: string; readonly rows: readonly Detail[] } {
  const bytes: string[] = [];
  for (let i = 0; i < g.cells; i++) bytes.push(hex(sizes[g.first + i] ?? 0).slice(2));
  const sizeOf = (c: number) => sizes[c] ?? 0;
  const drawn = String(drawnAdvance(g.raw, sizeOf, () => 0)) + ' px GUI';
  return {
    summary: 'Largeurs : ' + bytes.join(' ') + ' · ' + drawn,
    rows: [
      { label: 'Largeur utile', value: String(trim.width) + ' px (marges ' + String(trim.marginLeft) + ' | ' + String(trim.marginRight) + ')' },
      { label: 'glyph_sizes', value: bytes.join(' ') + ' (+ U+FAFF = 50)' },
      { label: 'Avance dessinée', value: drawn },
      { label: 'getStringWidth', value: String(stringWidth(g.raw, sizeOf, () => 0)) + ' px GUI' },
    ],
  };
}

export function subjectLabel(s: Subject): string {
  if (s.kind === 'glyph') return s.id + ' (' + s.glyph.label.replace(/^\S+ /, '') + ')';
  return 'badge ' + s.style + (s.missing.length ? ' (incomplet : ' + String(s.missing.length) + ' pièce(s))' : '');
}

/** The strings each in-game place shows for the chosen subject, as the placeholders resolve them. */
export interface SubjectTexts {
  readonly kind: 'glyph' | 'level';
  /** What "Rendu seul" draws: the raw icon, or the badge. */
  readonly alone: string;
  readonly chat: readonly string[];
  readonly tab: string;
  readonly tagPrefix: string;
  readonly tagName: string;
  readonly board: readonly (readonly [string, string])[];
  readonly lore: readonly string[];
  /** For a level: whether the placeholder resolves. */
  readonly resolved: boolean;
  readonly level: string;
  readonly id: string;
}

export function subjectTexts(result: Assembly, subject: Subject | undefined, level: string): SubjectTexts | null {
  if (!subject) return null;
  if (subject.kind === 'glyph') {
    const g = subject.glyph;
    return {
      kind: 'glyph', id: g.id, level, resolved: true, alone: g.raw,
      // The second line is the icon's line of the in-game icon list.
      chat: [g.text + ' ' + SECTION + '7Steve' + SECTION + 'f: Salut tout le monde !', iconListChat(new Map([[g.id, g]]))?.[1] ?? g.text],
      tab: g.text + ' ' + SECTION + 'cSteve',
      tagPrefix: g.raw + ' ' + SECTION + 'c', tagName: 'Steve',
      board: [[g.text + ' ' + SECTION + 'fGrade', '3'], [SECTION + 'fPièces', '1250'], [SECTION + 'fEn ligne', '37']],
      lore: [SECTION + 'bÉpée de Beltaria', SECTION + '5' + SECTION + 'o' + g.raw + ' brut : teinté, penché', SECTION + '5' + SECTION + 'o' + SECTION + 'f' + g.raw + SECTION + '7 précédé de &f'],
    };
  }
  const params = LEVEL_PREFIX + subject.style + '_' + level;
  const badge = placeholder(result.glyphs, params);
  return {
    kind: 'level', id: subject.style, level, resolved: resolve(result.glyphs, params) !== null, alone: badge,
    chat: [badge + ' ' + SECTION + '7Steve' + SECTION + 'f: Salut tout le monde !', SECTION + '7Steve passe au niveau ' + badge],
    tab: badge + ' ' + SECTION + 'fSteve',
    tagPrefix: badge, tagName: SECTION + 'fSteve',
    board: [[badge + ' ' + SECTION + 'fNiveau', '3'], [SECTION + 'fPièces', '1250'], [SECTION + 'fEn ligne', '37']],
    lore: [SECTION + 'bÉpée de Beltaria', SECTION + '5' + SECTION + 'oNiveau requis : ' + badge],
  };
}

/** The nametag line under the preview, and whether the prefix is over the 1.8 limit. */
export function tagInfo(t: SubjectTexts): { readonly text: string; readonly length: number; readonly over: boolean } {
  const length = t.tagPrefix.length;
  const over = length > NAMETAG_PREFIX_MAX;
  return {
    length, over,
    text: "Préfixe d'équipe : " + String(length) + '/' + String(NAMETAG_PREFIX_MAX) + ' caractères' +
      (over ? " \u2014 trop long, le 1.8 n'en garde que " + String(NAMETAG_PREFIX_MAX) + ' (aperçu tronqué)' : '') +
      (t.kind === 'glyph' ? ' (tagprefix « %beltariacontent_glyph_raw_' + t.id + '% &c »)' : ''),
  };
}

export function previewNotes(t: SubjectTexts | null, exactLatin: boolean): string[] {
  if (!t) return ["Ajoutez une icône valide (ou les pièces d'un badge de niveau) pour la voir en jeu."];
  const notes: string[] = [];
  if (t.kind === 'level' && !t.resolved) {
    notes.push('Ce niveau ne se résout pas (' + (levelDigits(javaTrim(t.level)) === null ? 'pas un nombre de 1 à 9 chiffres' : 'pièce manquante') + ') : PlaceholderAPI laisse le placeholder tel quel, comme ci-dessus.');
  }
  notes.push(exactLatin
    ? 'Texte latin rendu avec ascii.png (exact).'
    : "Texte latin approché (police de remplacement) : chargez le .jar 1.8.9 ou ascii.png pour l'exact. Les icônes sont rendues comme en jeu : pages et largeurs prévues, recul d'un pixel entre les cases.");
  notes.push("Canevas en pixels réels, à l'échelle GUI choisie.");
  return notes;
}

export interface UseRow {
  readonly form: string;
  readonly description: string;
  readonly cost: string;
  readonly formula: string;
}

export interface UseBlock {
  readonly rows: readonly UseRow[];
  readonly snippets: readonly string[];
  readonly notes: readonly Line[];
}

export const ITEMS_NOTE = 'items.yml ne lit pas les placeholders : utilisez la séquence \\u… entre guillemets doubles (précédée de &f pour garder les couleurs).';
export const INPUT_NOTE = "Les joueurs ne peuvent pas taper ces caractères : U+E000–U+FDFF est retiré du chat, des commandes, panneaux, livres et noms d'enclume, sauf avec beltaria.content.glyphs.bypass.";

/** "Texte à écrire" for the chosen subject: the forms with their cost, YAML snippets and notes. */
export function useBlock(result: Assembly, subject: Subject | undefined, level: string): UseBlock | null {
  if (!subject) return null;
  const rows: UseRow[] = [];
  const snippets: string[] = [];
  const notes: Line[] = [];
  if (subject.kind === 'glyph') {
    const g = subject.glyph;
    const id = g.id;
    const cost = glyphCosts(g);
    rows.push({ form: '%beltariacontent_glyph_' + id + '%', description: '§f + icône : garde ses couleurs', cost: String(cost.text), formula: '3 × ' + String(g.cells) + ' cases' });
    rows.push({ form: '%beltariacontent_glyph_raw_' + id + '%', description: 'icône seule : prend la couleur qui précède', cost: String(cost.raw), formula: '3 × ' + String(g.cells) + ' − 2' });
    rows.push({ form: escapedHex(g.raw), description: 'séquence YAML, sans PlaceholderAPI (entre guillemets doubles)', cost: String(cost.raw), formula: '' });
    const group = id.charAt(0).toUpperCase() + id.slice(1);
    snippets.push('# TAB, groups.yml (avec PlaceholderAPI)\n' + group + ':\n  tabprefix: "%beltariacontent_glyph_' + id + '% &c"\n  tagprefix: "%beltariacontent_glyph_raw_' + id + '% &c"');
    snippets.push('# YAML sans PlaceholderAPI (items.yml, autres plugins) : guillemets DOUBLES\nprefix: "&f' + escapedHex(g.raw) + ' &c"\nlore:\n  - "&f' + escapedHex(g.raw) + ' &7Réservé au grade ' + group + '"');
    notes.push({
      tone: cost.tagFits ? 'ok' : 'error',
      text: 'Nametag : le tagprefix ci-dessus fait ' + String(cost.tag) + ' caractères une fois résolu (' + String(NAMETAG_PREFIX_MAX) + ' au plus en 1.8).' + (cost.tagFits ? '' : " Raccourcissez l'image ou retirez « &c »."),
    });
  } else {
    const style = subject.style;
    const badge = levelRender(result.glyphs, style, level);
    const digits = levelDigits(javaTrim(level));
    rows.push({ form: '%beltariacontent_level_' + style + '_' + level + '%', description: badge ? 'badge, précédé de §f' : 'ne se résout pas : reste tel quel en jeu', cost: badge ? String(badge.length) : '—', formula: digits ? '3 × ' + String(digits.length) + ' chiffres + 6' : '' });
    rows.push({ form: '%beltariacontent_level_' + style + '_{player_level}%', description: 'le niveau pris à un autre placeholder', cost: '', formula: '3 × chiffres + 6' });
    if (badge) rows.push({ form: '&f' + escapedHex(badge.slice(2)), description: 'ce niveau en séquence YAML, sans PlaceholderAPI', cost: String(badge.length), formula: '' });
    snippets.push('# TAB, groups.yml (avec PlaceholderAPI)\nJoueur:\n  tabprefix: "%beltariacontent_level_' + style + '_{player_level}% &f"');
    const missing = PIECES.map((p) => style + '_' + p).filter((id) => !result.glyphs.has(id));
    notes.push(missing.length
      ? { tone: 'error', text: 'Pièces manquantes ou laissées de côté : ' + missing.join(', ') + '. Un niveau qui en a besoin laisse le placeholder tel quel.' }
      : { tone: 'ok', text: 'Style complet : les 12 pièces sont placées.' });
    notes.push({ tone: '', text: "Coût : 3 caractères par chiffre, plus 6 — 15 pour trois chiffres, ça tient dans un préfixe de nametag ; quatre chiffres n'y tiennent plus (le tab n'a pas cette limite)." });
  }
  notes.push({ tone: 'warn', text: ITEMS_NOTE });
  notes.push({ tone: '', text: INPUT_NOTE });
  return { rows, snippets, notes };
}

/** "Fichiers lus": what the prediction rests on. */
export function filesLines(ws: Workspace): Line[] {
  const orphans = [...ws.folders.keys()].filter((id) => !ws.icons.some((e) => e.id === id)).length;
  return [
    { tone: '', text: 'Icônes : ' + (ws.icons.length ? String(ws.icons.length) : 'aucune') + (orphans ? ' (+ ' + String(orphans) + ' dossier(s) sans texture.png)' : '') },
    ws.charsJson
      ? { tone: 'ok', text: 'chars.json : ' + ws.charsJson.origin }
      : { tone: 'warn', text: "chars.json : absent — prédiction d'un premier assemblage, les caractères réels peuvent différer" },
    ...(ws.charsRefusal ? [{ tone: 'error' as const, text: ws.charsRefusal }] : []),
    ws.packJson ? { tone: 'ok', text: 'pack.json : ' + ws.packJson.origin } : { tone: '', text: 'pack.json : absent (aucun caractère imposé)' },
    ws.ascii ? { tone: 'ok', text: 'Texte latin : exact (' + ws.ascii.origin + ')' } : { tone: '', text: 'Texte latin : police de remplacement' },
    ...(ws.vanilla ? [{ tone: 'ok' as const, text: 'glyph_sizes.bin du client : ' + ws.vanilla.origin }] : []),
    ...(ws.assetPaths.size ? [{ tone: '' as const, text: 'pack-src/assets : ' + String(ws.assetPaths.size) + ' fichier(s) vérifiés contre la police générée' }] : []),
    ...(ws.ignored ? [{ tone: '' as const, text: String(ws.ignored) + ' fichier(s) ignoré(s)' }] : []),
  ];
}

/** "Rapport": fatal errors, every builder note, the ids kept in memory without a folder. */
export function reportLines(result: Assembly, hasIcons: boolean): Line[] {
  const lines: Line[] = [];
  for (const f of result.fatal) {
    lines.push(/deja present dans le pack/.test(f)
      ? { tone: 'error', text: "Collision : ce fichier existe déjà sous pack-src/assets/. BeltariaContent refuse alors tout l'assemblage — supprimez-le, la police est générée.", raw: f }
      : { tone: 'error', text: f });
  }
  for (const n of result.notes) lines.push({ tone: toneOf(n.level), text: n.text });
  const retired = retiredIds(result);
  if (retired.length) lines.push({ tone: '', text: 'Caractères retenus pour des icônes absentes (retrouvés si leur dossier revient) : ' + retired.join(', ') + '.' });
  if (!lines.length) lines.push(hasIcons ? { tone: 'ok', text: 'Rien à signaler.' } : { tone: '', text: "Aucune icône : BeltariaContent n'écrirait aucun fichier de police." });
  return lines;
}

export function charsStateLine(result: Assembly): Line {
  switch (charsState(result)) {
    case 'broken':
      return { tone: 'error', text: "chars.json illisible : BeltariaContent ne le réécrit pas et ne sert aucune icône tant qu'il n'est pas réparé." };
    case 'nothing':
      return { tone: '', text: 'Rien à écrire (aucune icône, aucune mémoire).' };
    case 'first':
      return { tone: 'warn', text: "Sans chars.json chargé : voici le fichier d'un premier assemblage. Chargez pack-src/glyphs/chars.json pour une prédiction fidèle." };
    case 'changed':
      return { tone: 'warn', text: 'Modifié par rapport au chars.json chargé : BeltariaContent le réécrirait — à commiter.' };
    case 'same':
      return { tone: 'ok', text: 'Identique au chars.json chargé : BeltariaContent ne le réécrirait pas.' };
  }
}

export const FONT_BUILDER_NOTE =
  "C'est BeltariaContent qui construit la police : en assemblant le pack, il génère les pages et la table des largeurs, et il donne placeholders et séquences. " +
  'Cet écran vérifie et prévisualise seulement : il ne produit jamais glyph_sizes.bin ni unicode_page_*.png — un tel fichier déposé sous assets/ ferait échouer l’assemblage.';
