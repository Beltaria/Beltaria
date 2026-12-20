// "ores.yml modifié": the editable text (read again 250 ms after typing stops, never overwritten
// while it has the focus), the download, the copies and the selected entry's lines.
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { changedLines, entryText } from '../../../src/rules/ores/edit';
import { downloadOres } from '../../ores/download';
import { useOres } from '../../ores/OreContext';
import type { OreStore } from '../../ores/store';
import { COPIED_ENTRY, COPIED_FILE, diffText, TYPING_SUPERSEDED } from '../../ores/wording';
import styles from './Ores.module.css';

const lf = (s: string): string => s.replace(/\r\n/g, '\n');

function copy(store: OreStore, text: string, done: string): void {
  if (!('clipboard' in navigator)) {
    store.say({ kind: 'error', text: 'Copie impossible : ce navigateur ne donne pas accès au presse-papiers. Sélectionnez le texte et copiez-le.' });
    return;
  }
  navigator.clipboard.writeText(text).then(
    () => { store.say({ kind: 'ok', text: done }); },
    (e: unknown) => { store.say({ kind: 'error', text: 'Copie refusée par le navigateur : ' + (e instanceof Error ? e.message : String(e)) + '. Sélectionnez le texte et copiez-le.' }); },
  );
}

export function OutputPanel() {
  const { state, store } = useOres();
  const { text, original, sel, fileName } = state.doc;
  const out = useRef<HTMLTextAreaElement>(null);
  const typing = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A layout effect, so the area holds the new text before the frame that shows the new messages:
  // a line button clicked in that frame would otherwise select a line of the previous text.
  useLayoutEffect(() => {
    const ta = out.current;
    if (ta && document.activeElement !== ta) ta.value = text === null ? '' : lf(text);
  }, [text]);
  useEffect(() => () => { if (typing.current !== null) clearTimeout(typing.current); }, []);

  // The text the typing started from: a load that lands while typing is pending wins, and the typed
  // text is not written over it (it stays in the area, and the message says so).
  const base = useRef<string | null>(null);
  const onInput = (e: Event): void => {
    const v = (e.currentTarget as HTMLTextAreaElement).value;
    if (typing.current !== null) clearTimeout(typing.current);
    else base.current = store.getState().doc.text;
    typing.current = setTimeout(() => {
      typing.current = null;
      if (store.getState().doc.text === base.current) store.setText(v);
      else store.say({ kind: 'error', text: TYPING_SUPERSEDED });
    }, 250);
  };
  // Leaving the area shows the stored text (an edit that was refused, or a load that landed meanwhile).
  const onBlur = (): void => {
    if (typing.current !== null) return;
    if (out.current) out.current.value = text === null ? '' : lf(text);
  };

  const on = text !== null;
  const snippet = on && sel !== null ? lf(entryText(text, sel)) : '';
  let diff = '—';
  if (on && original !== null) {
    const d = changedLines(original, text);
    diff = diffText(text, original, d.removed, d.added);
  }

  return (
    <section class={styles.panel} aria-labelledby="ores-h-out">
      <div class={styles.panelHead}>
        <h2 id="ores-h-out"><span class={styles.step}>7</span> ores.yml modifié</h2>
        <span id="ores-diff" class={styles.badge}>{diff}</span>
      </div>
      <p class={styles.muted}>Le texte est éditable : les champs ci-dessus le modifient ligne par ligne, et une saisie ici est relue aussitôt.</p>
      <textarea id="ores-out" ref={out} class={styles.out} spellcheck={false} aria-label="Contenu de ores.yml" onInput={onInput} onBlur={onBlur} />
      <div class={styles.actions}>
        <button id="ores-dl" type="button" class={styles.primary} disabled={!on} onClick={() => { if (text !== null) downloadOres(text, fileName); }}>Télécharger ores.yml</button>
        <button id="ores-copy" type="button" class={styles.button} disabled={!on} onClick={() => { copy(store, text ?? '', COPIED_FILE); }}>Copier le fichier</button>
      </div>
      <p class={styles.groupLabel}>Entrée du minerai sélectionné</p>
      <textarea id="ores-snippet" class={styles.snippet} readOnly spellcheck={false} aria-label="Extrait de l'entrée sélectionnée" value={snippet} />
      <div class={styles.actions}>
        <button id="ores-copy-snippet" type="button" class={styles.button} disabled={!snippet} onClick={() => { copy(store, snippet, COPIED_ENTRY); }}>Copier l'entrée</button>
      </div>
    </section>
  );
}
