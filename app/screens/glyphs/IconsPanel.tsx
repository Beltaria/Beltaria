import { useEffect, useMemo, useState } from 'preact/hooks';
import { assemble, type Assembly } from '../../../src/rules/glyphs/assemble';
import { selectSubject, subjects } from '../../../src/rules/glyphs/report';
import { encodePng } from '../../glyphs/png-encode';
import { DEMO_STATUS, demoImages } from '../../glyphs/demo';
import { droppedFiles, takePicked } from '../../glyphs/dom-files';
import { FontRenderer, fontOf } from '../../glyphs/font-renderer';
import { useGlyphs } from '../../glyphs/GlyphContext';
import type { PackRead } from '../../glyphs/store';
import type { Forced, OfferedFile } from '../../glyphs/loader';
import { webCharWidth } from '../../glyphs/preview-canvas';
import { assembleInput, type Workspace } from '../../glyphs/workspace';
import { FONT_BUILDER_NOTE } from '../../glyphs/wording';
import { usePack } from '../../pack/PackContext';
import styles from './Glyphs.module.css';
import { IconCards } from './IconCards';
import { Preview } from './Preview';
import { Results } from './Results';

/** The assembly as the pack builder would do it, or why it could not run. */
export type AssemblyView = { readonly result: Assembly; readonly error: null } | { readonly result: null; readonly error: string };

function assembleView(ws: Workspace): AssemblyView {
  try {
    return { result: assemble(assembleInput(ws)), error: null };
  } catch (e) {
    return { result: null, error: 'Assemblage impossible : ' + (e instanceof Error ? e.message : String(e)) };
  }
}

/** The "Icônes" tab: load, check, preview, use and export icons. */
export function IconsPanel({ onShowRanks }: { readonly onShowRanks: () => void }) {
  const { state, store } = useGlyphs();
  const pack = usePack();
  const ws = state.workspace;
  const view = useMemo(() => assembleView(ws), [ws]);
  const font = useMemo(() => {
    const base = fontOf(view.result?.atlas ?? null);
    return new FontRenderer({ ...base, ascii: ws.ascii, webCharWidth });
  }, [view, ws.ascii]);
  const sizes = useMemo(() => fontOf(view.result?.atlas ?? null).sizes, [view]);

  // The opened pack is read with no extra step, once per folder (the store ignores the same folder on a
  // later mount: only "Relire le dossier" reads it again); closing it takes its icons away.
  const packState = pack.state;
  useEffect(() => {
    if (packState.status === 'open') void store.loadPack(packState.source);
    else if (packState.status === 'empty' || packState.status === 'reopen' || packState.status === 'unreachable') store.closePack();
  }, [packState, store]);

  const [selected, setSelected] = useState('');
  const [level, setLevel] = useState('475');
  const [scale, setScale] = useState(2);
  const ids = useMemo(() => [...ws.icons.map((e) => e.id), ...ws.folders.keys()], [ws]);
  const subjectList = useMemo(() => (view.result ? subjects(view.result, ids) : []), [view, ids]);
  const subjectKey = selectSubject(subjectList, selected);

  const load = (files: readonly OfferedFile[], forced: Forced, label: string): void => {
    if (files.length > 0) void store.loadFiles(files, forced, label);
  };
  const pick = (forced: Forced, label: string) => (e: Event): void => {
    load(takePicked(e.currentTarget as HTMLInputElement), forced, label);
  };

  const [dragging, setDragging] = useState(false);
  const onDrop = (e: DragEvent): void => {
    e.preventDefault();
    setDragging(false);
    const dt = e.dataTransfer;
    if (!dt) return;
    droppedFiles(dt).then((files) => { load(files, 'auto', 'Dépôt'); }, (err: unknown) => {
      store.say({ text: 'Dépôt illisible : ' + (err instanceof Error ? err.message : String(err)), tone: 'error' });
    });
  };

  const loadDemo = async (): Promise<void> => {
    try {
      const files: OfferedFile[] = demoImages().map(({ path, image }) => {
        const bytes = encodePng(image);
        return { name: 'texture.png', path, read: () => Promise.resolve(bytes) };
      });
      const outcome = await store.loadFiles(files, 'auto', 'Exemple');
      const status = store.getState().status;
      if (outcome === 'done' && status) store.say({ ...status, text: status.text + DEMO_STATUS });
    } catch (e) {
      store.say({ text: 'Exemple : ' + (e instanceof Error ? e.message : String(e)), tone: 'error' });
    }
  };

  const packOpen = packState.status === 'open' ? packState : null;
  const loading = state.loading;

  return (
    <>
      <p class={styles.muted}>
        Cet écran remplace peu à peu l’ancienne page{' '}
        <a href="../glyph-checker.html" data-legacy>Vérificateur d’icônes</a>, toujours disponible.
      </p>
      <section
        class={dragging ? styles.dropping : styles.panel}
        aria-labelledby="glyphs-files-title"
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => { setDragging(false); }}
        onDrop={onDrop}
      >
        <h2 id="glyphs-files-title">Fichiers</h2>
        {packOpen ? (
          <div class={styles.actions}>
            <p id="glyphs-pack-read">{packReadText(packOpen.source.name, state.packRead)}</p>
            {state.packRead?.status !== 'reading' && (
              <button type="button" class={styles.button} onClick={() => { void store.loadPack(packOpen.source, true); }}>Relire le dossier</button>
            )}
          </div>
        ) : (
          <p class={styles.muted}>Aucun dossier ouvert : déposez des fichiers, ou ouvrez le dossier BeltariaContent depuis l’Atelier pour lire ses icônes directement.</p>
        )}
        <p class={styles.groupLabel}>Icônes</p>
        <div class={styles.actions}>
          <FilePick id="glyphs-pick-png" label="Images PNG" accept="image/png,.png" multiple primary onChange={pick('auto', 'Images')} />
          <FilePick id="glyphs-pick-folder" label="Dossier glyphs/" folder onChange={pick('auto', 'Dossier')} />
          <FilePick id="glyphs-pick-zip" label="Archive .zip" accept=".zip,application/zip" multiple onChange={pick('auto', 'Archive')} />
        </div>
        <p class={styles.groupLabel}>Fichiers du pack (facultatifs, pour un résultat exact)</p>
        <div class={styles.actions}>
          <FilePick id="glyphs-pick-chars" label="chars.json" accept=".json,application/json" onChange={pick('chars', 'chars.json')} />
          <FilePick id="glyphs-pick-pack" label="pack.json" accept=".json,application/json" onChange={pick('pack', 'pack.json')} />
          <FilePick id="glyphs-pick-font" label="Client 1.8.9 .jar / ascii.png" accept=".jar,.png,application/java-archive,image/png" onChange={pick('font', 'Police du client')} />
        </div>
        <div class={styles.actions}>
          <button type="button" class={styles.button} onClick={() => { void loadDemo(); }}>Charger un exemple</button>
          <button type="button" class={styles.button} onClick={() => { store.clear(); store.say({ text: 'Tout est retiré (le client .jar / ascii.png reste chargé).', tone: 'ok' }); }}>Tout retirer</button>
        </div>
        <p class={styles.muted}>Ou glissez-déposez fichiers, dossiers et zips dans ce cadre. Rien n’est écrit dans vos dossiers : seul le téléchargement produit un fichier.</p>
        {loading && (
          <div>
            <p>{loading.label} : lecture{loading.total ? ` (${String(loading.done)}/${String(loading.total)})` : ''}…</p>
            <progress class={styles.progress} max={Math.max(1, loading.total)} value={loading.done} aria-label="Images lues" />
          </div>
        )}
        <p id="glyphs-status" class={styles.status} role="status" aria-live="polite" data-tone={state.status?.tone ?? ''}>
          {state.status?.text ?? 'Prêt. Déposez des PNG, un dossier glyphs/ ou un zip — et le chars.json du pack pour une prédiction exacte.'}
        </p>
        <p class={styles.muted}>
          Pas encore d’icône ? Dessinez un grade ou un badge de niveau, puis vérifiez-le ici.{' '}
          <button type="button" class={styles.button} onClick={onShowRanks}>Voir l’onglet Grades</button>
        </p>
      </section>
      {view.error !== null && <p role="alert" class={styles.status} data-tone="error">{view.error}</p>}
      <div class={styles.columns}>
        <div class={styles.column}>
          <IconCards workspace={ws} result={view.result} sizes={sizes} />
          {view.result && <Results workspace={ws} result={view.result} />}
        </div>
        <div class={styles.column}>
          <Preview
            result={view.result}
            font={font}
            subjects={subjectList}
            subjectKey={subjectKey}
            onSubject={setSelected}
            level={level}
            onLevel={setLevel}
            scale={scale}
            onScale={setScale}
            exactLatin={ws.ascii !== null}
          />
          <p id="glyphs-font-note" class={styles.muted}>{FONT_BUILDER_NOTE}</p>
        </div>
      </div>
    </>
  );
}

/** What the screen holds of the opened folder: never claims its icons were read when they were not. */
function packReadText(name: string, read: PackRead | null): string {
  const status = read?.name === name ? read.status : null;
  switch (status) {
    case 'done':
      return 'Icônes lues dans le dossier ouvert « ' + name + ' ».';
    case 'reading':
      return 'Lecture des icônes du dossier ouvert « ' + name + ' »…';
    case 'cancelled':
      return 'Lecture du dossier ouvert « ' + name + ' » annulée par un autre chargement : ses icônes ne sont pas affichées. ' +
        'Relire le dossier repart de son contenu et retire ce qui a été ajouté depuis.';
    case 'failed':
      return 'Lecture du dossier ouvert « ' + name + ' » impossible : ses icônes ne sont pas affichées.';
    default:
      return 'Icônes du dossier ouvert « ' + name + ' » non affichées.';
  }
}

interface FilePickProps {
  readonly id: string;
  readonly label: string;
  readonly accept?: string;
  readonly multiple?: boolean;
  readonly folder?: boolean;
  readonly primary?: boolean;
  readonly onChange: (e: Event) => void;
}

/** A visually hidden file input behind its visible label (the label shows the focus). */
function FilePick({ id, label, accept, multiple, folder, primary, onChange }: FilePickProps) {
  return (
    <div class={styles.fileControl}>
      <input
        id={id}
        class="sr-only"
        type="file"
        {...(accept ? { accept } : {})}
        multiple={multiple ?? folder ?? false}
        {...(folder ? { webkitdirectory: true } : {})}
        onChange={onChange}
      />
      <label for={id} class={primary ? styles.primary : styles.button}>{label}</label>
    </div>
  );
}
