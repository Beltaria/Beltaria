// The working area of the Sons screen: listening, retouches, the entry and its checks, for the sound
// chosen in the list or imported. Pitch and volume belong to the playback only; the file never sees them.
import { useEffect, useRef, useState } from 'preact/hooks';
import { parseSeconds, peaks, SAMPLE_RATE, type Retouch } from '../../../src/rules/sounds/dsp';
import { CATEGORIES, isCategory } from '../../../src/rules/sounds/names';
import { Player } from '../../sounds/browser';
import { useSounds } from '../../sounds/SoundsContext';
import { entryCheck, heard, type SoundsState } from '../../sounds/store';
import { kb, seconds, WORDS } from '../../sounds/wording';
import styles from './Sounds.module.css';

const BARS = 64;

/** The retouch state in one line, under the retouches. */
function renderLine(s: SoundsState): { tone: 'ok' | 'warn' | 'error' | 'info'; text: string } | null {
  const r = s.render;
  if (r.status === 'same') return { tone: 'ok', text: WORDS.sameFile };
  if (r.status === 'working') return { tone: 'info', text: WORDS.converting };
  if (r.status === 'done') return { tone: 'ok', text: WORDS.converted(r.samples.length / SAMPLE_RATE, r.ogg.length) };
  if (r.status === 'refused') return { tone: 'error', text: r.problem };
  return null;
}

export function SoundEditor() {
  const { state, store } = useSounds();
  const cur = state.current;
  if (!cur) {
    return <p id="sounds-editor-empty" class={styles.muted}>{state.loadingSound ? WORDS.loadingSound(state.loadingSound) : WORDS.nothing}</p>;
  }
  const check = entryCheck(state);
  const title = check.playName ?? cur.name;
  return (
    <div id="sounds-edition" class={styles.edition}>
      {state.loadingSound ? <p class={styles.muted} style={{ flexBasis: '100%' }}>{WORDS.loadingSound(state.loadingSound)}</p> : null}
      <div class={styles.left}>
        <ListenCard title={title} />
        <RetouchCard key={state.loadId} retouch={state.retouch} onChange={(r) => { store.setRetouch(r); }} line={renderLine(state)} />
      </div>
      <div class={styles.right}>
        <FicheCard />
        <ChecksCard />
      </div>
    </div>
  );
}

function ListenCard({ title }: { readonly title: string }) {
  const { state } = useSounds();
  const samples = heard(state);
  const player = useRef<Player | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pitch, setPitch] = useState(1);
  const [volume, setVolume] = useState(1);

  // A new sound or a new retouch stops what plays: the button always plays what is shown.
  useEffect(() => {
    player.current?.stop();
    setPlaying(false);
  }, [samples]);
  useEffect(() => () => { player.current?.close(); }, []);

  const toggle = (): void => {
    if (playing) { player.current?.stop(); setPlaying(false); return; }
    if (!samples || samples.length === 0) return;
    player.current ??= new Player();
    player.current.play(samples, pitch, volume, () => { setPlaying(false); });
    setPlaying(true);
  };
  const tune = (p: number, v: number): void => { setPitch(p); setVolume(v); player.current?.tune(p, v); };

  const length = samples ? samples.length / SAMPLE_RATE : 0;
  const size = state.render.status === 'done' ? state.render.ogg.length : (state.current?.bytes ?? 0);
  const bars = samples ? peaks(samples, BARS) : [];
  const src = state.current?.source;
  return (
    <section class={styles.card} aria-labelledby="sounds-h-listen">
      <h2 id="sounds-h-listen">Écoute de <span class={styles.name}>{title}</span></h2>
      <div class={styles.actions}>
        <button id="sounds-play" type="button" class={styles.primary} aria-pressed={playing} disabled={!samples || samples.length === 0} onClick={toggle}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d={playing ? 'M6 5h12v14H6z' : 'M7 4l13 8-13 8V4z'} /></svg>
          {playing ? WORDS.stop : WORDS.play}
        </button>
        <span id="sounds-size" class={styles.mono}>{seconds(length)}, {kb(size)}</span>
      </div>
      {src ? <p class={styles.muted}>{WORDS.sourceInfo(src.format, src.channels, src.rate)}</p> : null}
      <div id="sounds-wave" class={styles.wave} role="img" aria-label={WORDS.waveLabel(length)} data-playing={playing}>
        {bars.map((p, i) => <span key={i} style={{ height: `${String(Math.max(3, Math.round(p * 100)))}%` }} />)}
      </div>
      <div class={styles.axis} aria-hidden="true"><span>0 s</span><span>{seconds(length / 2)}</span><span>{seconds(length)}</span></div>
      <div class={[styles.grid, styles.wide].join(' ')}>
        <div>
          <label class={styles.label} for="sounds-pitch">{WORDS.pitch(pitch)}</label>
          <input id="sounds-pitch" class={styles.range} type="range" min="0.5" max="2" step="0.1" value={pitch} onInput={(e) => { tune(Number(e.currentTarget.value), volume); }} />
        </div>
        <div>
          <label class={styles.label} for="sounds-volume">{WORDS.volume(volume)}</label>
          <input id="sounds-volume" class={styles.range} type="range" min="0" max="1" step="0.05" value={volume} onInput={(e) => { tune(pitch, Number(e.currentTarget.value)); }} />
        </div>
      </div>
      <p class={styles.muted}>{WORDS.listenNote}</p>
    </section>
  );
}

/** Seconds as typed: a refused value stays in the field, the store says why. */
function SecondsField({ id, label, value, onCommit }: { readonly id: string; readonly label: string; readonly value: number; readonly onCommit: (v: number) => void }) {
  const [text, setText] = useState(Number.isFinite(value) ? String(value).replace('.', ',') : '');
  return (
    <div>
      <label class={styles.label} for={id}>{label}</label>
      <input
        id={id}
        class={styles.input}
        type="text"
        inputMode="decimal"
        autocomplete="off"
        value={text}
        onInput={(e) => { setText(e.currentTarget.value); }}
        onChange={(e) => { onCommit(parseSeconds(e.currentTarget.value)); }}
      />
    </div>
  );
}

function RetouchCard({ retouch, onChange, line }: { readonly retouch: Retouch; readonly onChange: (r: Partial<Retouch>) => void; readonly line: ReturnType<typeof renderLine> }) {
  return (
    <section class={styles.card} aria-labelledby="sounds-h-retouch">
      <h2 id="sounds-h-retouch">{WORDS.retouchTitle}</h2>
      <div class={styles.grid}>
        <SecondsField id="sounds-trim-start" label={WORDS.trimStart} value={retouch.trimStart} onCommit={(v) => { onChange({ trimStart: v }); }} />
        <SecondsField id="sounds-trim-end" label={WORDS.trimEnd} value={retouch.trimEnd} onCommit={(v) => { onChange({ trimEnd: v }); }} />
        <SecondsField id="sounds-fade" label={WORDS.fade} value={retouch.fadeOut} onCommit={(v) => { onChange({ fadeOut: v }); }} />
      </div>
      <div class={styles.checks}>
        <label class={styles.check}><input id="sounds-silence" type="checkbox" checked={retouch.removeSilence} onChange={(e) => { onChange({ removeSilence: e.currentTarget.checked }); }} /> {WORDS.removeSilence}</label>
        <label class={styles.check}><input id="sounds-normalise" type="checkbox" checked={retouch.normalise} onChange={(e) => { onChange({ normalise: e.currentTarget.checked }); }} /> {WORDS.normalise}</label>
      </div>
      <p class={styles.muted}>{WORDS.normaliseNote}</p>
      {line ? <p id="sounds-render" class={styles.line} data-tone={line.tone}>{line.text}</p> : null}
    </section>
  );
}

function FicheCard() {
  const { state, store } = useSounds();
  const check = entryCheck(state);
  return (
    <section class={styles.card} aria-labelledby="sounds-h-fiche">
      <h2 id="sounds-h-fiche">{WORDS.ficheTitle}</h2>
      <div class={styles.grid}>
        <div>
          <label class={styles.label} for="sounds-folder">{WORDS.folder}</label>
          <input id="sounds-folder" class={styles.input} type="text" autocomplete="off" spellcheck={false} value={state.entry.folder} onInput={(e) => { store.setEntry({ folder: e.currentTarget.value }); }} />
        </div>
        <div>
          <label class={styles.label} for="sounds-file">{WORDS.file}</label>
          <input id="sounds-file" class={styles.input} type="text" autocomplete="off" spellcheck={false} value={state.entry.file} onInput={(e) => { store.setEntry({ file: e.currentTarget.value }); }} />
        </div>
      </div>
      <div>
        <label class={styles.label} for="sounds-category">{WORDS.category}</label>
        <select id="sounds-category" class={styles.input} value={state.entry.category} onChange={(e) => { const v = e.currentTarget.value; if (isCategory(v)) store.setCategory(v); }}>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div class={styles.playRow}>
        <div>
          <div class={styles.label}>{WORDS.playName}</div>
          <div id="sounds-play-name" class={styles.mono}>{check.playName ?? '—'}</div>
        </div>
        <button id="sounds-copy-name" type="button" class={styles.button} disabled={check.playName === null} onClick={() => { if (check.playName) void store.copy(check.playName); }}>{WORDS.copy}</button>
      </div>
      <button id="sounds-download" type="button" class={styles.primary} disabled={state.render.status !== 'done'} onClick={() => { store.download(); }}>{WORDS.download}</button>
    </section>
  );
}

function ChecksCard() {
  const { state, store } = useSounds();
  const check = entryCheck(state);
  const r = state.render;
  const fileOk = r.status === 'same' || r.status === 'done';
  const setting = store.settingText();
  return (
    <section class={styles.card} aria-labelledby="sounds-h-checks">
      <h2 id="sounds-h-checks">{WORDS.checksTitle}</h2>
      <div id="sounds-checks" class={styles.checksList}>
        {fileOk ? <p class={styles.line} data-tone="ok">{WORDS.okVorbis}</p> : null}
        {fileOk ? <p class={styles.line} data-tone="ok">{WORDS.okMono}</p> : null}
        {r.status === 'working' ? <p class={styles.line} data-tone="info">{WORDS.converting}</p> : null}
        {r.status === 'refused' ? <p class={styles.line} data-tone="error">{WORDS.refused(r.problem.replace(/\.$/, ''))}</p> : null}
        {check.problems.length === 0
          ? <p class={styles.line} data-tone="ok">{WORDS.okName}</p>
          : check.problems.map((p, i) => <p key={i} class={styles.line} data-tone="error">{WORDS.refused(p)}</p>)}
        {check.replaces && check.path ? <p class={styles.line} data-tone="warn">{WORDS.replaces(check.path)}</p> : null}
      </div>
      <h2>{WORDS.written}</h2>
      <pre id="sounds-written" class={styles.pre}>{setting === null ? '—' : `pack.json\n${setting}`}</pre>
      <div class={styles.actions}>
        <button id="sounds-copy-line" type="button" class={styles.button} disabled={setting === null} onClick={() => { if (setting) void store.copy(setting); }}>{WORDS.copyLine}</button>
      </div>
    </section>
  );
}
