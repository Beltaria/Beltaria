import { useEffect, useRef } from 'preact/hooks';
import type { Assembly } from '../../../src/rules/glyphs/assemble';
import type { Subject } from '../../../src/rules/glyphs/report';
import type { FontRenderer } from '../../glyphs/font-renderer';
import { useGlyphs } from '../../glyphs/GlyphContext';
import { clearCanvas, drawAlone, drawBoard, drawChat, drawLore, drawNametag, drawTab } from '../../glyphs/preview-canvas';
import { previewNotes, subjectLabel, subjectTexts, tagInfo, useBlock } from '../../glyphs/wording';
import styles from './Glyphs.module.css';
import { Notes } from './IconCards';

interface PreviewProps {
  readonly result: Assembly | null;
  readonly font: FontRenderer;
  readonly subjects: readonly Subject[];
  readonly subjectKey: string;
  readonly onSubject: (key: string) => void;
  readonly level: string;
  readonly onLevel: (level: string) => void;
  readonly scale: number;
  readonly onScale: (scale: number) => void;
  readonly exactLatin: boolean;
}

const SCALES = [1, 2, 3, 4];

/** "Aperçu en jeu" and "Texte à écrire" for the chosen icon or level style. */
export function Preview(p: PreviewProps) {
  const subject = p.subjects.find((s) => s.key === p.subjectKey);
  const texts = p.result ? subjectTexts(p.result, subject, p.level) : null;
  const tag = texts ? tagInfo(texts) : null;
  const refs = {
    alone: useRef<HTMLCanvasElement>(null),
    chat: useRef<HTMLCanvasElement>(null),
    tab: useRef<HTMLCanvasElement>(null),
    tag: useRef<HTMLCanvasElement>(null),
    board: useRef<HTMLCanvasElement>(null),
    lore: useRef<HTMLCanvasElement>(null),
  };

  useEffect(() => {
    const { alone, chat, tab, tag: tagCanvas, board, lore } = refs;
    const s = p.scale;
    if (!alone.current || !chat.current || !tab.current || !tagCanvas.current || !board.current || !lore.current) return;
    if (!texts) {
      for (const c of [alone.current, chat.current, tab.current, tagCanvas.current, board.current, lore.current]) clearCanvas(c);
      delete alone.current.dataset.end;
      delete alone.current.dataset.width;
      return;
    }
    const r = drawAlone(alone.current, p.font, texts.alone, s);
    alone.current.dataset.end = String(r.end);
    alone.current.dataset.width = String(r.width);
    drawChat(chat.current, p.font, texts, s);
    drawTab(tab.current, p.font, texts, s);
    drawNametag(tagCanvas.current, p.font, texts, s);
    drawBoard(board.current, p.font, texts, s);
    drawLore(lore.current, p.font, texts, s);
  });

  const isLevel = subject?.kind === 'level';
  return (
    <>
      <section class={styles.panel} aria-labelledby="glyphs-preview-title">
        <h2 id="glyphs-preview-title">Aperçu en jeu{subject ? ' de ' + (subject.kind === 'glyph' ? subject.id : 'badge ' + subject.style) : ''}</h2>
        <div class={styles.fields}>
          <label class={styles.field}>
            Icône ou badge
            <select id="glyphs-subject" class={styles.select} value={p.subjectKey} disabled={p.subjects.length === 0} onChange={(e) => { p.onSubject(e.currentTarget.value); }}>
              {p.subjects.map((s) => <option key={s.key} value={s.key}>{subjectLabel(s)}</option>)}
            </select>
          </label>
          <label class={styles.field}>
            Échelle d’interface
            <select id="glyphs-scale" class={styles.select} value={String(p.scale)} onChange={(e) => { p.onScale(Number(e.currentTarget.value)); }}>
              {SCALES.map((s) => <option key={s} value={String(s)}>{String(s)}</option>)}
            </select>
          </label>
          {isLevel && (
            <label class={styles.field}>
              Niveau
              <input id="glyphs-level" class={styles.input} type="text" inputMode="numeric" size={8} value={p.level} onInput={(e) => { p.onLevel(e.currentTarget.value); }} />
            </label>
          )}
        </div>
        <p class={styles.stageLabel}>Rendu seul (sans ombre, depuis x = 0)</p>
        <div class={styles.alone}><canvas id="glyphs-alone" ref={refs.alone} /></div>
        <p class={styles.stageLabel}>Chat</p>
        <div class={styles.stage}><canvas id="glyphs-pv-chat" ref={refs.chat} /></div>
        <p class={styles.stageLabel}>Liste des joueurs</p>
        <div class={styles.stage}><canvas id="glyphs-pv-tab" ref={refs.tab} /></div>
        <p class={styles.stageLabel}>Nametag</p>
        <div class={styles.stage}><canvas id="glyphs-pv-tag" ref={refs.tag} /></div>
        <p id="glyphs-tag-info" class={styles.info} data-length={tag ? String(tag.length) : ''} data-over={tag?.over ? 'true' : 'false'}>{tag?.text ?? ''}</p>
        <p class={styles.stageLabel}>Scoreboard</p>
        <div class={styles.stage}><canvas id="glyphs-pv-board" ref={refs.board} /></div>
        <p class={styles.stageLabel}>Lore d’objet</p>
        <div class={styles.stage}><canvas id="glyphs-pv-lore" ref={refs.lore} /></div>
        <p id="glyphs-preview-note" class={styles.muted}>{previewNotes(texts, p.exactLatin).join(' ')}</p>
      </section>
      <UseSection result={p.result} subject={subject} level={p.level} />
    </>
  );
}

function UseSection({ result, subject, level }: { readonly result: Assembly | null; readonly subject: Subject | undefined; readonly level: string }) {
  const { store } = useGlyphs();
  const block = result ? useBlock(result, subject, level) : null;
  const copy = (text: string): void => {
    navigator.clipboard.writeText(text).then(
      () => { store.say({ text: 'Copié : ' + text, tone: 'ok' }); },
      () => { store.say({ text: 'Copie refusée par le navigateur : sélectionnez le texte à la main.', tone: 'warn' }); },
    );
  };
  return (
    <section id="glyphs-use" class={styles.panel} aria-labelledby="glyphs-use-title">
      <h2 id="glyphs-use-title">Texte à écrire</h2>
      {!block ? (
        <p class={styles.muted}>Choisissez une icône valide.</p>
      ) : (
        <>
          <div class={styles.useRows}>
            {block.rows.map((r, i) => (
              <div key={i} class={styles.useRow}>
                <code class={styles.form} data-testid={'form-' + String(i)}>{r.form}</code>
                <button type="button" class={styles.button} onClick={() => { copy(r.form); }}>Copier<span class="sr-only"> {r.form}</span></button>
                <span class={styles.useMeta}>
                  {r.description}
                  {r.cost !== '' && <> · <span data-testid={'cost-' + String(i)}>{r.cost} caractère(s){r.formula ? ' (' + r.formula + ')' : ''}</span></>}
                  {r.cost === '' && r.formula !== '' && <> · {r.formula}</>}
                </span>
              </div>
            ))}
          </div>
          {block.snippets.map((s, i) => <pre key={i} class={styles.snippet}>{s}</pre>)}
          <Notes lines={block.notes} />
        </>
      )}
    </section>
  );
}
