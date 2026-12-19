import { useState } from 'preact/hooks';
import type { Assembly } from '../../../src/rules/glyphs/assemble';
import { exportEntryNames } from '../../../src/rules/glyphs/report';
import { buildExportZip, EXPORT_FILE_NAME } from '../../glyphs/export';
import { useGlyphs } from '../../glyphs/GlyphContext';
import type { Workspace } from '../../glyphs/workspace';
import { charsStateLine, filesLines, reportLines } from '../../glyphs/wording';
import styles from './Glyphs.module.css';
import { Notes } from './IconCards';

/** Hands bytes to the browser as a download (a same-origin blob: URL, revoked right after). */
function download(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => { URL.revokeObjectURL(url); }, 0);
}

/** "Fichiers lus", "Assemblage prévu" with the chars.json the builder would write, and the export. */
export function Results({ workspace, result }: { readonly workspace: Workspace; readonly result: Assembly }) {
  const { store } = useGlyphs();
  const [withChars, setWithChars] = useState(true);
  const charsLine = charsStateLine(result);
  const names = exportEntryNames(result, workspace.icons.map((e) => e.id), withChars);

  const onExport = (): void => {
    try {
      download(buildExportZip(workspace, result, withChars), EXPORT_FILE_NAME);
    } catch (e) {
      store.say({ text: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  };

  return (
    <>
      <section class={styles.panel} aria-labelledby="glyphs-read-title">
        <h2 id="glyphs-read-title">Fichiers lus</h2>
        <Notes id="glyphs-files" lines={filesLines(workspace)} />
      </section>
      <section class={styles.panel} aria-labelledby="glyphs-report-title">
        <h2 id="glyphs-report-title">Assemblage prévu</h2>
        <p class={styles.muted}>Ce que BeltariaContent dirait et écrirait en assemblant le pack, calculé avec ses règles.</p>
        <Notes id="glyphs-report" lines={reportLines(result, workspace.icons.length > 0)} />
        <h3>chars.json que BeltariaContent écrirait</h3>
        <p id="glyphs-chars-state" class={styles.note} data-tone={charsLine.tone}>{charsLine.text}</p>
        <pre id="glyphs-chars-out" class={styles.snippet} tabIndex={0} aria-label="chars.json prévu">{result.charsOut ?? ''}</pre>
      </section>
      <section class={styles.panel} aria-labelledby="glyphs-export-title">
        <h2 id="glyphs-export-title">Télécharger</h2>
        <div class={styles.actions}>
          <button id="glyphs-export" type="button" class={styles.primary} disabled={names.length === 0} onClick={onExport}>
            {EXPORT_FILE_NAME} (images d’origine)
          </button>
          <label class={styles.check}>
            <input id="glyphs-with-chars" type="checkbox" checked={withChars} onChange={(e) => { setWithChars(e.currentTarget.checked); }} />
            avec le chars.json prédit
          </label>
        </div>
        <p id="glyphs-export-info" class={styles.muted}>
          {names.length
            ? String(names.filter((n) => n.endsWith('/texture.png')).length) + ' icône(s) : ' + names.join(', ') + '.'
            : 'Rien à exporter : aucune icône valide.'}
        </p>
        <p class={styles.muted}>
          Le zip contient uniquement glyphs/&lt;id&gt;/texture.png (les images telles que déposées, octet pour octet : BeltariaContent retire lui-même les marges) et, si coché, glyphs/chars.json. À décompresser dans pack-src/ du dossier BeltariaContent. Jamais de table des largeurs ni de page de police : elles sont générées à l’assemblage.
        </p>
      </section>
    </>
  );
}
