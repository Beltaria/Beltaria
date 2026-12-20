import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { slotOf } from '../../items/edits';
import { AXES, keyStep, type AxisName } from '../../items/gesture';
import { useItems } from '../../items/ItemContext';
import { buildScene } from '../../items/render/scene';
import { ItemView, type HandlePlace } from '../../items/render/view';
import { CTX_INFO, GIZMO_LABEL, GIZMO_MODES, gizmoBlocked, measureText, viewNote } from '../../items/wording';
import styles from './Items.module.css';

/** Degrees of rotation per pixel dragged along a rotate handle. */
const DEG_PER_PX = 0.5;

/**
 * The 3D preview: the canvas (orbit with the pointer or the arrows, zoom with the wheel or + / −, 0
 * recentres), the handle as three 44 px buttons over the canvas (drag, or arrows for one magnet step),
 * the handle toolbar, the real 16 px slot and the context notes. The ItemView and its render loop live
 * as long as this component: unmounting disposes them, which stops the loop.
 */
export function View3D() {
  const { state, store } = useItems();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const slotRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<ItemView | null>(null);
  const [place, setPlace] = useState<HandlePlace | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current, slot = slotRef.current;
    if (!canvas || !slot) return;
    let view: ItemView;
    try {
      view = new ItemView(canvas, slot, setPlace);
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

  const slotSettings = slotOf(state.entry, state.ctx);
  const blocked = state.selection ? gizmoBlocked(state.gizmoMode, { computed: state.computed, ctx: state.ctx, showItem: state.showItem, slot: slotSettings }) : '';
  const scene = useMemo(() => buildScene({
    ctx: state.ctx,
    build: state.computed && !state.computed.notLoaded ? state.computed.build : null,
    selection: state.selection,
    showPlayer: state.showPlayer,
    showItem: state.showItem,
    pose: state.pose,
    armor: state.armor,
    gizmoMode: state.gizmoMode,
    blocked,
  }), [state.ctx, state.computed, state.selection, state.showPlayer, state.showItem, state.pose, state.armor, state.gizmoMode, blocked]);

  useEffect(() => { viewRef.current?.setScene(scene, state.animate); }, [scene, state.animate]);
  useEffect(() => {
    viewRef.current?.setTextures({ skin: state.skin, armor1: state.armor?.layer1 ?? null, armor2: state.armor?.layer2 ?? null });
  }, [state.skin, state.armor]);

  // ---- orbit -----------------------------------------------------------------------------------
  const orbitFrom = useRef<{ id: number; x: number; y: number } | null>(null);
  const onCanvasDown = (e: PointerEvent): void => {
    if (e.currentTarget instanceof Element) e.currentTarget.setPointerCapture(e.pointerId);
    orbitFrom.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  const onCanvasMove = (e: PointerEvent): void => {
    const o = orbitFrom.current;
    if (!o || o.id !== e.pointerId) return;
    viewRef.current?.orbit((e.clientX - o.x) * -0.01, (e.clientY - o.y) * 0.01);
    orbitFrom.current = { id: o.id, x: e.clientX, y: e.clientY };
  };
  const onCanvasUp = (): void => { orbitFrom.current = null; };
  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    viewRef.current?.zoom(e.deltaY > 0 ? 1.1 : 1 / 1.1);
  };
  const onCanvasKey = (e: KeyboardEvent): void => {
    const v = viewRef.current;
    if (!v) return;
    const k = e.key;
    if (k === 'ArrowLeft') v.orbit(0.1, 0);
    else if (k === 'ArrowRight') v.orbit(-0.1, 0);
    else if (k === 'ArrowUp') v.orbit(0, 0.1);
    else if (k === 'ArrowDown') v.orbit(0, -0.1);
    else if (k === '+' || k === '=') v.zoom(1 / 1.1);
    else if (k === '-') v.zoom(1.1);
    else if (k === '0') v.resetCamera();
    else return;
    e.preventDefault();
  };

  // ---- handle ----------------------------------------------------------------------------------
  const drag = useRef<{ id: number; axis: AxisName; x: number; y: number; ux: number; uy: number; px: number; len: number } | null>(null);
  const onHandleDown = (axis: AxisName) => (e: PointerEvent): void => {
    if (!place) return;
    const k = AXES.indexOf(axis);
    const tip = place.tips[k], len = place.lengths[k];
    if (!tip || len === undefined) return;
    const dx = tip.x - place.anchor.x, dy = tip.y - place.anchor.y;
    const px = Math.hypot(dx, dy);
    if (px < 1 || !store.beginGesture()) return;
    e.preventDefault();
    if (e.currentTarget instanceof Element) e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, axis, x: e.clientX, y: e.clientY, ux: dx / px, uy: dy / px, px, len };
  };
  const onHandleMove = (e: PointerEvent): void => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const along = (e.clientX - d.x) * d.ux + (e.clientY - d.y) * d.uy;
    const mode = state.gizmoMode;
    const amount = mode === 'rotate' ? along * DEG_PER_PX : mode === 'scale' ? along / d.px : (along / d.px) * d.len;
    store.moveAlong(d.axis, amount, state.uniform, state.snap !== e.shiftKey);
  };
  const onHandleUp = (e: PointerEvent): void => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    store.endGesture();
  };
  const onHandleKey = (axis: AxisName) => (e: KeyboardEvent): void => {
    const dir = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -1 : 0;
    if (dir === 0) return;
    e.preventDefault();
    store.gestureOnce((g) => keyStep(g, axis, dir, state.uniform), false);
  };

  const m = scene.measure;
  const drawn = scene.itemMatrix !== null || scene.guiMatrix !== null;
  const why = state.selection && state.gizmoMode !== 'off' ? blocked : '';

  return (
    <div class={styles.stage}>
      <div id="bcView" class={styles.view}>
        <canvas
          ref={canvasRef}
          class={styles.canvas}
          tabIndex={0}
          role="img"
          aria-label={`Aperçu 3D, ${CTX_INFO[state.ctx].label}. Flèches : tourner la vue ; + et − : zoomer ; 0 : recentrer.`}
          onPointerDown={onCanvasDown}
          onPointerMove={onCanvasMove}
          onPointerUp={onCanvasUp}
          onPointerCancel={onCanvasUp}
          onWheel={onWheel}
          onKeyDown={onCanvasKey}
        />
        <div class={styles.hud} id="bcHud">
          <div id="bcTools" class={styles.tools} role="toolbar" aria-label="Manipulation directe dans la vue 3D">
            {GIZMO_MODES.map((mode) => {
              const g = GIZMO_LABEL[mode];
              const off = state.selection !== null && mode !== 'off' && store.blocked(mode) !== '';
              return (
                <button
                  key={mode}
                  type="button"
                  class={styles.button}
                  data-mode={mode}
                  aria-pressed={state.gizmoMode === mode}
                  title={g.title}
                  disabled={off}
                  onClick={() => { store.setGizmoMode(mode); }}
                >
                  {g.text}{g.key && <kbd>{g.key}</kbd>}
                </button>
              );
            })}
            <button type="button" id="bcUndo3d" class={styles.button} title="Annuler (Ctrl+Z)" aria-label="Annuler" disabled={state.history.undo.length === 0} onClick={() => { store.undo(); }}>↶</button>
            <button type="button" id="bcRedo3d" class={styles.button} title="Rétablir (Ctrl+Y)" aria-label="Rétablir" disabled={state.history.redo.length === 0} onClick={() => { store.redo(); }}>↷</button>
            <label class={styles.check} title="Aimantation : translation 0,25, rotation 15°, échelle 0,05 (Maj inverse pendant le geste)">
              <input type="checkbox" id="bcSnap" checked={state.snap} onChange={(e) => { store.setSnap(e.currentTarget.checked); }} /> Aimant
            </label>
          </div>
          <p id="bcGizmoWhy" class={styles.label}>{why}</p>
          <p id="bcViewLabel" class={[styles.label, styles.ctxLabel].join(' ')}>{state.selection ? CTX_INFO[state.ctx].label : ''}</p>
          <p id="bcFitInfo" class={styles.label}>{state.ctx === 'gui' && m ? measureText(m.w, m.h, m.cx, m.cy, m.fit) : ''}</p>
        </div>
        {place && scene.gizmo && AXES.map((axis, k) => {
          const tip = place.tips[k];
          if (!tip) return null;
          return (
            <button
              key={axis}
              type="button"
              class={styles.handle}
              data-axis={axis}
              style={{ left: `${String(tip.x)}px`, top: `${String(tip.y)}px` }}
              aria-label={`Poignée ${axis} (${GIZMO_LABEL[state.gizmoMode].text}) : glisser, ou flèches pour un pas aimanté`}
              onPointerDown={onHandleDown(axis)}
              onPointerMove={onHandleMove}
              onPointerUp={onHandleUp}
              onPointerCancel={onHandleUp}
              onKeyDown={onHandleKey(axis)}
            >
              {axis}
            </button>
          );
        })}
        <div class={styles.slot}>
          <canvas ref={slotRef} id="bcSlot16" width={16} height={16} aria-label="Case d’inventaire à 16 pixels" />
          <span>case à 16 px</span>
        </div>
      </div>
      {failure !== null && <p role="alert" class={styles.msg} data-tone="err">{failure}</p>}
      <p id="bcViewNote" class={styles.note}>{viewNote(state.ctx, scene.support, state.selection !== null, drawn, m !== null && m.fit !== null)}</p>
    </div>
  );
}
