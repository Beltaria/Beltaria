// The "Ce que BeltariaContent en dit" list, in the old page's order and words (private source
// references left out), plus the reserved-id lines of the screen boundary.
import { rawIds } from '../../src/rules/ores/edit';
import { packNotes, packNoteText, packOresProblems } from '../../src/rules/ores/pack';
import { adviceText } from '../../src/rules/ores/validate';
import type { Validation } from '../../src/rules/ores/validate';
import { reservedIdProblem } from './boundary';
import type { PackData } from './loader';
import type { Note } from './wording';

export interface Message {
  readonly kind: Note['kind'];
  readonly title: string | null;
  /** The plugin's own text, shown apart. */
  readonly detail: string | null;
  /** 1-based line of ores.yml it points at. */
  readonly line: number | null;
}

const msg = (kind: Message['kind'], title: string | null, detail: string | null = null, line: number | null = null): Message => ({ kind, title, detail, line });

export const NO_VERDICT = 'Chargez ores.yml pour voir le verdict de BeltariaContent.';
export const SYNTAX_TITLE = 'Erreur de syntaxe YAML : YamlConfiguration.loadConfiguration journalise « Cannot load … » et rend une configuration vide. BeltariaContent démarre alors avec ZÉRO minerai, sans aucune erreur de son côté.';
export const REFUSED_TITLE = 'Refusé : BeltariaContent s\'arrête au premier défaut et affiche ce message (au démarrage, précédé de « config.yml invalide, plugin desactive : », et le plugin entier est désactivé ; au rechargement du contenu, rien n\'est remplacé) :';
export const PACK_JSON_TITLE = 'pack.json : bloque l\'assemblage du pack ENTIER (sa lecture échoue avant toute entrée).';
export const PACK_NOTE_TITLE = 'Note du pack :';

export function messages(text: string | null, res: Validation | null, pack: PackData, actionMsg: Note | null): Message[] {
  const out: Message[] = [];
  if (actionMsg) out.push(msg(actionMsg.kind, actionMsg.text));
  if (!res || text === null) {
    out.push(msg('', NO_VERDICT));
    return out;
  }
  if (res.status === 'empty') {
    out.push(msg('error', SYNTAX_TITLE, res.syntax?.message ?? null, res.syntax?.line ?? null));
  } else if (res.status === 'error' && res.error) {
    const first = res.error;
    out.push(msg('error', REFUSED_TITLE, first.message, first.line));
    for (const [id, e] of Object.entries(res.perOre)) if (e.message !== first.message) out.push(msg('error', `Ensuite, entrée ${id} :`, e.message, e.line));
  } else {
    out.push(msg('ok', `Accepté : ${String(res.ores.length)} minerai(s) — ${res.ores.map((o) => `${o.id} (${o.host.id})`).join(', ') || 'aucun'}.`));
  }
  for (const w of res.warnings) out.push(msg(w.kind === 'note' ? '' : 'warn', (w.id ? w.id + ' : ' : '') + adviceText(w), null, w.line));
  for (const id of rawIds(text)) {
    const problem = reservedIdProblem(id);
    if (problem) out.push(msg('error', `${id} : ${problem}. Renommez cette entrée avant d'exporter.`));
  }
  if (pack.packError) out.push(msg('error', pack.packError));
  // Truthy, as on the old page: a pack.json of `0`, `false` or `""` gets no pack.json line.
  if (pack.pack) for (const p of packOresProblems(pack.pack)) out.push(msg('error', PACK_JSON_TITLE, p.text));
  if (pack.layout) {
    const notes = packNotes(pack.layout, new Set(pack.textures.keys()), res.status !== 'empty' ? res.ores : null);
    for (const n of notes) {
      const text = packNoteText(n);
      if (n.code === 'unknownFolder' || n.code === 'missingTexture') out.push(msg('warn', PACK_NOTE_TITLE, text));
      else out.push(msg(n.code === 'textureWithoutOre' ? '' : 'warn', text));
    }
  }
  return out;
}
