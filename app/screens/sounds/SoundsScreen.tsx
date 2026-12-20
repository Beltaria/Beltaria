import { useEffect, useState } from 'preact/hooks';
import type { ListedSound } from '../../../src/rules/sounds/pack';
import { usePack } from '../../pack/PackContext';
import type { Route } from '../../routes';
import { useSounds } from '../../sounds/SoundsContext';
import type { SoundsState } from '../../sounds/store';
import { channels, hertz, seconds, WORDS } from '../../sounds/wording';
import { offered, takePicked } from '../../sprites/browser';
import screen from '../Screen.module.css';
import { SoundEditor } from './SoundEditor';
import styles from './Sounds.module.css';

const ACCEPT = '.ogg,.mp3,.wav,audio/ogg,audio/mpeg,audio/wav,audio/x-wav';

function packLine(s: SoundsState): string | null {
  const r = s.packRead;
  if (!r) return null;
  if (r.status === 'reading') return WORDS.reading(r.name);
  if (r.status === 'failed') return WORDS.readFailed(r.name, r.error ?? '');
  return WORDS.readDone(r.name);
}

/** "Sons": the pack's sounds, an import converted to Ogg Vorbis mono, listening, retouches and the entry. */
export function SoundsScreen({ route }: { readonly route: Route }) {
  const { state, store } = useSounds();
  const pack = usePack();

  // The opened folder is read with no extra step, once per folder (a later mount keeps what was read:
  // only "Relire le dossier" reads it again); closing it takes its sounds away.
  const packState = pack.state;
  useEffect(() => {
    if (packState.status === 'open') void store.loadPack(packState.source);
    else if (packState.status === 'empty' || packState.status === 'reopen' || packState.status === 'unreachable') store.closePack();
  }, [packState, store]);

  const [dragging, setDragging] = useState(false);
  const [several, setSeveral] = useState(false);
  const take = (files: readonly File[]): void => {
    const [first] = files;
    setSeveral(files.length > 1);
    if (first) void store.importFile(offered(first));
  };
  const onDrop = (e: DragEvent): void => {
    e.preventDefault();
    setDragging(false);
    take([...(e.dataTransfer?.files ?? [])]);
  };

  const packOpen = packState.status === 'open' ? packState : null;
  const sounds = state.listing?.sounds ?? [];
  const line = packLine(state);

  return (
    <div
      class={screen.screen}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (!e.relatedTarget) setDragging(false); }}
      onDrop={onDrop}
    >
      <div class={styles.head}>
        <div class={styles.headText}>
          <h1 class={screen.title} tabIndex={-1}>{route.label}</h1>
          <p class={screen.lead}>{state.listing ? WORDS.lead(sounds.length) : WORDS.leadNoFolder}</p>
        </div>
        <div class={styles.fileControl}>
          <input
            id="sounds-pick"
            class="sr-only"
            type="file"
            accept={ACCEPT}
            onChange={(e) => {
              const [f] = takePicked(e.currentTarget);
              setSeveral(false);
              if (f) void store.importFile(f);
            }}
          />
          <label for="sounds-pick" class={styles.primary}>{WORDS.importButton}</label>
        </div>
      </div>

      <div id="sounds-drop" class={styles.drop} data-dragging={dragging}>
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5M4 20h16" /></svg>
        <span>{WORDS.drop}</span>
        {several ? <span class={styles.muted}>{WORDS.oneAtATime}</span> : null}
      </div>

      {packOpen ? (
        <div class={styles.actions}>
          <p id="sounds-pack-read" class={styles.muted}>{line}</p>
          {state.packRead?.status !== 'reading' && (
            <button type="button" class={styles.button} onClick={() => { void store.loadPack(packOpen.source, true); }}>{WORDS.reread}</button>
          )}
        </div>
      ) : (
        <p class={styles.muted}>{WORDS.noFolder}</p>
      )}

      {state.message ? (
        <p id="sounds-message" class={styles.status} role="status" aria-live="polite" data-tone={state.message.tone}>{state.message.text}</p>
      ) : (
        <p id="sounds-message" class="sr-only" role="status" aria-live="polite" />
      )}

      {state.listing && state.listing.problems.length > 0 ? (
        <section class={styles.card} aria-labelledby="sounds-h-pack-problems">
          <h2 id="sounds-h-pack-problems">{WORDS.packProblems}</h2>
          <ul class={styles.list}>{state.listing.problems.map((p, i) => <li key={i} class={styles.line} data-tone="error">{p}</li>)}</ul>
        </section>
      ) : null}

      {state.listing && state.listing.warnings.length > 0 ? (
        <section class={styles.card} aria-labelledby="sounds-h-pack-warnings">
          <h2 id="sounds-h-pack-warnings">{WORDS.packWarnings}</h2>
          <ul class={styles.list}>{state.listing.warnings.map((p, i) => <li key={i} class={styles.line} data-tone="warn">{p}</li>)}</ul>
        </section>
      ) : null}

      {state.listing ? (
        sounds.length === 0 ? <p class={styles.muted}>{WORDS.noSounds}</p> : (
          <div class={styles.tableWrap}>
            <table id="sounds-table" class={styles.table}>
              <caption class="sr-only">{WORDS.tableCaption}</caption>
              <thead>
                <tr>
                  {WORDS.columns.map((c, i) => <th key={c} scope="col" style={{ width: ['26%', '26%', '10%', '10%', '12%', '16%'][i] }}>{c}</th>)}
                </tr>
              </thead>
              <tbody>{sounds.map((s) => <SoundRow key={s.path} sound={s} selected={state.selected === s.path} onPick={() => { void store.select(s.path); }} />)}</tbody>
            </table>
          </div>
        )
      ) : null}

      <SoundEditor />
    </div>
  );
}

function SoundRow({ sound, selected, onPick }: { readonly sound: ListedSound; readonly selected: boolean; readonly onPick: () => void }) {
  const bad = sound.problems.length > 0;
  const info = sound.info;
  return (
    <>
      <tr data-selected={selected} class={bad ? styles.withProblems : undefined} data-path={sound.path}>
        <td>
          <button type="button" class={styles.rowButton} aria-pressed={selected} onClick={onPick}>{sound.playName ?? sound.path}</button>
        </td>
        <td>sounds/{sound.path}</td>
        <td>{seconds(info?.seconds ?? null)}</td>
        <td>{info ? channels(info.channels) : '—'}</td>
        <td>{info ? hertz(info.rate) : '—'}</td>
        <td>{sound.category}</td>
      </tr>
      {bad ? (
        <tr data-selected={selected}>
          <td class={styles.problems} colSpan={6}>{WORDS.refused(sound.problems.join(' ; '))}</td>
        </tr>
      ) : null}
    </>
  );
}
