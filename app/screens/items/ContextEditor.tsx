import { CONTEXTS, type Context, type Transform } from '../../../src/rules/items/constants';
import { EDIT_LIMITS, outOfLimits, readNum, round4, shiftLimits, turnText } from '../../../src/rules/items/editor-state';
import { identityT } from '../../../src/rules/items/vanilla';
import { hasOwn, slotOf } from '../../items/edits';
import { useItems } from '../../items/ItemContext';
import { blockedReasons, COMP_LABEL, CTX_INFO, type SlotComp } from '../../items/wording';
import styles from './Items.module.css';

interface Lim {
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** The bounds are the plugin's: a typed value beyond them is shown refused. */
  readonly bc: boolean;
}

const XYZ = ['X', 'Y', 'Z'] as const;

/**
 * One "axis | slider | field" line. The slider spans exactly the plugin's bounds (it cannot produce a
 * refused value); the field takes anything, and a value beyond the bounds is marked refused, never clamped.
 */
function AxisLine({ id, axis, lim, value, disabled, onSlide, onType }: {
  readonly id: string;
  readonly axis: string;
  readonly lim: Lim;
  readonly value: number;
  readonly disabled: boolean;
  readonly onSlide: (v: number, live: boolean) => void;
  readonly onType: (text: string) => void;
}) {
  const bad = lim.bc && outOfLimits(lim, value);
  const name = id.replace(/^bc-/, '').replace(/-(\d)$/, (_m, i: string) => ' ' + (XYZ[Number(i)] ?? i));
  return (
    <div class={styles.axis}>
      <span aria-hidden="true">{axis}</span>
      <input
        type="range"
        id={`${id}-r`}
        min={String(lim.min)}
        max={String(lim.max)}
        step={String(lim.step)}
        value={String(value)}
        disabled={disabled}
        aria-label={`${name} : curseur`}
        onInput={(e) => { onSlide(round4(Number(e.currentTarget.value)), true); }}
        onChange={(e) => { onSlide(round4(Number(e.currentTarget.value)), false); }}
      />
      <input
        type="text"
        inputMode="decimal"
        id={id}
        class={styles.num}
        value={String(round4(value))}
        disabled={disabled}
        aria-label={name}
        data-bad={bad ? 'true' : 'false'}
        title={bad ? `Hors des limites de BeltariaContent [${String(lim.min)} ; ${String(lim.max)}] : refusé (voir les messages)` : ''}
        onChange={(e) => { onType(e.currentTarget.value); }}
      />
    </div>
  );
}

/** The context tabs (WAI-ARIA tabs: arrows, Home and End move between them). */
export function ContextTabs() {
  const { state, store } = useItems();
  const onKeyDown = (e: KeyboardEvent): void => {
    const i = CONTEXTS.indexOf(state.ctx);
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % CONTEXTS.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + CONTEXTS.length) % CONTEXTS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = CONTEXTS.length - 1;
    const target = CONTEXTS[next];
    if (!target) return;
    e.preventDefault();
    store.setCtx(target);
    document.getElementById(`bc-tab-${target}`)?.focus();
  };
  return (
    <div id="bcTabs" class={styles.tabs} role="tablist" aria-label="Contexte d’affichage" onKeyDown={onKeyDown}>
      {CONTEXTS.map((c) => (
        <button
          key={c}
          id={`bc-tab-${c}`}
          type="button"
          role="tab"
          class={styles.tab}
          data-ctx={c}
          aria-selected={state.ctx === c}
          aria-controls="bcCtxEditor"
          tabIndex={state.ctx === c ? 0 : -1}
          title={CTX_INFO[c].label}
          onClick={() => { store.setCtx(c); }}
        >
          {CTX_INFO[c].tab}
        </button>
      ))}
    </div>
  );
}

/** The settings of the current context: one row per component, with the plugin's exclusions. */
export function ContextEditor() {
  const { state, store } = useItems();
  const c = state.computed;
  const sel = state.selection;
  if (!sel || !c) return <div id="bcCtxEditor" role="tabpanel" aria-labelledby={`bc-tab-${state.ctx}`} />;
  const r = c.build;
  const ctx: Context = state.ctx;
  const unavailable = !r.entry || r.flat || !r.model;
  const disabled = r.flat;
  const head = unavailable ? (
    <p class={styles.muted}>{r.flat ? 'Placements vanilla, rien à régler : une texture plate garde le modèle vanilla de sa matière.' : 'Réglages indisponibles : corriger d’abord les refus ci-dessous.'}</p>
  ) : null;
  if (unavailable && (!r.flat || !r.entry)) {
    return <div id="bcCtxEditor" role="tabpanel" aria-labelledby={`bc-tab-${ctx}`}>{head}</div>;
  }
  const slot = slotOf(state.entry, ctx);
  const final: Transform = r.merged?.display[ctx] ?? identityT();
  const blocked = blockedReasons(slot);
  const own = Object.keys(slot).length > 0;

  const row = (comp: SlotComp, controls: (on: boolean) => preact.ComponentChildren) => {
    const on = hasOwn(slot, comp) && !(comp === 'front' && slot.front !== true);
    const why = blocked[comp];
    const off = why !== '' && !on;
    return (
      <div class={styles.row} data-comp={comp} data-blocked={off ? 'true' : 'false'} title={off ? `Indisponible : ${why}` : ''}>
        <label class={styles.check} for={`bc-on-${comp}`}>
          <input
            type="checkbox"
            id={`bc-on-${comp}`}
            checked={on}
            disabled={disabled || off}
            onChange={(e) => { store.toggleComponent(ctx, comp, e.currentTarget.checked); }}
          />
          <span>{COMP_LABEL[comp]}</span>
        </label>
        {controls(on)}
        {off && <p class={styles.why}>Exclu : {why}</p>}
      </div>
    );
  };

  const vec = (comp: 'rotation' | 'translation' | 'scale') => (on: boolean) => {
    const own3 = slot[comp];
    const vals = on && Array.isArray(own3) && own3.length === 3 ? (own3 as readonly number[]) : final[comp];
    const lim: Lim = { ...EDIT_LIMITS[comp], bc: comp !== 'rotation' };
    return (
      <div>
        {XYZ.map((a, i) => (
          <AxisLine
            key={a}
            id={`bc-${comp}-${String(i)}`}
            axis={a}
            lim={lim}
            value={vals[i] ?? 0}
            disabled={!on || disabled}
            onSlide={(v, live) => { store.setAxis(ctx, comp, i, v, live); }}
            onType={(text) => { typed(text, `${comp} ${a}`, (v) => store.setAxis(ctx, comp, i, v)); }}
          />
        ))}
      </div>
    );
  };

  const typed = (text: string, what: string, apply: (v: number) => unknown): void => {
    const v = readNum(text);
    if (v === null) store.say({ tone: 'err', text: `${what} : nombre attendu` });
    else apply(v);
  };

  const turnOn = hasOwn(slot, 'turn');
  const turnVal = slot.turn;
  const single = !turnOn || (Array.isArray(turnVal) && turnVal.length === 3 && !Array.isArray(turnVal[0]));
  const shift = state.entry.shift;
  const sh = Array.isArray(shift) ? (shift as readonly number[]) : null;
  const sLims = shiftLimits(r.model);

  return (
    <div id="bcCtxEditor" role="tabpanel" aria-labelledby={`bc-tab-${ctx}`}>
      {head}
      <div class={styles.ctxHead}>
        <code>"{ctx}"</code>
        <span class={styles.badge} data-own={own ? 'true' : 'false'}>
          {own ? 'réglé dans pack.json' : sel.category === 'ores' ? 'non réglé : vue de la pierre' : 'non réglé : model.json seul'}
        </span>
      </div>
      {row('rotation', vec('rotation'))}
      {row('front', () => null)}
      {row('translation', vec('translation'))}
      {row('scale', vec('scale'))}
      <label class={styles.check} for="bcUniform">
        <input type="checkbox" id="bcUniform" checked={state.uniform} onChange={(e) => { store.setUniform(e.currentTarget.checked); }} />
        <span>échelle uniforme (X = Y = Z), curseurs et poignée</span>
      </label>
      {row('fit', (on) => (
        <AxisLine
          id="bc-fit"
          axis="px"
          lim={{ ...EDIT_LIMITS.fit, bc: true }}
          value={on && typeof slot.fit === 'number' ? slot.fit : 16}
          disabled={!on || disabled}
          onSlide={(v, live) => { store.setComponent(ctx, 'fit', v, live); }}
          onType={(text) => { typed(text, 'fit', (v) => store.setComponent(ctx, 'fit', v)); }}
        />
      ))}
      {row('turn', (on) => (
        <div>
          <input
            type="text"
            id="bc-turn"
            class={styles.text}
            aria-label="turn"
            placeholder="0, 0, -45 ; 0, 90, 0"
            value={on ? turnText(turnVal) : '0, 0, -45'}
            disabled={!on || disabled}
            onChange={(e) => { store.setTurnText(ctx, e.currentTarget.value); }}
          />
          {XYZ.map((a, i) => {
            const vals = on && single && Array.isArray(turnVal) ? (turnVal as readonly number[]) : [0, 0, 0];
            return (
              <AxisLine
                key={a}
                id={`bc-turn-${String(i)}`}
                axis={a}
                lim={{ ...EDIT_LIMITS.turn, bc: false }}
                value={vals[i] ?? 0}
                disabled={!on || disabled || !single}
                onSlide={(v, live) => { store.setAxis(ctx, 'turn', i, v, live); }}
                onType={(text) => { typed(text, `turn ${a}`, (v) => store.setAxis(ctx, 'turn', i, v)); }}
              />
            );
          })}
          {on && !single && <p class={styles.why}>Liste de pivots : modifier le texte (un curseur par triplet unique seulement).</p>}
        </div>
      ))}
      <h3 class={styles.groupLabel}>Géométrie de l’entrée</h3>
      <div class={styles.row} id="bcShift">
        <label class={styles.check} for="bc-on-shift">
          <input type="checkbox" id="bc-on-shift" checked={sh !== null} disabled={disabled} onChange={(e) => { store.toggleShift(e.currentTarget.checked); }} />
          <span>shift (1/16 bloc ; curseurs : éléments dans [-16 ; 32])</span>
        </label>
        {XYZ.map((a, i) => (
          <AxisLine
            key={a}
            id={`bc-shift-${String(i)}`}
            axis={a}
            lim={sLims[i] ?? { min: -16, max: 16, step: 0.05, bc: false }}
            value={sh?.[i] ?? 0}
            disabled={sh === null || disabled}
            onSlide={(v, live) => { store.setShiftAxis(i, v, live); }}
            onType={(text) => { typed(text, `shift ${a}`, (v) => store.setShiftAxis(i, v)); }}
          />
        ))}
      </div>
    </div>
  );
}
