import { useEffect, useRef } from 'preact/hooks';
import type { Assembly } from '../../../src/rules/glyphs/assemble';
import type { RgbaImage } from '../../../src/rules/glyphs/atlas';
import { levelStyleOf } from '../../../src/rules/glyphs/level-checks';
import { iconWarnings } from '../../../src/rules/glyphs/report';
import { useGlyphs } from '../../glyphs/GlyphContext';
import { drawThumb } from '../../glyphs/preview-canvas';
import type { IconEntry, RefusedEntry, Workspace } from '../../glyphs/workspace';
import { cellsLabel, charLabel, iconDetails, notesFor, warningLine, type Line } from '../../glyphs/wording';
import styles from './Glyphs.module.css';

const byId = <T extends { readonly id: string }>(a: T, b: T): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function Notes({ lines, id }: { readonly lines: readonly Line[]; readonly id?: string }) {
  if (lines.length === 0) return null;
  return (
    <ul class={styles.notes} {...(id ? { id } : {})}>
      {lines.map((l, i) => (
        <li key={i} class={styles.note} data-tone={l.tone}>
          {l.text}
          {l.raw !== undefined && <span class={styles.raw}>{l.raw}</span>}
        </li>
      ))}
    </ul>
  );
}

function Thumb({ image }: { readonly image: RgbaImage }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) drawThumb(ref.current, image); }, [image]);
  return <canvas ref={ref} class={styles.thumb} aria-hidden="true" />;
}

/** The id field: Enter or leaving the field renames; a refused name puts the old one back. */
function IdField({ entry, rename, label }: { readonly entry: IconEntry; readonly rename: (key: number, id: string) => string | null; readonly label: string }) {
  const inputId = 'glyph-id-' + String(entry.key);
  const commit = (input: HTMLInputElement): void => {
    const value = input.value.trim();
    if (value === '' || value === entry.id) {
      input.value = entry.id;
      return;
    }
    if (rename(entry.key, value) !== null) input.value = entry.id;
  };
  return (
    <div class={styles.idField}>
      <label for={inputId} class={styles.muted}>glyphs/</label>
      <input
        id={inputId}
        key={entry.id}
        class={styles.input}
        type="text"
        spellcheck={false}
        defaultValue={entry.id}
        aria-label={label}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(e.currentTarget); } }}
        onBlur={(e) => { commit(e.currentTarget); }}
      />
    </div>
  );
}

function IconCard({ entry, result, ids, sizes }: { readonly entry: IconEntry; readonly result: Assembly | null; readonly ids: readonly string[]; readonly sizes: Uint8Array }) {
  const { store } = useGlyphs();
  const g = result?.glyphs.get(entry.id) ?? null;
  const piece = levelStyleOf(entry.id, ids);
  const analysis = entry.image ? iconWarnings(entry.image, piece !== null) : null;
  const details = g && analysis?.trim ? iconDetails(g, analysis.trim, sizes) : null;
  const lines: Line[] = [
    ...(result ? notesFor(result, entry.id) : []),
    ...(piece ? [{ tone: '' as const, text: 'Pièce du badge de niveau « ' + piece.style + ' ».' }] : []),
    ...(analysis?.warnings.map(warningLine) ?? []),
  ];
  return (
    <li class={styles.icon} data-testid="icon" data-id={entry.id} data-bad={g ? 'false' : 'true'}>
      <div class={styles.iconHead}>
        {entry.image && <Thumb image={entry.image} />}
        <IdField entry={entry} rename={(k, id) => store.rename(k, id)} label={'Identifiant de « ' + entry.origin + ' » (dossier glyphs/<id>)'} />
        <button type="button" class={styles.button} onClick={() => { store.remove(entry.key); }}>Retirer<span class="sr-only"> {entry.id}</span></button>
      </div>
      <div class={styles.chips}>
        {g ? (
          <>
            <span class={styles.chip} data-tone="ok" data-testid="char">{charLabel(g)}</span>
            <span class={styles.chip}>{cellsLabel(g.cells)}</span>
          </>
        ) : (
          <span class={styles.chip} data-tone="error" data-testid="char">laissée de côté</span>
        )}
        {entry.image && <span class={styles.chip}>{String(entry.image.width)}×{String(entry.image.height)} px</span>}
      </div>
      {details && (
        <details class={styles.details}>
          <summary>{details.summary}</summary>
          <dl class={styles.kv}>
            {details.rows.map((r) => [<dt key={r.label + 't'}>{r.label}</dt>, <dd key={r.label + 'd'}>{r.value}</dd>])}
          </dl>
        </details>
      )}
      <Notes lines={lines} />
    </li>
  );
}

function RefusedCard({ entry }: { readonly entry: RefusedEntry }) {
  const { store } = useGlyphs();
  return (
    <li class={styles.icon} data-testid="refused" data-id={entry.id} data-bad="true">
      <div class={styles.iconHead}>
        {entry.image && <Thumb image={entry.image} />}
        <IdField entry={entry} rename={(k, id) => store.renameRefused(k, id)} label={'Nouvel identifiant pour « ' + entry.origin + ' »'} />
        {entry.reason === 'duplicate' && (
          <button type="button" class={styles.button} onClick={() => { store.replaceWith(entry.key); }}>Remplacer<span class="sr-only"> {entry.id}</span></button>
        )}
        <button type="button" class={styles.button} onClick={() => { store.remove(entry.key); }}>Retirer<span class="sr-only"> {entry.id}</span></button>
      </div>
      <Notes lines={[{ tone: 'error', text: entry.message }]} />
    </li>
  );
}

/** Every loaded icon, each folder without a texture, and the icons set aside before the assembly. */
export function IconCards({ workspace, result, sizes }: { readonly workspace: Workspace; readonly result: Assembly | null; readonly sizes: Uint8Array }) {
  const entries = [...workspace.icons].sort(byId);
  const ids = [...workspace.icons.map((e) => e.id), ...workspace.folders.keys()];
  const orphans = [...workspace.folders.keys()].filter((id) => !workspace.icons.some((e) => e.id === id)).sort();
  const refused = [...workspace.refused].sort(byId);
  return (
    <section class={styles.panel} aria-labelledby="glyphs-icons-title">
      <h2 id="glyphs-icons-title">Icônes{entries.length ? ` (${String(entries.length)})` : ''}</h2>
      {entries.length === 0 && orphans.length === 0 ? (
        <p class={styles.muted}>Aucune icône chargée. Déposez des PNG ou cliquez sur « Charger un exemple ».</p>
      ) : (
        <ul id="glyphs-icon-list" class={styles.icons} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {entries.map((e) => <IconCard key={e.key} entry={e} result={result} ids={ids} sizes={sizes} />)}
          {orphans.map((id) => (
            <li key={'folder:' + id} class={styles.icon} data-testid="icon" data-id={id} data-bad="true">
              <p class="mono">glyphs/{id}/</p>
              <Notes lines={result ? notesFor(result, id) : []} />
            </li>
          ))}
        </ul>
      )}
      {refused.length > 0 && (
        <>
          <h3 id="glyphs-refused-title">Mises de côté avant l’assemblage ({String(refused.length)})</h3>
          <ul id="glyphs-refused-list" class={styles.icons} style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-labelledby="glyphs-refused-title">
            {refused.map((e) => <RefusedCard key={e.key} entry={e} />)}
          </ul>
        </>
      )}
    </section>
  );
}
