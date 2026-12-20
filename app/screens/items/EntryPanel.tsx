import { useEffect, useMemo, useState } from 'preact/hooks';
import { CATEGORIES } from '../../../src/rules/items/constants';
import { vanillaDisplay } from '../../../src/rules/items/vanilla';
import { droppedFiles } from '../../glyphs/dom-files';
import { packOutput, PACK_FILE_NAME, snippetOutput } from '../../items/export';
import { useItems } from '../../items/ItemContext';
import type { ItemState, PackRead } from '../../items/store';
import { entryLabel, exportInfo, OVERRIDDEN_INFO, overriddenLines, resultMessages, tableEmpty, tableRows, type Msg } from '../../items/wording';
import { usePack } from '../../pack/PackContext';
import { ContextEditor, ContextTabs } from './ContextEditor';
import { FilePick } from './FilePick';
import styles from './Items.module.css';

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function packReadText(name: string, read: PackRead | null): string {
  const status = read?.name === name ? read.status : null;
  switch (status) {
    case 'done':
      return `Entrées lues dans le dossier ouvert « ${name} » (pack-src/).`;
    case 'reading':
      return `Lecture du dossier ouvert « ${name} »…`;
    case 'cancelled':
      return `Lecture du dossier ouvert « ${name} » annulée par un autre chargement : ses entrées ne sont pas affichées.`;
    case 'failed':
      return `Lecture du dossier ouvert « ${name} » impossible : ses entrées ne sont pas affichées.`;
    default:
      return `Le dossier ouvert « ${name} » n’est pas affiché : des fichiers choisis l’ont remplacé. « Relire le dossier » y revient.`;
  }
}

/** Every message of the open entry: the load, the last action, the verdict. */
function allMessages(s: ItemState): Msg[] {
  const out = [...s.loadMsgs];
  if (s.action) out.push(s.action);
  const sel = s.selection, c = s.computed;
  if (sel && c) {
    const r = c.build;
    const vanilla = !c.notLoaded && r.flat && sel.flatImage ? vanillaDisplay(r.entry?.material) : null;
    out.push(...resultMessages(sel, c, vanilla));
  }
  return out;
}

function MessageList({ id, msgs }: { readonly id: string; readonly msgs: readonly Msg[] }) {
  return (
    <ul id={id} class={styles.messages} aria-live="polite">
      {msgs.map((m, i) => <li key={`${String(i)}:${m.text}`} class={styles.msg} data-tone={m.tone}>{m.text}</li>)}
    </ul>
  );
}

/** Where the files come from: the opened folder (read on its own), a folder or files picked, a drop. */
function Sources() {
  const { state, store } = useItems();
  const pack = usePack();
  const packState = pack.state;
  useEffect(() => {
    if (packState.status === 'open') void store.loadPack(packState.source);
    else if (packState.status === 'empty' || packState.status === 'reopen' || packState.status === 'unreachable') store.closePack();
  }, [packState, store]);
  const [dragging, setDragging] = useState(false);
  const fail = (e: unknown): void => { store.say({ tone: 'err', text: `Fichiers déposés illisibles : ${errorText(e)}` }); };
  const packOpen = packState.status === 'open' ? packState : null;

  return (
    <section
      class={styles.panel}
      data-dropping={dragging ? 'true' : 'false'}
      aria-labelledby="items-sources"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => { setDragging(false); }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const dt = e.dataTransfer;
        if (dt) droppedFiles(dt).then((files) => store.loadFiles(files, 'Fichiers déposés'), fail);
      }}
    >
      <h2 id="items-sources" class={styles.groupLabel}>Fichiers de l’entrée</h2>
      {packOpen ? (
        <div class={styles.actions}>
          <p class={styles.muted} id="itemsPackStatus">{packReadText(packOpen.source.name, state.packRead)}</p>
          {state.packRead?.status !== 'reading' && (
            <button type="button" class={styles.button} onClick={() => { void store.loadPack(packOpen.source, true); }}>Relire le dossier</button>
          )}
        </div>
      ) : (
        <p class={styles.muted} id="itemsPackStatus">Aucun dossier ouvert : ouvrez le dossier BeltariaContent (en haut), choisissez son pack-src ou des fichiers, ou déposez-les ici.</p>
      )}
      <div class={styles.actions}>
        <FilePick id="bcDir" label="Choisir un dossier pack-src" folder primary onPick={(files) => { void store.loadFiles(files, 'Dossier choisi'); }} />
        <FilePick id="bcFiles" label="Choisir des fichiers ou un .zip" accept=".json,.png,.mcmeta,.zip" multiple onPick={(files) => { void store.loadFiles(files, 'Fichiers choisis'); }} />
      </div>
      {state.loading !== null && <p class={styles.muted} role="status">{state.loading} : lecture…</p>}
    </section>
  );
}

/** The entry list and, for loose files, the category and id they belong to. */
function EntryChoice() {
  const { state, store } = useItems();
  const ix = state.indexed;
  const sel = state.selection;
  const loose = ix?.entries.find((e) => e.loose) ?? null;
  const [cat, setCat] = useState(loose?.category ?? 'items');
  const [id, setId] = useState(loose?.id ?? '');
  useEffect(() => { setCat(loose?.category ?? 'items'); setId(loose?.id ?? ''); }, [loose]);
  if (!ix) return null;
  const present = ix.entries.filter((e) => e.loose || e.dir != null);
  const absent = ix.entries.filter((e) => !e.loose && e.dir == null);
  const ids = ix.pack && typeof ix.pack[cat] === 'object' && ix.pack[cat] !== null ? Object.keys(ix.pack[cat]) : [];
  const relabel = (c: string, i: string): void => { void store.relabel(c, i); };

  return (
    <div class={styles.panel}>
      <label class={styles.field} for="bcEntry">
        <span>Entrée</span>
        <select
          id="bcEntry"
          class={styles.select}
          value={sel?.key ?? ''}
          data-pack-path={ix.packPath ?? ''}
          onChange={(e) => { void store.select(e.currentTarget.value); }}
        >
          {present.map((e) => <option key={e.key} value={e.key}>{entryLabel(e)}</option>)}
          {absent.length > 0 && (
            <optgroup label="Dans pack.json — fichiers non chargés">
              {absent.map((e) => <option key={e.key} value={e.key}>{entryLabel(e)}</option>)}
            </optgroup>
          )}
        </select>
      </label>
      {loose && (
        <div id="bcLoose" class={styles.actions}>
          <label class={styles.field} for="bcCat">
            <span>Catégorie</span>
            <select id="bcCat" class={styles.select} value={cat} onChange={(e) => { const c = e.currentTarget.value; setCat(c); relabel(c, id); }}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value="ores">ores (identifiant = hôte)</option>
            </select>
          </label>
          <label class={styles.field} for="bcId">
            <span>Identifiant</span>
            <input
              id="bcId"
              class={styles.text}
              list="bcIds"
              value={id}
              autoComplete="off"
              spellcheck={false}
              onChange={(e) => { const i = e.currentTarget.value; setId(i); relabel(cat, i); }}
            />
            <datalist id="bcIds">{ids.map((i) => <option key={i} value={i} />)}</datalist>
          </label>
        </div>
      )}
    </div>
  );
}

/** The summary table, the overridden components and the outputs. */
function Results() {
  const { state, store } = useItems();
  const sel = state.selection, c = state.computed, ix = state.indexed;
  const r = c && !c.notLoaded ? c.build : null;
  const rows = r ? tableRows(r) : null;
  const over = r ? overriddenLines(r) : [];
  const packText = ix?.packText ?? null;
  const readable = ix !== null && ix.packText !== null && ix.packProblem === null;
  const snippet = useMemo(() => (sel ? snippetOutput(sel.category, sel.id, state.entry, packText) : null), [sel, state.entry, packText]);
  const full = useMemo(() => (sel ? packOutput(sel.category, sel.id, state.entry, packText, readable) : null), [sel, state.entry, packText, readable]);
  const refusal = snippet && !snippet.ok ? snippet.error : full && !full.ok ? full.error : null;

  const copy = (): void => {
    if (!snippet?.ok) return;
    navigator.clipboard.writeText(snippet.text).then(
      () => { store.say({ tone: 'ok', text: 'Extrait copié.' }); },
      (e: unknown) => { store.say({ tone: 'err', text: `Copie impossible : ${errorText(e)} ; sélectionnez le texte à la main.` }); },
    );
  };
  const download = (): void => {
    if (!full?.ok) return;
    const url = URL.createObjectURL(new Blob([full.text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = PACK_FILE_NAME;
    document.body.append(a);
    a.click();
    a.remove();
    // Revoked later: some browsers start the download after click() returns (old page: 1 s too).
    setTimeout(() => { URL.revokeObjectURL(url); }, 1000);
  };

  return (
    <>
      <MessageList id="bcMsg" msgs={allMessages(state)} />
      <div class={styles.tableWrap}>
        <table id="bcTable" class={styles.table}>
          <caption class="sr-only">Placement final par contexte</caption>
          <thead><tr><th scope="col">Contexte</th><th scope="col">Rotation</th><th scope="col">Translation</th><th scope="col">Échelle</th><th scope="col">Origine</th></tr></thead>
          <tbody>
            {rows ? rows.map((row) => (
              <tr key={row.ctx} data-ctx={row.ctx} data-bad={row.bad ? 'true' : 'false'}>
                <th scope="row">{row.ctx}</th>
                {row.values ? row.values.map((v) => <td key={v}>{v}</td>) : <td colSpan={3}>—</td>}
                <td>{row.source}</td>
              </tr>
            )) : <tr><td colSpan={5}>{tableEmpty(r)}</td></tr>}
          </tbody>
        </table>
      </div>
      {over.length > 0 && (
        <div id="bcOver">
          <p class={styles.muted}>{OVERRIDDEN_INFO}</p>
          <ul class={styles.messages}>{over.map((l) => <li key={l} class={styles.msg} data-tone="note">{l}</li>)}</ul>
        </div>
      )}
      <h3 class={styles.groupLabel}>Sortie</h3>
      <label class="sr-only" for="bcOut">Extrait pack.json de l’entrée</label>
      <textarea id="bcOut" class={styles.out} readOnly rows={8} spellcheck={false} value={snippet?.ok ? snippet.text : ''} />
      {refusal !== null && <p class={styles.msg} data-tone="err" role="alert">{refusal}</p>}
      <div class={styles.actions}>
        <button type="button" id="bcCopy" class={styles.button} disabled={!snippet?.ok} onClick={copy}>Copier l’extrait</button>
        <button type="button" id="bcDlPack" class={styles.primary} disabled={!full?.ok} onClick={download}>Télécharger pack.json</button>
      </div>
      <p id="bcExportInfo" class={styles.muted}>{exportInfo(sel !== null, full?.ok ? full.text : null, packText)}</p>
    </>
  );
}

/** History: undo, redo, back to the loaded pack.json. */
function HistoryBar() {
  const { state, store } = useItems();
  const h = state.history;
  return (
    <div class={styles.actions} id="bcHistory" data-undo={String(h.undo.length)} data-redo={String(h.redo.length)}>
      <button type="button" id="bcUndo" class={styles.button} disabled={h.undo.length === 0} onClick={() => { store.undo(); }}>↶ Annuler</button>
      <button type="button" id="bcRedo" class={styles.button} disabled={h.redo.length === 0} onClick={() => { store.redo(); }}>↷ Rétablir</button>
      <button type="button" id="bcReset" class={styles.button} disabled={!state.selection} onClick={() => { store.reset(); }}>↺ Revenir au pack.json chargé</button>
      <label class={styles.check} for="bcAnimate">
        <input type="checkbox" id="bcAnimate" checked={state.animate} onChange={(e) => { store.setAnimate(e.currentTarget.checked); }} />
        <span>Animer (au sol : rotation et flottement)</span>
      </label>
    </div>
  );
}

/** The side column of the entry tab: sources, entry, context settings, messages and outputs. */
export function EntryPanel() {
  const { state } = useItems();
  return (
    <>
      <Sources />
      <EntryChoice />
      {state.selection && (
        <div class={styles.panel}>
          <ContextTabs />
          <ContextEditor />
          <HistoryBar />
        </div>
      )}
      <div class={styles.panel}>
        <Results />
      </div>
    </>
  );
}
