// "Pièces", "Vérifications" and "Ce qui sera écrit": the report of the rules for the set as loaded, and its
// zip, downloaded (never written into the opened folder).
import { dosTimestampFromDate } from '../../../src/core/zip-write';
import { ArmorExportError, iconLine, otherSetsText, PIECE_LABELS, PIECES } from '../../../src/rules/armor/armor-set';
import { PageZipError, pageZip } from '../../../src/rules/textures/zip';
import { useArmor } from '../../armor/ArmorContext';
import { downloadZip } from '../../armor/download';
import { exportEntriesOf, type SetView } from '../../armor/view';
import { LEVEL_ICON, WRITTEN_NONE, WRITTEN_NOTE } from '../../armor/wording';
import styles from './Armor.module.css';

export function PiecesList({ view }: { readonly view: SetView }) {
  if (!view.report) return <p class={styles.muted}>Aucun set chargé.</p>;
  const icons = view.report.icons;
  return (
    <ul id="setIcons" class={styles.pieces} aria-label="Icônes des pièces">
      {PIECES.map((piece) => (
        <li key={piece} data-piece={piece} data-state={icons[piece] ? 'present' : 'missing'}>
          <span class={styles.pieceName}>{PIECE_LABELS[piece]}</span>
          <span>{iconLine(view.setId, piece, icons[piece])}</span>
        </li>
      ))}
    </ul>
  );
}

export function ChecksList({ view, otherSets }: { readonly view: SetView; readonly otherSets: readonly string[] }) {
  const other = view.report ? otherSetsText(otherSets) : null;
  return (
    <>
      <p id="setSummary" class={styles.status} role="status" aria-live="polite" data-state={view.summary.state ?? undefined}>{view.summary.text}</p>
      <ul id="setReport" class={styles.report}>
        {view.report?.messages.map((m, i) => (
          <li key={String(i) + m.code} data-level={m.level}>{LEVEL_ICON[m.level] + ' ' + m.text}</li>
        ))}
        {other !== null && <li data-level="info">{LEVEL_ICON.info + ' ' + other}</li>}
      </ul>
    </>
  );
}

export function WrittenList({ view }: { readonly view: SetView }) {
  const { state, store } = useArmor();
  const exportSet = (): void => {
    try {
      const bytes = pageZip(exportEntriesOf(state.set), dosTimestampFromDate(new Date()));
      downloadZip(view.zipName, bytes);
    } catch (e) {
      // The rules' refusals are said in the summary; anything else is a bug and goes up.
      if (!(e instanceof ArmorExportError || e instanceof PageZipError)) throw e;
      store.sayExportError('❌ ' + e.message);
    }
  };
  return (
    <>
      {view.written ? (
        <ul id="armor-written" class={styles.written}>
          {view.written.map((name) => <li key={name}><code>{name}</code></li>)}
        </ul>
      ) : <p class={styles.muted}>{WRITTEN_NONE}</p>}
      <button id="exportSet" type="button" class={styles.primary} disabled={view.written === null} onClick={exportSet}>{view.exportLabel}</button>
      <p class={styles.muted}>{WRITTEN_NOTE}</p>
    </>
  );
}
