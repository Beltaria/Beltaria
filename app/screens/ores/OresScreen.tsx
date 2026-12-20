import { useEffect, useState } from 'preact/hooks';
import { rawIds, rawOre } from '../../../src/rules/ores/edit';
import { oreState } from '../../../src/rules/ores/form';
import { isMap, jstr } from '../../../src/rules/ores/values';
import { droppedFiles, takePicked } from '../../glyphs/dom-files';
import type { OfferedFile } from '../../glyphs/loader';
import { useOres } from '../../ores/OreContext';
import { fileLine, packReadText, statusLine } from '../../ores/wording';
import { usePack } from '../../pack/PackContext';
import type { Route } from '../../routes';
import screen from '../Screen.module.css';
import { FilePick } from './controls';
import { OreForm } from './OreForm';
import { OutputPanel } from './OutputPanel';
import { GenerationPanel, HostsPanel, MessagesPanel } from './Panels';
import { TexturePanel } from './TexturePanel';
import styles from './Ores.module.css';

const YML = /\.ya?ml$/i;

/** "Minerais": edit and check ores.yml as the plugin reads it, with the pack's textures. */
export function OresScreen({ route }: { readonly route: Route }) {
  const { state, store } = useOres();
  const pack = usePack();

  // The opened folder is read with no extra step, once per folder (the store ignores the same folder
  // on a later mount: only "Relire le dossier" reads it again); closing it takes its data away.
  const packState = pack.state;
  useEffect(() => {
    if (packState.status === 'open') void store.loadPack(packState.source);
    else if (packState.status === 'empty' || packState.status === 'reopen' || packState.status === 'unreachable') store.closePack();
  }, [packState, store]);

  const report = (err: unknown): void => {
    store.say({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
  };
  const load = (files: readonly OfferedFile[], label: string): void => {
    const [only] = files;
    if (files.length === 1 && only && YML.test(only.path)) void store.loadYml(only, false);
    else if (files.length > 0) void store.loadFiles(files, label);
  };
  const [dragging, setDragging] = useState(false);
  const onDrop = (e: DragEvent): void => {
    e.preventDefault();
    setDragging(false);
    const dt = e.dataTransfer;
    if (!dt) return;
    droppedFiles(dt).then((files) => { load(files, 'Dépôt'); }, report);
  };

  const status = statusLine(state.doc.text, state.res);
  const packOpen = packState.status === 'open' ? packState : null;
  const { text, original, fileName } = state.doc;
  const loading = state.loading;

  return (
    <div
      class={screen.screen}
      data-dragging={dragging}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (!e.relatedTarget) setDragging(false); }}
      onDrop={onDrop}
    >
      <div>
        <h1 class={screen.title} tabIndex={-1}>{route.label}</h1>
        <p class={screen.lead}>Édite et valide ores.yml exactement comme BeltariaContent le charge : mêmes valeurs par défaut, mêmes refus, mêmes messages. Chaque modification ne touche que ses lignes ; commentaires et mise en forme restent intacts. Tout reste dans le navigateur.</p>
      </div>
      <p class={styles.muted}>
        Cet écran remplace peu à peu l’ancienne page{' '}
        <a href="../ores-editor.html" data-legacy>Éditeur de minerais</a>, toujours disponible.
      </p>
      <div class={styles.callouts}>
        <p class={styles.callout}><b>Un minerai est un vrai bloc vanilla, son hôte</b> : l'un des dix états que la 1.8 rend inaccessibles (quatre double-dalles lisses à la pioche, six bûches d'écorce à la hache). Le pack recouvre son modèle avec ores/&lt;hôte&gt;/texture.png. Un hôte ne porte qu'un minerai : dix au plus.</p>
        <p class={styles.callout}><b>Ce que BeltariaContent fait d'un fichier fautif</b> : au démarrage le plugin entier est désactivé (« config.yml invalide, plugin desactive : … ») ; au rechargement du contenu, rien n'est remplacé. Une erreur de <b>syntaxe</b> YAML, elle, est pire : Bukkit rend un fichier vide et BeltariaContent démarre sans aucun minerai, sans erreur.</p>
      </div>
      <p id="ores-status" class={styles.status} role="status" aria-live="polite" data-tone={status.kind}>{status.text}</p>
      <div class={styles.columns}>
        <div class={styles.column}>
          <section class={dragging ? styles.dropping : styles.panel} aria-labelledby="ores-h-files">
            <h2 id="ores-h-files"><span class={styles.step}>1</span> Fichiers</h2>
            {packOpen ? (
              <div class={styles.actions}>
                <p id="ores-pack-read">{packReadText(packOpen.source.name, state.packRead)}</p>
                {state.packRead?.status !== 'reading' && (
                  <button type="button" class={styles.button} onClick={() => { void store.loadPack(packOpen.source, true); }}>Relire le dossier</button>
                )}
              </div>
            ) : (
              <p class={styles.muted}>Aucun dossier ouvert : choisissez ou déposez des fichiers, ou ouvrez le dossier BeltariaContent depuis l’Atelier pour lire son ores.yml directement.</p>
            )}
            <div class={styles.actions}>
              <FilePick id="ores-pick-yml" label="ores.yml" accept=".yml,.yaml,text/yaml,text/plain" primary ariaLabel="Charger ores.yml" onChange={(e) => {
                const [f] = takePicked(e.currentTarget as HTMLInputElement);
                if (f) void store.loadYml(f, true);
              }} />
              <FilePick id="ores-pick-folder" label="Dossier du pack ou du plugin" folder ariaLabel="Charger un dossier : pack-src, le dossier de BeltariaContent ou son dossier pack" onChange={(e) => {
                const files = takePicked(e.currentTarget as HTMLInputElement);
                if (files.length > 0) void store.loadFiles(files, 'Dossier');
              }} />
              <FilePick id="ores-pick-files" label="Fichiers / .zip" accept=".yml,.yaml,.json,.png,.mcmeta,.zip,application/zip,application/json,image/png" ariaLabel="Charger des fichiers ou une archive zip" onChange={(e) => {
                const files = takePicked(e.currentTarget as HTMLInputElement);
                if (files.length > 0) void store.loadFiles(files, 'Fichiers');
              }} />
            </div>
            <div class={styles.actions}>
              <button id="ores-new-file" type="button" class={styles.button} onClick={() => { store.newFile(); }}>Nouveau fichier vide</button>
              <button id="ores-example" type="button" class={styles.button} onClick={() => { store.example(); }}>Exemple</button>
              <button id="ores-reset" type="button" class={styles.button} disabled={text === null || text === original} onClick={() => { store.reset(); }}>Revenir au fichier chargé</button>
            </div>
            <p class={styles.muted}>Ou glissez-déposez fichiers, dossiers et zips sur l’écran. Rien n’est écrit dans vos dossiers : seul le téléchargement produit un fichier.</p>
            {loading && (
              <div>
                <p>{loading.label} : lecture{loading.total ? ` (${String(loading.done)}/${String(loading.total)})` : ''}…</p>
                <progress class={styles.progress} max={Math.max(1, loading.total)} value={loading.done} aria-label="Fichiers lus" />
              </div>
            )}
            <ul id="ores-files-info" class={styles.notes}>
              {state.notes.map((n, i) => <li key={i} class={styles.note} data-tone={n.kind || 'ok'}>{n.text}</li>)}
              {text !== null ? <li class={styles.note} data-tone="ok">{fileLine(fileName, text)}</li> : null}
            </ul>
          </section>
          <OresPanel />
        </div>
        <div class={styles.column}>
          <MessagesPanel />
          <HostsPanel />
          <TexturePanel />
          <GenerationPanel />
        </div>
      </div>
      <OutputPanel />
    </div>
  );
}

/** "Minerais": the entries of the file and the selected one's form. */
function OresPanel() {
  const { state, store } = useOres();
  const { text, sel } = state.doc;
  const ids = text === null ? [] : rawIds(text);
  let list;
  if (text === null) list = <p class={styles.muted}>Chargez un fichier ou commencez-en un.</p>;
  else if (ids.length === 0) list = <p class={styles.muted}>{state.res?.status === 'empty' ? 'Fichier illisible : corrigez la syntaxe dans le texte (section 7).' : 'Aucun minerai : « + Nouveau minerai ».'}</p>;
  else {
    list = ids.map((id) => {
      const raw = rawOre(text, id);
      const host = isMap(raw) && raw.host != null ? jstr(raw.host) : '?';
      return (
        <button key={id} type="button" class={styles.oreBtn} aria-pressed={id === sel} data-id={id} onClick={() => { store.select(id); }}>
          <span class={styles.dot} data-tone={oreState(state.res, id)} aria-hidden="true" />
          {id}
          <small>{' ' + host}</small>
        </button>
      );
    });
  }
  return (
    <section class={styles.panel} aria-labelledby="ores-h-ores">
      <div class={styles.panelHead}>
        <h2 id="ores-h-ores"><span class={styles.step}>2</span> Minerais</h2>
        <button id="ores-add" type="button" class={styles.button} onClick={() => { store.addOre(); }}>+ Nouveau minerai</button>
      </div>
      <div id="ores-list" class={styles.oreList} role="group" aria-label="Minerais du fichier">{list}</div>
      <div id="ores-form" key={sel ?? ''}><OreForm /></div>
    </section>
  );
}
