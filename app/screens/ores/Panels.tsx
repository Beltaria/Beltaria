// The side panels of the ore screen: what the plugin says, the ten hosts, the generation tables.
// Every text from a file is rendered as text (JSX children), never as markup.
import { useMemo } from 'preact/hooks';
import { useOres } from '../../ores/OreContext';
import { messages } from '../../ores/messages';
import { GEN_INTRO, GEN_LEGEND, generationEmpty, generationView, hostViews, HOSTS_NOTE } from '../../ores/views';
import styles from './Ores.module.css';

/** Selects line `line` (1-based) of the output area, as the old page's location buttons did. */
export function goToLine(line: number): void {
  const ta = document.getElementById('ores-out');
  if (!(ta instanceof HTMLTextAreaElement)) return;
  const lines = ta.value.split('\n');
  let start = 0;
  for (let i = 0; i < line - 1 && i < lines.length; i++) start += (lines[i] ?? '').length + 1;
  ta.focus();
  ta.setSelectionRange(start, start + (lines[line - 1] ?? '').length);
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 18;
  ta.scrollTop = Math.max(0, (line - 3) * lh);
}

export function MessagesPanel() {
  const { state } = useOres();
  const list = useMemo(() => messages(state.doc.text, state.res, state.pack, state.actionMsg), [state.doc.text, state.res, state.pack, state.actionMsg]);
  return (
    <section class={styles.panel} aria-labelledby="ores-h-msgs">
      <h2 id="ores-h-msgs"><span class={styles.step}>3</span> Ce que BeltariaContent en dit</h2>
      <ul id="ores-msgs" class={styles.notes}>
        {list.map((m, i) => (
          <li key={i} class={styles.note} data-tone={m.kind}>
            {m.title !== null ? <span>{m.title}</span> : null}
            {m.detail !== null ? <span class={styles.bc}>{m.detail}</span> : null}
            {m.line !== null ? (
              <span class={styles.ref}>
                <button type="button" class={styles.loc} onClick={() => { goToLine(m.line ?? 1); }}>{`${state.doc.fileName}:${String(m.line)}`}</button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HostsPanel() {
  const { state, store } = useOres();
  const { rows, taken } = useMemo(() => hostViews(state.doc.text, state.doc.sel, state.res, state.pack), [state.doc.text, state.doc.sel, state.res, state.pack]);
  return (
    <section class={styles.panel} aria-labelledby="ores-h-hosts">
      <div class={styles.panelHead}>
        <h2 id="ores-h-hosts"><span class={styles.step}>4</span> Les dix hôtes</h2>
        <span id="ores-host-count" class={styles.badge}>{`${String(taken)} / 10 pris`}</span>
      </div>
      <div id="ores-hosts" class={styles.hosts}>
        {rows.map((h) => (
          <div key={h.id} class={styles.host} data-host={h.id} data-used={h.takenBy !== null} data-current={h.current} data-clash={h.clash}>
            <h3>{h.id}</h3>
            <div class={styles.meta}>{h.meta}</div>
            {h.takenBy !== null ? (
              <div class={styles.meta}>pris par <button type="button" class={styles.linkish} onClick={() => { if (h.takenBy !== null) store.select(h.takenBy); }}>{h.takenBy}</button></div>
            ) : (
              <div class={styles.meta}>libre</div>
            )}
            <div class={styles.chips}>
              {h.chips.map((c) => <span key={c.text} class={styles.chip} data-tone={c.tone}>{c.text}</span>)}
            </div>
          </div>
        ))}
      </div>
      <p class={styles.muted}>{HOSTS_NOTE}</p>
    </section>
  );
}

const pct = (y: number): string => `${String((y / 256) * 100)}%`;

export function GenerationPanel() {
  const { state } = useOres();
  const sel = state.doc.sel;
  const ore = state.res && sel !== null ? (state.res.ores.find((o) => o.id === sel) ?? null) : null;
  const empty = generationEmpty(ore, sel);
  return (
    <section class={styles.panel} aria-labelledby="ores-h-gen">
      <h2 id="ores-h-gen"><span class={styles.step}>6</span> Génération</h2>
      <div id="ores-gen" class={styles.gen}>
        {empty !== null || !ore ? <p class={styles.muted}>{empty}</p> : (
          <>
            <p class={styles.muted}>{GEN_INTRO}</p>
            {generationView(ore).map((w) => (
              <div key={w.world} class={styles.worldGen}>
                <h3>{`monde ${w.world}`}</h3>
                <div class={styles.ruler} role="img" aria-label={w.rulerLabel}>
                  <span class={styles.reach} style={{ left: pct(w.stats.blocksY[0]), width: pct(w.stats.blocksY[1] + 1 - w.stats.blocksY[0]) }} />
                  <span class={styles.centre} style={{ left: pct(w.veins.minY), width: pct(w.veins.maxY + 1 - w.veins.minY) }} />
                </div>
                <div class={styles.rulerScale}><span>y 0</span><span>64</span><span>128</span><span>192</span><span>255</span></div>
                <div class={styles.hint}>{GEN_LEGEND}</div>
                <div class={styles.tableWrap}>
                  <table class={styles.genTable}>
                    <tbody>
                      {w.rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
