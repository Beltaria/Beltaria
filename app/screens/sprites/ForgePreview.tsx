// The forge's live preview: the current frame enlarged, the two in-game slots, and the player controls.
// The player belongs to this component (app/sprites/playback.ts): built once per set of frames, driven by
// a display-paced loop stopped on unmount. It writes its position to the store only at pause, step,
// scrub and unmount, so coming back to the screen resumes where it stood.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { rgbToHex } from '../../../src/core/colour';
import { liveFitScale } from '../../../src/rules/textures/effects';
import type { RgbaImage } from '../../../src/rules/textures/strip';
import { animationFrames, ForgePlayer, FrameLoop } from '../../sprites/playback';
import { cx } from './controls';
import styles from './Sprites.module.css';

/** Colour laid over the targeted pixels when "Voir masque" is on (the old page's rgba(232,121,249,0.42)). */
const MASK = { r: 232, g: 121, b: 249, a: 0.42 } as const;

/** One ImageData per frame, the mask overlay baked in, made once per result (never per display frame). */
function prepare(frames: readonly RgbaImage[], mask: Uint8Array | null): ImageData[] {
  return frames.map((f) => {
    const data = new Uint8ClampedArray(f.data);
    if (mask) {
      for (let p = 0; p < mask.length; p++) {
        if (mask[p] !== 1) continue;
        const i = p * 4;
        const ab = (data[i + 3] as number) / 255;
        const ao = MASK.a + ab * (1 - MASK.a);
        const mix = (c: number, s: number): number => (s * MASK.a + c * ab * (1 - MASK.a)) / ao;
        data[i] = mix(data[i] as number, MASK.r);
        data[i + 1] = mix(data[i + 1] as number, MASK.g);
        data[i + 2] = mix(data[i + 2] as number, MASK.b);
        data[i + 3] = ao * 255;
      }
    }
    return new ImageData(data, f.width, f.height);
  });
}

function ctx2d(c: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canevas 2D indisponible dans ce navigateur');
  ctx.imageSmoothingEnabled = false;
  return ctx;
}

interface ForgePreviewProps {
  readonly base: RgbaImage;
  readonly frames: readonly RgbaImage[];
  readonly mask: Uint8Array | null;
  readonly frameTimeTicks: number;
  readonly playing: boolean;
  readonly frame: number;
  readonly loading: boolean;
  readonly onPick: (x: number, y: number) => void;
  readonly onPlayback: (playing: boolean, frame: number) => void;
  readonly onDropFile: (file: File) => void;
}

export function ForgePreview(props: ForgePreviewProps) {
  const { base, frames, mask, frameTimeTicks } = props;
  const liveRef = useRef<HTMLCanvasElement>(null);
  const mcRef = useRef<HTMLCanvasElement>(null);
  const darkRef = useRef<HTMLCanvasElement>(null);
  const labelRef = useRef<HTMLElement>(null);
  const scrubRef = useRef<HTMLInputElement>(null);
  const playerRef = useRef<ForgePlayer<ImageData> | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [grid, setGrid] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);

  const prepared = useMemo(() => prepare(frames, mask), [frames, mask]);
  const first = prepared[0];
  const w = first?.width ?? base.width;
  const h = first?.height ?? base.height;
  const scale = liveFitScale(w, h);

  useEffect(() => {
    const live = liveRef.current, mc = mcRef.current, dark = darkRef.current, label = labelRef.current, scrub = scrubRef.current;
    if (!live || !mc || !dark || !label || !scrub || prepared.length === 0) return undefined;
    const a = ctx2d(live, w, h), b = ctx2d(mc, w, h), c = ctx2d(dark, w, h);
    const prev = playerRef.current;
    // Hot path: three blits, one prepared label, one number; nothing is allocated here.
    const player = new ForgePlayer(
      prepared,
      frameTimeTicks,
      prev ? prev.frame : latest.current.frame,
      (img, text, i) => {
        a.putImageData(img, 0, 0);
        b.clearRect(0, 0, w, h);
        b.putImageData(img, 0, 0);
        c.clearRect(0, 0, w, h);
        c.putImageData(img, 0, 0);
        label.textContent = text;
        scrub.valueAsNumber = i;
      },
      prev ? prev.playing : latest.current.playing,
    );
    playerRef.current = player;
    const loop = new FrameLoop(animationFrames, (t) => { player.onFrame(t); });
    loop.start();
    return () => { loop.stop(); };
  }, [prepared, frameTimeTicks, w, h]);

  // Leaving the screen: the position goes to the store, the next mount starts from it.
  useEffect(() => () => {
    const p = playerRef.current;
    if (p) latest.current.onPlayback(p.playing, p.frame);
  }, []);

  const step = (to: (p: ForgePlayer<ImageData>) => number): void => {
    const p = playerRef.current;
    if (!p) return;
    p.playing = false;
    p.show(to(p));
    props.onPlayback(false, p.frame);
  };
  const n = prepared.length;

  const pixelAt = (e: MouseEvent): { x: number; y: number; hex: string } | null => {
    const el = e.currentTarget as HTMLCanvasElement;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const x = Math.floor(((e.clientX - r.left) / r.width) * base.width);
    const y = Math.floor(((e.clientY - r.top) / r.height) * base.height);
    if (x < 0 || x >= base.width || y < 0 || y >= base.height) return null;
    const i = (y * base.width + x) * 4;
    if ((base.data[i + 3] as number) < 16) return null;
    return { x, y, hex: rgbToHex(base.data[i] as number, base.data[i + 1] as number, base.data[i + 2] as number) };
  };

  return (
    <>
      <div
        id="sprites-forge-drop"
        class={cx(styles.stage, dropping && styles.dropping)}
        aria-busy={props.loading}
        onDragOver={(e) => { e.preventDefault(); setDropping(true); }}
        onDragLeave={() => { setDropping(false); }}
        onDrop={(e) => {
          e.preventDefault();
          setDropping(false);
          const f = e.dataTransfer?.files[0];
          if (f) props.onDropFile(f);
        }}
      >
        <canvas
          id="sprites-forge-live"
          ref={liveRef}
          role="img"
          aria-label="Aperçu animé de l’item ; cliquez sur un pixel pour cibler ou retirer sa couleur"
          style={{
            width: `${String(w * scale)}px`,
            backgroundImage: grid && scale >= 4
              ? 'linear-gradient(to right, rgba(255,255,255,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.12) 1px, transparent 1px)'
              : 'none',
            backgroundSize: `${String(scale)}px ${String(scale)}px`,
          }}
          onMouseMove={(e) => { setHover(pixelAt(e)?.hex ?? null); }}
          onMouseLeave={() => { setHover(null); }}
          onClick={(e) => { const p = pixelAt(e); if (p) props.onPick(p.x, p.y); }}
        />
        {hover ? (
          <span id="sprites-forge-hover" class={styles.hover}>
            <span class={styles.dot} style={{ background: hover }} />
            {hover}
          </span>
        ) : null}
      </div>
      <div class={styles.actions}>
        <span class={styles.muted}>Frame : <strong id="sprites-forge-frame" ref={labelRef} /></span>
        <label class={styles.check} for="sprites-forge-grid">
          <input id="sprites-forge-grid" type="checkbox" checked={grid} onChange={(e) => { setGrid(e.currentTarget.checked); }} />
          <span>Grille</span>
        </label>
      </div>
      <div class={styles.actions}>
        <button id="sprites-forge-prev" class={styles.button} type="button" title="Frame précédente" aria-label="Frame précédente"
          onClick={() => { step((p) => (p.frame - 1 + n) % n); }}>◀</button>
        <button id="sprites-forge-play" class={styles.primary} type="button"
          onClick={() => {
            const p = playerRef.current;
            if (!p) return;
            p.playing = !p.playing;
            props.onPlayback(p.playing, p.frame);
          }}>
          {props.playing ? '⏸ Pause' : '▶ Lecture'}
        </button>
        <button id="sprites-forge-next" class={styles.button} type="button" title="Frame suivante" aria-label="Frame suivante"
          onClick={() => { step((p) => (p.frame + 1) % n); }}>▶</button>
      </div>
      <input
        id="sprites-forge-scrub"
        ref={scrubRef}
        class={styles.range}
        type="range"
        min={0}
        max={Math.max(0, n - 1)}
        step={1}
        defaultValue="0"
        aria-label="Position dans l’animation"
        onInput={(e) => { const v = Number.parseInt(e.currentTarget.value, 10) || 0; step(() => Math.min(Math.max(0, v), n - 1)); }}
      />
      <p class={styles.groupLabel}>Rendu en jeu (Hotbar 1.8.9)</p>
      <div class={styles.slots}>
        <div class={styles.mcSlot} title="Aperçu dans un slot d’inventaire Minecraft 1.8.9">
          <canvas id="sprites-forge-slot" ref={mcRef} role="img" aria-label="Aperçu dans un slot d’inventaire" />
        </div>
        <div class={styles.darkSlot} title="Aperçu sur fond noir">
          <canvas id="sprites-forge-dark" ref={darkRef} role="img" aria-label="Aperçu sur fond noir" />
        </div>
      </div>
    </>
  );
}
