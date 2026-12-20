import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CATALOGUE_SLOTS, isCatalogue, MAX_ROWS, MENUS, menuInfo, MIN_ROWS, plainText, PREFERENCE_SLOTS, TITLE_MAX } from '../../../src/rules/menus/model';
import { checks, langValue, menuView, pageText } from '../../../src/rules/menus/view';
import type { ActionView, Cell, Check, MenuView } from '../../../src/rules/menus/view';
import { menuSnippet, titleSnippet } from '../../../src/rules/menus/write';
import { EditError } from '../../../src/rules/ores/edit';
import { droppedFiles, takePicked } from '../../glyphs/dom-files';
import { useMenus } from '../../menus/MenuContext';
import { contextOf, rawMenu } from '../../menus/store';
import type { MenuState, MenuStore } from '../../menus/store';
import { gridLabel, noConfigWrite, noTitleWrite, packReadText, titleCount } from '../../menus/wording';
import { usePack } from '../../pack/PackContext';
import type { Route } from '../../routes';
import { download } from '../../shared/download';
import { copyText } from '../../sprites/browser';
import screen from '../Screen.module.css';
import styles from './Menus.module.css';

/** Everything the cards show, computed once per change of the texts or of the menu. */
interface Derived {
  readonly view: MenuView;
  readonly checks: readonly Check[];
  /** The lines to write, or null when there is nothing to write. */
  readonly config: string | null;
  readonly lang: string | null;
  /** What the "Ce qui sera écrit" blocks show: the lines, or why there are none. */
  readonly configShown: string;
  readonly langShown: string;
}

function derive(state: MenuState): Derived {
  const key = state.menu;
  const { config, ctx } = contextOf(state.docs, key);
  const view = menuView(config, key, ctx);
  const raw = rawMenu(config, key);
  const info = menuInfo(key);
  const written = ctx.lang ? langValue(ctx.lang, info.titlePath.join('.')) : undefined;
  // A loaded file may hold a value the writer cannot give back as it reads (a date, .nan, 1e400): the
  // writer refuses it with an EditError, shown in place of the lines, never thrown out of the render.
  const configOut = typeof raw === 'string' ? refused(raw + '.') : Object.keys(raw).length === 0 ? refused(noConfigWrite(key)) : snippet(() => menuSnippet(key, raw));
  const langOut = typeof written === 'string' ? snippet(() => titleSnippet(key, written)) : refused(noTitleWrite(key));
  return { view, checks: checks(view), config: configOut.lines, lang: langOut.lines, configShown: configOut.shown, langShown: langOut.shown };
}

interface Snippet { readonly lines: string | null; readonly shown: string }

const refused = (why: string): Snippet => ({ lines: null, shown: why });

function snippet(write: () => string): Snippet {
  try {
    const lines = write();
    return { lines, shown: lines };
  } catch (e) {
    if (e instanceof EditError) return refused(e.message);
    throw e;
  }
}

const parseSlot = (s: string): number | null => (/^\s*-?\d{1,3}\s*$/.test(s) ? Number.parseInt(s, 10) : null);

/** "Menus": size, slots, buttons and title of the cosmetics menus, as config.yml and lang.yml hold them. */
export function MenusScreen({ route }: { readonly route: Route }) {
  const { state, store } = useMenus();
  const pack = usePack();

  // The opened folder is read with no extra step, once per folder (the store ignores the same folder
  // on a later mount: only "Relire le dossier" reads it again); closing it takes its data away.
  const packState = pack.state;
  useEffect(() => {
    if (packState.status === 'open') void store.loadPack(packState.source);
    else if (packState.status === 'empty' || packState.status === 'reopen' || packState.status === 'unreachable') store.closePack();
  }, [packState, store]);

  const d = useMemo(() => derive(state), [state.docs, state.menu]);
  const [dragging, setDragging] = useState(false);
  const onDrop = (e: DragEvent): void => {
    e.preventDefault();
    setDragging(false);
    const dt = e.dataTransfer;
    if (!dt) return;
    // The drop takes its turn now, before the folder walk: an edit made during the walk wins over it.
    void store.loadFiles(droppedFiles(dt));
  };
  const packOpen = packState.status === 'open' ? packState : null;
  const changed = (['config', 'lang', 'items'] as const).some((f) => {
    const doc = state.docs[f];
    return doc !== null && doc.text !== doc.original;
  });

  return (
    <div
      class={screen.screen}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (!e.relatedTarget) setDragging(false); }}
      onDrop={onDrop}
    >
      <div>
        <h1 class={screen.title} tabIndex={-1}>{route.label}</h1>
        <p class={screen.lead}>Taille, cases et boutons des menus de cosmétiques. Rien n’est obligatoire : un menu sans réglage garde sa forme par défaut.</p>
      </div>

      <section class={dragging ? styles.dropping : styles.card} aria-labelledby="m-h-files">
        <h2 id="m-h-files" class={styles.h2}>Fichiers</h2>
        {packOpen ? (
          <div class={styles.row}>
            <p id="m-pack-read" class={styles.text}>{packReadText(packOpen.source.name, state.packRead)}</p>
            {state.packRead?.status !== 'reading' && (
              <button type="button" class={styles.btn} onClick={() => { void store.loadPack(packOpen.source, true); }}>Relire le dossier</button>
            )}
          </div>
        ) : (
          <p class={styles.muted}>Aucun dossier ouvert : choisissez config.yml, lang.yml et items.yml, ou ouvrez le dossier BeltariaContent depuis l’Atelier.</p>
        )}
        <div class={styles.row}>
          <div class={styles.fileControl}>
            <input id="m-pick" class="sr-only" type="file" multiple accept=".yml,.yaml,text/yaml,text/plain" aria-label="Choisir config.yml, lang.yml ou items.yml" onChange={(e) => {
              const files = takePicked(e.currentTarget);
              if (files.length > 0) void store.loadFiles(files);
            }} />
            <label for="m-pick" class={styles.btn}>Choisir des fichiers yml</label>
          </div>
          <button type="button" class={styles.btn} disabled={!changed} onClick={() => { store.reset(); }}>Revenir aux fichiers chargés</button>
        </div>
        {state.loading !== null && <p class={styles.muted}>{state.loading} : lecture…</p>}
        {state.notes.length > 0 && (
          <ul id="m-notes" class={styles.notes}>
            {state.notes.map((n, i) => <li key={i} data-tone={n.kind}>{n.text}</li>)}
          </ul>
        )}
      </section>

      <div role="group" aria-label="Menu à régler" class={styles.row}>
        {MENUS.map((m) => (
          <button key={m.key} type="button" class={styles.btn} aria-pressed={state.menu === m.key} onClick={() => { store.selectMenu(m.key); }}>{m.label}</button>
        ))}
      </div>

      <p id="m-notice" class={styles.notice} role="status" aria-live="polite" data-tone={state.notice?.kind ?? ''}>{state.notice?.text ?? ''}</p>

      <div class={styles.columns}>
        <div class={styles.left}>
          <Preview view={d.view} />
          <SizeCard view={d.view} store={store} />
          <SlotsCard view={d.view} store={store} />
        </div>
        <div class={styles.right}>
          <TitleCard key={state.menu} view={d.view} store={store} />
          <ButtonCard view={d.view} selected={state.button} store={store} />
          <ChecksCard d={d} state={state} store={store} />
        </div>
      </div>
    </div>
  );
}

const CELL_CLASS: Readonly<Record<Cell['kind'], string | undefined>> = {
  entry: styles.entry,
  fixed: styles.fixed,
  added: styles.added,
  clash: styles.clash,
  filler: styles.filler,
};

function Preview({ view }: { readonly view: MenuView }) {
  return (
    <section class={styles.card} aria-labelledby="m-h-preview">
      <h2 id="m-h-preview" class={styles.h2}>Aperçu du menu <span class={styles.key}>{view.key}</span></h2>
      <div class={styles.scroller} tabIndex={0} role="region" aria-label="Aperçu du coffre, défile sur les petits écrans">
        <div class={styles.chest}>
          <div class={styles.chestTitle}>{plainText(view.title)}</div>
          <div class={styles.grid} role="img" aria-label={gridLabel(view)}>
            {view.cells.map((c) => (
              <div key={c.slot} class={CELL_CLASS[c.kind]} data-kind={c.kind}>
                <span class={styles.n}>{c.slot}</span>{c.kind === 'entry' || c.kind === 'filler' ? '' : c.label}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div class={styles.legend}>
        <span class={styles.legendKey}><i class={styles.entry} />cosmétique</span>
        <span class={styles.legendKey}><i class={styles.fixed} />bouton fixe</span>
        <span class={styles.legendKey}><i class={styles.added} />bouton ajouté</span>
        <span class={styles.legendKey}><i class={styles.clash} />case prise deux fois</span>
        <span class={styles.legendKey}><i class={styles.filler} />fond</span>
      </div>
      {isCatalogue(view.key) && <p id="m-pages" class={styles.mono}>{pageText(view)}</p>}
    </section>
  );
}

function SizeCard({ view, store }: { readonly view: MenuView; readonly store: MenuStore }) {
  const rows: number[] = [];
  for (let r = MIN_ROWS; r <= MAX_ROWS; r++) rows.push(r);
  const catalogue = isCatalogue(view.key);
  return (
    <section class={styles.card} aria-labelledby="m-h-size">
      <h2 id="m-h-size" class={styles.h2}>Taille</h2>
      <div role="group" aria-label="Nombre de lignes" class={styles.row}>
        {catalogue && <button type="button" class={styles.btn} aria-pressed={view.auto} onClick={() => { store.setRows('auto'); }}>Auto</button>}
        {rows.map((r) => (
          <button key={r} type="button" class={styles.square} aria-pressed={!view.auto && view.rows === r} onClick={() => { store.setRows(r); }}>{r}</button>
        ))}
      </div>
      <p class={styles.note}>
        {catalogue
          ? 'Lignes de 9 cases. Les cosmétiques remplissent toutes les lignes sauf la dernière. Auto suit le nombre de cosmétiques, 45 par page. Un bouton ajouté demande une taille fixe.'
          : 'Lignes de 9 cases, 3 par défaut. Les interrupteurs occupent les deux premières lignes, le Retour la dernière.'}
      </p>
    </section>
  );
}

/** A slot number committed on "change" (Enter or leaving the field); the field shows the stored value again after. */
function SlotInput({ id, label, value, disabled, min, onCommit, store }: {
  readonly id: string;
  readonly label: string;
  readonly value: number | null;
  readonly disabled?: boolean;
  readonly min: number;
  readonly onCommit: (slot: number) => void;
  readonly store: MenuStore;
}) {
  const shown = value === null ? '' : String(value);
  // Uncontrolled field: what is typed stays until "change", so an unrelated re-render never wipes it.
  // A new stored value replaces it; a refused or unchanged commit puts the stored value back.
  const ref = useRef<HTMLInputElement>(null);
  // Layout effect: it runs before the next input event, so a late sync never overwrites what is typed.
  useLayoutEffect(() => { if (ref.current) ref.current.value = shown; }, [shown]);
  return (
    <div class={styles.field}>
      <label class={styles.label} for={id}>{label}</label>
      <input
        ref={ref}
        id={id}
        class={styles.input}
        type="number"
        inputMode="numeric"
        min={min}
        step={1}
        defaultValue={shown}
        disabled={disabled ?? false}
        onChange={(e) => {
          const input = e.currentTarget;
          const slot = parseSlot(input.value);
          input.value = shown;
          if (slot === null) store.say({ kind: 'error', text: `${label} : numéro de case entier attendu.` });
          // An unchanged value is no edit: it must not clear the notice of the previous refusal.
          else if (slot !== value) onCommit(slot);
        }}
      />
    </div>
  );
}

const CATALOGUE_IDS: Readonly<Record<string, string>> = { 'remove-slot': 'm-rm', 'options-slot': 'm-op', 'previous-slot': 'm-pr', 'next-slot': 'm-nx' };

function SlotsCard({ view, store }: { readonly view: MenuView; readonly store: MenuStore }) {
  if (!isCatalogue(view.key)) {
    return (
      <section class={styles.card} aria-labelledby="m-h-slots">
        <h2 id="m-h-slots" class={styles.h2}>Boutons fixes</h2>
        <div class={styles.fields}>
          {PREFERENCE_SLOTS.map((s) => (
            <SlotInput key={s.field} id={`m-${s.field}`} label={s.label} value={view.slots[s.field] ?? null} min={-1} store={store} onCommit={(n) => { store.setSlot(s.field, n); }} />
          ))}
        </div>
        <p class={styles.note}>Numéro de case, 0 en haut à gauche. -1 retire le bouton.</p>
      </section>
    );
  }
  return (
    <section class={styles.card} aria-labelledby="m-h-slots">
      <h2 id="m-h-slots" class={styles.h2}>Boutons fixes</h2>
      <div class={styles.fields}>
        {CATALOGUE_SLOTS.map((s) => (
          <SlotInput key={s.field} id={CATALOGUE_IDS[s.field] ?? s.field} label={s.label} value={view.slots[s.field] ?? null} min={s.removable ? -1 : 0} disabled={view.auto} store={store} onCommit={(n) => { store.setSlot(s.field, n); }} />
        ))}
      </div>
      <p class={styles.note}>
        {view.auto
          ? 'Taille auto : ces cases suivent la ligne du bas. Choisissez un nombre de lignes pour les déplacer.'
          : 'Numéro de case, 0 en haut à gauche. -1 retire « Retirer » ou « Préférences » ; les flèches de page restent dans le menu.'}
      </p>
    </section>
  );
}

function TitleCard({ view, store }: { readonly view: MenuView; readonly store: MenuStore }) {
  const [draft, setDraft] = useState(view.title);
  useEffect(() => { setDraft(view.title); }, [view.title]);
  const over = draft.length > TITLE_MAX;
  return (
    <section class={styles.card} aria-labelledby="m-h-title">
      <h2 id="m-h-title" class={styles.h2}>Titre</h2>
      <label class={styles.label} for="m-t">Titre du menu, {TITLE_MAX} caractères au plus</label>
      <input
        id="m-t"
        class={styles.input}
        type="text"
        autocomplete="off"
        spellcheck={false}
        value={draft}
        aria-describedby="m-t-count"
        onInput={(e) => { setDraft(e.currentTarget.value); }}
        onChange={(e) => { store.setTitle(e.currentTarget.value); }}
      />
      <p id="m-t-count" class={styles.mono} data-tone={over ? 'refused' : 'ok'}>{titleCount(draft, TITLE_MAX)}</p>
      <p class={styles.note}>Codes couleur avec &amp;. Vide : le titre par défaut ({menuInfo(view.key).defaultTitle}).</p>
    </section>
  );
}

function actionText(a: ActionView): string {
  if (a.kind === 'message') return `Message : clé ${a.key}`;
  if (a.kind === 'close') return 'Ferme le menu';
  if (a.kind === 'other') return a.text;
  return '';
}

function ButtonCard({ view, selected, store }: { readonly view: MenuView; readonly selected: number; readonly store: MenuStore }) {
  const buttons = view.buttons;
  const index = Math.min(selected, Math.max(0, buttons.length - 1));
  const b = buttons[index];
  return (
    <section class={styles.card} aria-labelledby="m-h-button">
      <h2 id="m-h-button" class={styles.h2}>Bouton ajouté</h2>
      {buttons.length > 1 && (
        <div class={styles.field}>
          <label class={styles.label} for="m-bsel">Bouton à régler</label>
          <select id="m-bsel" class={styles.input} value={String(index)} onChange={(e) => { store.selectButton(Number(e.currentTarget.value)); }}>
            {buttons.map((x) => <option key={x.index} value={String(x.index)}>{`${String(x.index + 1)}. ${x.label}${x.slot !== null ? `, case ${String(x.slot)}` : ''}`}</option>)}
          </select>
        </div>
      )}
      {b ? (
        <>
          <div class={styles.fields}>
            <SlotInput id="m-bs" label="Case" value={b.slot} min={0} store={store} onCommit={(n) => { store.setButtonSlot(n); }} />
            <div class={styles.fieldWide}>
              <label class={styles.label} for="m-bn">Nom</label>
              <TextField id="m-bn" value={b.name ?? ''} onCommit={(v) => { store.setButtonName(v); }} />
            </div>
          </div>
          {b.actions.map((a, i) => (
            <div key={`${String(index)}-${String(i)}`} class={styles.action}>
              {a.kind === 'command' ? (
                <div class={styles.fieldWide}>
                  <label class={styles.label} for={i === 0 ? 'm-bc' : `m-bc-${String(i)}`}>{a.type === 'player' ? 'Commande lancée par le joueur' : 'Commande lancée par la console'}</label>
                  <TextField id={i === 0 ? 'm-bc' : `m-bc-${String(i)}`} value={a.command} onCommit={(v) => { store.setActionCommand(i, v); }} />
                </div>
              ) : (
                <p class={styles.actionText}>{actionText(a)}</p>
              )}
              {b.actions.length > 1 && (
                <button type="button" class={styles.btn} aria-label={`Retirer l’action ${String(i + 1)}`} onClick={() => { store.removeAction(i); }}>Retirer</button>
              )}
            </div>
          ))}
        </>
      ) : (
        <p class={styles.muted}>{view.auto ? 'Aucun bouton ajouté. Un bouton ajouté demande une taille fixe : choisissez un nombre de lignes.' : 'Aucun bouton ajouté.'}</p>
      )}
      <div class={styles.row}>
        {b && <button type="button" class={styles.btn} onClick={() => { store.addAction(); }}>Ajouter une action</button>}
        <button type="button" class={styles.btn} onClick={() => { store.addButton(); }}>Ajouter un bouton</button>
        {b && <button type="button" class={styles.btn} onClick={() => { store.removeButton(); }}>Retirer ce bouton</button>}
      </div>
    </section>
  );
}

/** A text committed on "change"; the field shows the stored value again after a refusal. */
function TextField({ id, value, onCommit }: { readonly id: string; readonly value: string; readonly onCommit: (v: string) => void }) {
  // Uncontrolled, as SlotInput: the stored value comes back after a commit, a new one replaces the text.
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (ref.current) ref.current.value = value; }, [value]);
  return (
    <input
      ref={ref}
      id={id}
      class={styles.input}
      type="text"
      autocomplete="off"
      spellcheck={false}
      defaultValue={value}
      onChange={(e) => {
        const input = e.currentTarget;
        const next = input.value;
        input.value = value;
        if (next !== value) onCommit(next);
      }}
    />
  );
}

function ChecksCard({ d, state, store }: { readonly d: Derived; readonly state: MenuState; readonly store: MenuStore }) {
  const copy = (): void => {
    const parts: string[] = [];
    if (d.config !== null) parts.push(`# config.yml\n${d.config}\n`);
    if (d.lang !== null) parts.push(`# lang.yml\n${d.lang}\n`);
    if (parts.length === 0) {
      store.say({ kind: 'warn', text: 'Rien à copier : ce menu garde sa forme et son titre par défaut.' });
      return;
    }
    const text = parts.join('\n');
    if (!('clipboard' in navigator)) {
      store.say({ kind: 'error', text: 'Copie impossible : ce navigateur ne donne pas accès au presse-papiers. Sélectionnez le texte et copiez-le.' });
      return;
    }
    copyText(text).then(
      () => {
        const which = [d.config !== null ? 'config.yml' : null, d.lang !== null ? 'lang.yml' : null].filter((f) => f !== null).join(' et de ');
        store.say({ kind: 'ok', text: `Copié : les lignes de ${which}.` });
      },
      (e: unknown) => { store.say({ kind: 'error', text: 'Copie refusée par le navigateur : ' + (e instanceof Error ? e.message : String(e)) + '. Sélectionnez le texte et copiez-le.' }); },
    );
  };
  const save = (f: 'config' | 'lang'): void => {
    const doc = state.docs[f];
    if (!doc) return;
    download(new TextEncoder().encode(doc.text), doc.name, 'text/yaml');
    store.say({ kind: 'ok', text: `${doc.name} téléchargé : remplacez le fichier du dossier par celui-ci.` });
  };
  return (
    <section class={styles.card} aria-labelledby="m-h-checks">
      <h2 id="m-h-checks" class={styles.h2}>Vérifications</h2>
      <ul id="m-checks" class={styles.checks}>
        {d.checks.map((c, i) => <li key={i} data-tone={c.tone}>{c.text}</li>)}
      </ul>
      <h2 class={styles.h2}>Ce qui sera écrit</h2>
      <p class={styles.caption}>config.yml</p>
      <pre id="m-out-config" class={styles.pre}>{d.configShown}</pre>
      <p class={styles.caption}>lang.yml</p>
      <pre id="m-out-lang" class={styles.pre}>{d.langShown}</pre>
      <div class={styles.row}>
        <button type="button" class={styles.btn} onClick={copy}>Copier</button>
        <button type="button" class={styles.btn} disabled={state.docs.config === null} onClick={() => { save('config'); }}>Télécharger config.yml</button>
        <button type="button" class={styles.btn} disabled={state.docs.lang === null} onClick={() => { save('lang'); }}>Télécharger lang.yml</button>
      </div>
      <p class={styles.note}>Rien n’est écrit dans le dossier : copiez les lignes ou téléchargez le fichier entier, commentaires gardés.</p>
    </section>
  );
}
