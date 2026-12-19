import { useState } from 'preact/hooks';
import type { Notice } from '../../src/pack/session';
import { usePack } from './PackContext';
import styles from './PackPanel.module.css';

const READS =
  'Le Studio lit le dossier pack-src et, dans src/main/resources, les fichiers config.yml, items.yml, lang.yml et ores.yml. Rien d’autre, et il n’écrit rien.';
const NOT_KEPT = 'Un dossier ou un zip importé n’est pas gardé : il faudra l’importer à nouveau à la prochaine visite.';

function noticeText(notice: Notice): string {
  if (notice.kind === 'unreadable') return `Impossible de lire « ${notice.name} » : rien n’a été ouvert.`;
  if (notice.kind === 'failed') {
    return notice.step === 'picker'
      ? 'Le sélecteur de dossier n’a pas pu s’ouvrir : rien n’a été ouvert. Réessaie dans un instant.'
      : 'Le dossier est fermé, mais le Studio n’a pas pu l’oublier : il sera peut-être rouvert à la prochaine visite.';
  }
  if (notice.refusal === 'pack-src') {
    return 'Tu as choisi le dossier pack-src lui-même. Choisis le dossier au-dessus : la racine du projet BeltariaContent, celle qui contient pack-src/pack.json.';
  }
  return `« ${notice.name} » n’est pas un projet BeltariaContent : il ne contient pas pack-src/pack.json. Choisis la racine du projet BeltariaContent.`;
}

/** Where the open-folder flow stands: open, reopen, import or progress. */
export function PackPanel() {
  const { state, actions } = usePack();

  switch (state.status) {
    case 'restoring':
      return <section class={styles.panel} aria-label="Dossier du pack"><p role="status">Recherche du dossier mémorisé…</p></section>;

    case 'indexing':
      return (
        <section class={styles.panel} aria-label="Dossier du pack">
          <p class={styles.title}>Lecture de <span class="mono">{state.name}</span>…</p>
          <progress class={styles.progress} max={Math.max(state.total, 1)} value={state.done} aria-label="Progression de la lecture" />
          <p role="status" class={styles.muted}>
            {state.total > 0 ? `${String(state.done)} dossiers lus sur ${String(state.total)}` : 'Recherche des dossiers de contenu'}
          </p>
        </section>
      );

    case 'reopen':
      return (
        <section class={styles.panel} aria-label="Dossier du pack">
          <p class={styles.title}>Le Studio a gardé le dossier <span class="mono">{state.name}</span>.</p>
          <p class={styles.muted}>Le navigateur demande ta permission pour le relire.</p>
          <div class={styles.actions}>
            <button type="button" class={styles.primary} onClick={() => { void actions.reopen(); }}>
              Rouvrir le dossier {state.name}
            </button>
            <button type="button" class={styles.secondary} onClick={() => { void actions.pickFolder(); }}>Changer de dossier</button>
            <button type="button" class={styles.secondary} onClick={() => { void actions.close(); }}>Fermer le dossier</button>
          </div>
        </section>
      );

    case 'unreachable':
      return (
        <section class={styles.panel} aria-label="Dossier du pack">
          <div role="alert" class={styles.alert}>
            <p>
              Impossible de lire le dossier « {state.name} » : il a peut-être été déplacé ou supprimé, ou il se trouve sur un
              disque qui n’est pas branché.
            </p>
            <p class={styles.detail}><code>{state.detail}</code></p>
          </div>
          <p class={styles.muted}>Le Studio garde ce dossier en mémoire : remets-le à sa place ou rebranche le disque, puis rouvre-le.</p>
          <div class={styles.actions}>
            <button type="button" class={styles.primary} onClick={() => { void actions.reopen(); }}>
              Rouvrir le dossier {state.name}
            </button>
            <button type="button" class={styles.secondary} onClick={() => { void actions.pickFolder(); }}>Changer de dossier</button>
            <button type="button" class={styles.secondary} onClick={() => { void actions.close(); }}>Oublier ce dossier</button>
          </div>
        </section>
      );

    case 'open':
      return (
        <section class={styles.panel} aria-label="Dossier du pack">
          <p class={styles.title}>
            <span class={styles.dot} aria-hidden="true" />
            Dossier ouvert : <span class="mono">{state.source.name}</span>
          </p>
          {state.origin === 'import' && <p class={styles.muted}>{NOT_KEPT}</p>}
          {state.warning && (
            <div role="alert" class={styles.alert}>
              <p>Le Studio n’a pas pu mémoriser ce dossier : il faudra le rouvrir à la prochaine visite.</p>
              <p class={styles.detail}><code>{state.warning.detail}</code></p>
            </div>
          )}
          <div class={styles.actions}>
            {state.origin === 'folder' && (
              <button type="button" class={styles.secondary} onClick={() => { void actions.pickFolder(); }}>Changer de dossier</button>
            )}
            <button type="button" class={styles.secondary} onClick={() => { void actions.close(); }}>Fermer le dossier</button>
          </div>
        </section>
      );

    case 'empty':
      return (
        <section class={styles.panel} aria-label="Dossier du pack">
          {state.notice && (
            <div role="alert" class={styles.alert}>
              <p>{noticeText(state.notice)}</p>
              {state.notice.kind !== 'refused' && <p class={styles.detail}><code>{state.notice.detail}</code></p>}
            </div>
          )}
          {actions.canPick ? (
            <>
              <button type="button" class={styles.primary} onClick={() => { void actions.pickFolder(); }}>
                Ouvrir le dossier BeltariaContent
              </button>
              <p class={styles.muted}>{READS}</p>
            </>
          ) : (
            <ImportControls />
          )}
        </section>
      );
  }
}

/** Fallback without `showDirectoryPicker` (Firefox): import the folder, or a zip, by input or drop. */
function ImportControls() {
  const { actions } = usePack();
  const [dropError, setDropError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const onFolder = (e: Event): void => {
    const input = e.currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length > 0) void actions.importFolder(files);
  };
  const onZip = (e: Event): void => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void actions.importZip(file);
  };
  const onDrop = (e: DragEvent): void => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setDropError(`« ${file.name} » n’est pas un zip. Dépose un fichier .zip, ou importe le dossier.`);
      return;
    }
    setDropError(null);
    void actions.importZip(file);
  };

  return (
    <>
      <p class={styles.title}>Ce navigateur ne peut pas ouvrir un dossier directement : importe le dossier BeltariaContent, ou un zip de ce dossier.</p>
      <p class={styles.muted}>{READS}</p>
      <div class={styles.actions}>
        <div class={styles.fileControl}>
          <input id="pack-import-folder" class="sr-only" type="file" {...{ webkitdirectory: true }} onChange={onFolder} />
          <label for="pack-import-folder" class={styles.primary}>Importer le dossier BeltariaContent</label>
        </div>
        <div
          class={dragging ? styles.dropActive : styles.drop}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => { setDragging(false); }}
          onDrop={onDrop}
        >
          <input id="pack-import-zip" class="sr-only" type="file" accept=".zip,application/zip" onChange={onZip} />
          <label for="pack-import-zip" class={styles.secondary}>Importer un zip</label>
          <span class={styles.muted}>ou dépose le zip ici</span>
        </div>
      </div>
      {dropError !== null && <p role="alert" class={styles.alert}>{dropError}</p>}
      <p class={styles.muted}>{NOT_KEPT}</p>
    </>
  );
}
