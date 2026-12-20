// "Vérifier" tab: a PNG and its .mcmeta read as Minecraft 1.8.9 reads them, named as BeltariaContent
// expects (replaces the old gif_to_spritesheet page's section 4). The preview player belongs to this
// component: made when the report changes, driven by one FrameLoop, stopped on unmount.
import { useEffect, useRef, useState } from 'preact/hooks';
import { CATEGORIES } from '../../../src/rules/textures/names';
import { sequenceLabel, verdictCounts, verifyPreviewScale, verifySummaryText } from '../../../src/rules/textures/validate';
import type { Level } from '../../../src/rules/textures/validate';
import { animationFrames, FrameLoop, VerifyPlayer } from '../../sprites/playback';
import { offered, takePicked } from '../../sprites/browser';
import { useSprites } from '../../sprites/SpritesContext';
import { WORDS } from '../../sprites/wording';
import { cx, FileButton, Select } from './controls';
import styles from './Sprites.module.css';

const ICON: Record<Level, string> = { error: '❌', warn: '⚠️', info: 'ℹ️', ok: '✅' };

export function VerifyPanel() {
  const { state, store } = useSprites();
  const v = state.verify;
  const [dropping, setDropping] = useState(false);
  const [playing, setPlaying] = useState(true);
  // Read by the player effect at creation, so a new report keeps the play/pause choice.
  const playingRef = useRef(true);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLParagraphElement>(null);
  const playerRef = useRef<VerifyPlayer | null>(null);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const image = v.image;
  const report = v.report;
  const sequence = report?.sequence ?? null;

  useEffect(() => {
    const canvas = canvasRef.current;
    const label = frameRef.current;
    playerRef.current = null;
    setPlayerError(null);
    if (!canvas || !label) return undefined;
    label.textContent = '';
    const ctx = canvas.getContext('2d');
    if (!ctx || !image) { ctx?.clearRect(0, 0, canvas.width, canvas.height); return undefined; }
    const side = image.width;
    canvas.width = side;
    canvas.height = sequence ? side : image.height;
    const scale = verifyPreviewScale(canvas.width, canvas.height);
    canvas.style.width = `${String(canvas.width * scale)}px`;
    canvas.style.height = `${String(canvas.height * scale)}px`;
    if (!sequence) {
      // No playable animation: the image as it is, as on the old page.
      const whole = ctx.createImageData(image.width, image.height);
      whole.data.set(image.data);
      ctx.putImageData(whole, 0, 0);
      return undefined;
    }
    const out = ctx.createImageData(side, side);
    let player: VerifyPlayer;
    try {
      player = new VerifyPlayer(sequence, report?.interpolate ?? false, image.data, side, out.data, (_buf, text) => {
        ctx.putImageData(out, 0, 0);
        label.textContent = text;
      }, playingRef.current);
    } catch (e) {
      // The report accepted a sequence the texture cannot show: say so instead of an empty canvas.
      setPlayerError('❌ ' + String(e));
      return undefined;
    }
    playerRef.current = player;
    const loop = new FrameLoop(animationFrames, (t) => { player.onFrame(t); });
    loop.start();
    return () => { loop.stop(); playerRef.current = null; };
  }, [image, sequence, report]);

  const togglePlay = (): void => {
    const next = !playing;
    playingRef.current = next;
    setPlaying(next);
    if (playerRef.current) playerRef.current.playing = next;
  };
  const step = (): void => {
    playingRef.current = false;
    setPlaying(false);
    const p = playerRef.current;
    if (p) { p.playing = false; p.advance(); }
  };

  const summary = v.message ?? (report ? verifySummaryText(verdictCounts(report.messages)) : 'En attente d’une texture.');
  const tone = summary.startsWith('❌') ? 'error' : summary.startsWith('⚠️') ? 'warn' : report ? 'ok' : 'info';

  return (
    <div class={styles.columns2}>
      <section class={styles.panel} aria-labelledby="sprites-verify-title">
        <h2 id="sprites-verify-title">Vérifier une texture animée</h2>
        <p class={styles.muted}>Une image PNG et son .mcmeta, lus comme Minecraft 1.8.9 et nommés comme BeltariaContent les attend.</p>
        <div
          id="sprites-verify-drop"
          class={cx(styles.drop, dropping && styles.dropping)}
          onDragOver={(e) => { e.preventDefault(); setDropping(true); }}
          onDragLeave={() => { setDropping(false); }}
          onDrop={(e) => {
            e.preventDefault();
            setDropping(false);
            const list = e.dataTransfer?.files;
            if (list && list.length > 0) void store.verifyFiles(Array.from(list, offered));
          }}
        >
          <p>Déposez <code>texture.png</code> + <code>texture.png.mcmeta</code>, ou :</p>
          <FileButton id="sprites-verify-file" label="Choisir les fichiers" accept=".png,.mcmeta,image/png" multiple primary
            onFiles={(input) => { void store.verifyFiles(takePicked(input)); }} />
        </div>
        <Select id="sprites-verify-category" label="Dossier BC visé (règles de nom)" value={v.cat}
          options={[{ value: '', label: 'Non précisé (texture[_<n>].png)' }, ...CATEGORIES.map((c) => ({ value: c.id, label: c.label }))]}
          onValue={(c) => { store.setVerifyCategory(c); }} />
        <p id="sprites-verify-files" class={cx(styles.muted, styles.mono)}>
          {v.files ? WORDS.verifyFiles(v.files.pngName, v.files.mcmetaName) : 'Aucun fichier.'}
        </p>
        <p id="sprites-verify-summary" class={styles.status} data-tone={tone} role="status" aria-live="polite">{summary}</p>
        <ul id="sprites-verify-report" class={styles.report}>
          {(v.message === null ? report?.messages ?? [] : []).map((m, i) => (
            <li key={i} data-level={m.level}>
              <span aria-hidden="true">{ICON[m.level]}</span>
              <span>{m.text}</span>
            </li>
          ))}
        </ul>
      </section>

      <section class={styles.panel} aria-labelledby="sprites-verify-preview-title">
        <h2 id="sprites-verify-preview-title">Aperçu au rythme du jeu</h2>
        <div class={styles.verifyStage}>
          <canvas id="sprites-verify-canvas" ref={canvasRef} width={16} height={16} aria-label="Aperçu de l’animation" />
        </div>
        <div class={styles.actions}>
          <button id="sprites-verify-play" class={styles.button} type="button" disabled={!sequence} aria-pressed={playing} onClick={togglePlay}>
            {playing ? '⏸ Pause' : '▶ Lecture'}
          </button>
          <button id="sprites-verify-step" class={styles.button} type="button" disabled={!sequence} onClick={step}>Tick suivant ▶</button>
        </div>
        <p id="sprites-verify-frame" ref={frameRef} class={styles.mono} />
        {playerError !== null ? <p id="sprites-verify-player-error" class={styles.error} role="alert">{playerError}</p> : null}
        <p id="sprites-verify-sequence" class={cx(styles.muted, styles.mono)}>{image && sequence ? sequenceLabel(sequence) : ''}</p>
        <p class={styles.muted}>
          Un tick = 50 ms, chaque frame dure son <code>time</code> (sinon <code>frametime</code>) ; avec <code>interpolate</code>, le mélange se fait comme le client 1.8.9 (couleurs mêlées, transparence de la frame courante).
        </p>
      </section>
    </div>
  );
}
