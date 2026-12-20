import { useEffect, useRef, useState } from 'preact/hooks';
import { useItems } from '../../items/ItemContext';
import { VoxelView, type VoxelOptions } from '../../items/render/voxel-view';
import { FilePick } from './FilePick';
import styles from './Items.module.css';

/**
 * The relief viewer: a PNG (single item or vertical strip of frames) or a sequence of PNGs, one cube
 * per opaque pixel. The VoxelView and its loop live as long as this component.
 */
export function VoxelPanel() {
  const { state, store } = useItems();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<VoxelView | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [shown, setShown] = useState(0);
  const [o, setO] = useState<VoxelOptions>({ autoplay: true, speed: 400, thickness: 1, spin: true, inGame: false, frame: 0 });
  const count = state.voxel?.frames.length ?? 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let view: VoxelView;
    try {
      view = new VoxelView(canvas, setShown);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
      return;
    }
    viewRef.current = view;
    return () => {
      viewRef.current = null;
      view.dispose();
    };
  }, []);
  useEffect(() => { viewRef.current?.setSet(state.voxel); }, [state.voxel]);
  useEffect(() => { viewRef.current?.setOptions(o); }, [o]);

  const patch = (p: Partial<VoxelOptions>): void => { setO((prev) => ({ ...prev, ...p })); };
  const onKey = (e: KeyboardEvent): void => {
    const v = viewRef.current;
    if (!v) return;
    if (e.key === 'ArrowLeft') v.orbit(0.1, 0);
    else if (e.key === 'ArrowRight') v.orbit(-0.1, 0);
    else if (e.key === 'ArrowUp') v.orbit(0, 0.1);
    else if (e.key === 'ArrowDown') v.orbit(0, -0.1);
    else if (e.key === '+' || e.key === '=') v.zoom(1 / 1.1);
    else if (e.key === '-') v.zoom(1.1);
    else if (e.key === '0') v.resetCamera();
    else return;
    e.preventDefault();
  };
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  return (
    <div class={styles.layout}>
      <div class={styles.side}>
        <section class={styles.panel} aria-labelledby="voxel-texture">
          <h2 id="voxel-texture" class={styles.groupLabel}>Texture de l’item</h2>
          <FilePick id="itemUpload" label="Choisir un ou plusieurs PNG" accept="image/png" multiple primary onPick={(files) => { void store.loadVoxel(files); }} />
          <p id="statusText" class={styles.muted} role="status">{state.voxel?.info ?? 'Aucun item chargé.'}</p>
          {state.voxelMsg && <p class={styles.msg} data-tone={state.voxelMsg.tone}>{state.voxelMsg.text}</p>}
        </section>
        <section class={styles.panel} aria-labelledby="voxel-animation">
          <h2 id="voxel-animation" class={styles.groupLabel}>Animation</h2>
          <label class={styles.check} for="autoPlay">
            <input type="checkbox" id="autoPlay" checked={o.autoplay} onChange={(e) => { patch({ autoplay: e.currentTarget.checked, frame: shown }); }} />
            <span>Lecture automatique (boucle)</span>
          </label>
          <label class={styles.field} for="speedSlider">
            <span>Vitesse (timer) : <span id="speedValue">{o.speed}</span> ms</span>
            <input type="range" id="speedSlider" min="50" max="2000" step="50" value={String(o.speed)} onInput={(e) => { patch({ speed: Number(e.currentTarget.value) }); }} />
          </label>
          <label class={styles.field} for="frameSlider">
            <span>Frame manuelle : <span id="frameCounter">{count ? `${String(shown + 1)}/${String(count)}` : '1/1'}</span></span>
            <input
              type="range"
              id="frameSlider"
              min="0"
              max={String(Math.max(0, count - 1))}
              value={String(shown)}
              disabled={o.autoplay || count < 2}
              onInput={(e) => { patch({ frame: Number(e.currentTarget.value) }); }}
            />
          </label>
        </section>
        <section class={styles.panel} aria-labelledby="voxel-mode">
          <h2 id="voxel-mode" class={styles.groupLabel}>Mode de vue</h2>
          <label class={styles.check} for="inGameMode">
            <input type="checkbox" id="inGameMode" checked={o.inGame} onChange={(e) => { patch({ inGame: e.currentTarget.checked }); }} />
            <span>Rendu in-game 1.8 (vue FPS)</span>
          </label>
          <label class={styles.check} for="autoRotate">
            <input type="checkbox" id="autoRotate" checked={o.spin} onChange={(e) => { patch({ spin: e.currentTarget.checked }); }} />
            <span>Rotation automatique</span>
          </label>
          <label class={styles.field} for="thicknessSlider">
            <span>Épaisseur de l’objet (Z)</span>
            <input type="range" id="thicknessSlider" min="0.2" max="3" step="0.2" value={String(o.thickness)} onInput={(e) => { patch({ thickness: Number(e.currentTarget.value) }); }} />
          </label>
        </section>
      </div>
      <div class={styles.stage}>
        <div class={styles.view} data-voxel="true">
          <canvas
            ref={canvasRef}
            id="voxelCanvas"
            class={styles.canvas}
            tabIndex={0}
            role="img"
            aria-label="Texture en relief. Flèches : tourner la vue ; + et − : zoomer ; 0 : recentrer."
            onKeyDown={onKey}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || d.id !== e.pointerId) return;
              viewRef.current?.orbit((e.clientX - d.x) * -0.01, (e.clientY - d.y) * 0.01);
              drag.current = { id: d.id, x: e.clientX, y: e.clientY };
            }}
            onPointerUp={() => { drag.current = null; }}
            onPointerCancel={() => { drag.current = null; }}
            onWheel={(e) => { e.preventDefault(); viewRef.current?.zoom(e.deltaY > 0 ? 1.1 : 1 / 1.1); }}
          />
        </div>
        {failure !== null && <p role="alert" class={styles.msg} data-tone="err">{failure}</p>}
      </div>
    </div>
  );
}
