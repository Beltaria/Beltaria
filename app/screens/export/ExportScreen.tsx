// "Exporter": gathers what the built screens produce (icons, the badge in progress, ores.yml, the armour
// set), shows what each path of the opened folder would become, writes exactly that through the pack
// writer, and shows what happened to each file. Every output is also a download. Nothing is sent
// anywhere: the Studio's only outputs are files.
//
// The write flow lives at module scope, as long as the app (the same lifetime as the stores): a write
// that is still running when the user leaves the screen keeps its report for the return. See flow.ts
// for its synchronization story.
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Route } from '../../routes';
import { ARMOR_PATH, GLYPHS_PATH, ORES_PATH } from '../../routes';
import { useArmor } from '../../armor/ArmorContext';
import { downloadPng } from '../../armor/download';
import { currentDownloadName } from '../../armor/fusion';
import { collectGroups, mergeFiles, projectZip, PROJECT_ZIP_NAME, type ExportFile, type Group } from '../../export/files';
import { changesOf, ExportFlow, type FlowState } from '../../export/flow';
import { checkSummary, CONFLICT, flowLine, groupLine, leadText, NOT_OPEN, READ_ONLY, RECOLOR_NOTE, rowsOf, STALE_REPORT } from '../../export/wording';
import { download } from '../../shared/download';
import { useGlyphs } from '../../glyphs/GlyphContext';
import { useOres } from '../../ores/OreContext';
import { usePack } from '../../pack/PackContext';
import { useRanks } from '../../ranks/RankContext';
import type { PackWriter } from '../../../src/pack/write';
import screen from '../Screen.module.css';
import styles from './Export.module.css';

const flow = new ExportFlow();

const SCREEN_OF: Readonly<Record<ExportFile['group'], string>> = Object.freeze({ glyphs: GLYPHS_PATH, ranks: GLYPHS_PATH, ores: ORES_PATH, armor: ARMOR_PATH });

function useFlow(): FlowState {
  const [state, setState] = useState(() => flow.getState());
  useEffect(() => {
    setState(flow.getState());
    return flow.subscribe(setState);
  }, []);
  return state;
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function ExportScreen({ route }: { readonly route: Route }) {
  const { state: glyphs, store: glyphStore } = useGlyphs();
  const { form } = useRanks();
  const ores = useOres().state;
  const armor = useArmor().state;
  const pack = usePack().state;
  const state = useFlow();
  const [dlError, setDlError] = useState<string | null>(null);

  // Read on each render: the store changes its source only together with a new state (packRead), which
  // re-renders this screen.
  const charsFromFolder = glyphStore.readLanded(pack.status === 'open' ? pack.source : null);
  const groups = useMemo(
    () => collectGroups({ workspace: glyphs.workspace, charsFromFolder, rankForm: form, oreDoc: ores.doc, oreRes: ores.res, armorSet: armor.set }),
    [glyphs.workspace, charsFromFolder, form, ores.doc, ores.res, armor.set],
  );
  const merged = useMemo(() => mergeFiles(groups), [groups]);
  const files = merged.files;

  const writer: PackWriter | null = pack.status === 'open' ? pack.writer : null;
  const folder = pack.status === 'open' ? pack.source.name : null;

  // A comparison holds the bytes it compared and the folder it read: once either changes it is dropped,
  // so the write never puts other bytes than shown, nor into another folder (also after a remount).
  useEffect(() => { flow.keepOnlyFor(writer, files); }, [writer, files, state]);

  const prepare = (): void => {
    if (writer === null || folder === null) return;
    void flow.prepare(writer, folder, files);
  };
  // The writer is called inside this click (flow.write calls it before any await): the browser's
  // permission prompt needs that user gesture.
  const write = (): void => { void flow.write(); };

  const save = (make: () => { readonly name: string; readonly bytes: Uint8Array; readonly type: string }): void => {
    try {
      const d = make();
      download(d.bytes, d.name, d.type);
      setDlError(null);
    } catch (e) {
      setDlError('Téléchargement impossible : ' + messageOf(e));
    }
  };

  const busy = state.kind === 'preparing' || state.kind === 'writing';
  const ready = state.kind === 'ready' ? state.plan : null;
  const toWrite = ready ? changesOf(ready).length : 0;
  const line = flowLine(state, files.length);
  const staleReport = state.kind === 'done' && state.plan.writer !== writer;
  const rows = rowsOf(state, files);
  const recolor = armor.fusion.result;

  return (
    <div class={screen.screen}>
      <div>
        <p class={styles.eyebrow} id="export-pack">{folder === null ? 'Aucun dossier ouvert' : `Dossier ouvert : ${folder}`}</p>
        <h1 class={screen.title} tabIndex={-1}>{route.label}</h1>
        <p class={screen.lead} id="export-lead">{leadText(files.length)}</p>
      </div>

      <div class={styles.steps}>
        <section class={styles.card} aria-labelledby="export-s1">
          <h2 id="export-s1"><span class={styles.step} aria-hidden="true">1</span>Vérifier</h2>
          <p class={styles.muted}>Les règles des écrans eux-mêmes : un fichier refusé là-bas n’est ni écrit ni mis dans le zip.</p>
          <ul id="export-groups" class={styles.groups}>
            {groups.map((g) => <GroupItem key={g.id} group={g} />)}
            {merged.conflicts.map((path) => (
              <li key={path} data-tone="error" data-conflict={path}>
                <strong class={styles.mono}>{path}</strong>
                <span class={styles.muted}>{CONFLICT}</span>
              </li>
            ))}
          </ul>
          <p id="export-check" class={styles.status} data-tone={groups.some((g) => g.problem !== null) || merged.conflicts.length > 0 ? 'warn' : files.length > 0 ? 'ok' : null}>
            {checkSummary(groups, files.length, merged.conflicts.length)}
          </p>
        </section>

        <section class={styles.card} aria-labelledby="export-s2">
          <h2 id="export-s2"><span class={styles.step} aria-hidden="true">2</span>Récupérer les fichiers</h2>
          <p class={styles.muted}>Dans le dossier ouvert sur ton disque, ou en zip rangé comme le dossier. La suite se fait hors du Studio.</p>
          {writer === null && <p id="export-folder-note" class={styles.muted}>{NOT_OPEN}</p>}
          {writer !== null && !writer.writable && <p id="export-folder-note" class={styles.muted}>{READ_ONLY}</p>}
          <p id="export-flow" class={styles.status} data-tone={line.tone} role="status" aria-live="polite">{line.text}</p>
          {staleReport && <p id="export-stale" class={styles.muted}>{STALE_REPORT}</p>}
          <div class={styles.actions}>
            {ready === null ? (
              <button id="export-prepare" type="button" class={styles.primary} disabled={writer === null || files.length === 0 || busy} onClick={prepare}>
                {folder === null ? 'Écrire dans le dossier' : `Comparer avec « ${folder} »`}
              </button>
            ) : (
              <>
                <button id="export-write" type="button" class={styles.primary} disabled={toWrite === 0 || !ready.writer.writable} onClick={write}>
                  {toWrite === 0 ? 'Rien à écrire' : `Écrire ${toWrite === 1 ? 'ce fichier' : `ces ${String(toWrite)} fichiers`} dans « ${ready.folder} »`}
                </button>
                <button id="export-cancel" type="button" class={styles.button} onClick={() => { flow.drop(); }}>Annuler</button>
              </>
            )}
            <button id="export-zip" type="button" class={styles.button} disabled={files.length === 0} onClick={() => { save(() => ({ name: PROJECT_ZIP_NAME, bytes: projectZip(files), type: 'application/zip' })); }}>
              Télécharger en zip
            </button>
          </div>
        </section>
      </div>

      <section class={styles.section} aria-labelledby="export-changes-title">
        <h2 id="export-changes-title">Changements</h2>
        {rows.length === 0 ? (
          <p class={styles.muted} id="export-no-rows">Aucun fichier : charge des icônes, un ores.yml ou un set dans leurs écrans, ou fais un grade.</p>
        ) : (
          <div class={styles.tableBox}>
            <table id="export-table" class={styles.table}>
              <thead><tr><th scope="col">Fichier</th><th scope="col">Entrée</th><th scope="col">Changement</th><th scope="col">Vérification</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.path} data-path={r.path}>
                    <td class={styles.mono} data-label="Fichier">{r.path}</td>
                    <td data-label="Entrée"><a class={styles.mono} href={'#' + SCREEN_OF[r.group]}>{r.entry}</a></td>
                    <td class={styles.verdict} data-label="Changement" data-tone={r.changeTone} data-col="change">{r.change}</td>
                    <td class={styles.verdict} data-label="Vérification" data-tone={r.verdictTone} data-col="verdict">
                      {r.verdict}
                      {r.detail !== null && <small>{r.detail}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section class={styles.section} aria-labelledby="export-dl-title">
        <h2 id="export-dl-title">Téléchargements par écran</h2>
        <p class={styles.muted}>Les mêmes fichiers que les boutons de chaque écran.</p>
        {dlError !== null && <p id="export-dl-error" class={styles.status} data-tone="error" role="alert">{dlError}</p>}
        <ul id="export-downloads" class={styles.downloads}>
          {groups.map((g) => (
            <li key={g.id}>
              <strong>{g.title}</strong>
              {g.download === null ? <span class={styles.muted}>{g.empty || 'Rien à télécharger.'}</span> : (
                <button id={`export-dl-${g.id}`} type="button" class={styles.button} onClick={() => { const make = g.download; if (make) save(make); }}>
                  Télécharger
                </button>
              )}
            </li>
          ))}
          <li>
            <strong>Armure recolorée</strong>
            <span class={styles.muted}>{RECOLOR_NOTE}</span>
            {recolor === null ? <span class={styles.muted}>Aucune recoloration en cours dans l’écran Sets d’armure.</span> : (
              <button id="export-dl-recolor" type="button" class={styles.button} onClick={() => { downloadPng(currentDownloadName(armor.fusion), recolor); }}>
                Télécharger {currentDownloadName(armor.fusion)}
              </button>
            )}
          </li>
        </ul>
      </section>
    </div>
  );
}

function GroupItem({ group }: { readonly group: Group }) {
  const l = groupLine(group);
  return (
    <li data-group={group.id} data-tone={l.tone}>
      <strong>{group.title}</strong>
      <span class={styles.muted}>{l.text}</span>
    </li>
  );
}
