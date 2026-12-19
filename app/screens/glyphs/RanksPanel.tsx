// The "Grades" tab: the rank badge generator on the pure rules of src/rules/ranks. One immutable form
// (app/ranks/form.ts) drives the view (rules output + facts), the two canvas previews, the downloads
// (same names and pixels as the old page) and the send to the Icônes tab, which goes through the shared
// glyph store's loadFiles(): the tab keeps no copy of the icons.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { download } from '../../glyphs/download';
import { useGlyphs } from '../../glyphs/GlyphContext';
import type { StatusLine } from '../../glyphs/store';
import { drawGame, drawZoom } from '../../ranks/draw';
import { applyEdit, INITIAL_FORM, type FormEdit, type RankForm } from '../../ranks/form';
import { downloadOf, sendPlan } from '../../ranks/output';
import { viewOf } from '../../ranks/view';
import { levelLines, rankLines, type FactLine } from '../../ranks/wording';
import styles from './Glyphs.module.css';
import r from './Ranks.module.css';
import { GuiSelect, RankSettings } from './RankSettings';

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function RanksPanel({ onShowIcons }: { readonly onShowIcons: () => void }) {
  const { store } = useGlyphs();
  const [form, setForm] = useState<RankForm>(INITIAL_FORM);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<StatusLine | null>(null);
  const view = useMemo(() => viewOf(form), [form]);
  const lines = view.kind === 'rank' ? rankLines(view.facts, view.dotsProblem) : levelLines(view.facts);

  const onEdit = (edit: FormEdit): void => {
    try {
      setForm(applyEdit(form, edit));
      setError(null);
    } catch (e) {
      setError('Réglage refusé : ' + message(e));
    }
  };

  const onDownload = (): void => {
    try {
      const d = downloadOf(view);
      download(d.bytes, d.name, d.type);
    } catch (e) {
      setError('Téléchargement impossible : ' + message(e));
    }
  };

  const onSend = async (): Promise<void> => {
    const plan = sendPlan(view);
    if ('problem' in plan) {
      setSent({ text: plan.problem, tone: 'error' });
      return;
    }
    const outcome = await store.loadFiles(plan.files, 'auto', 'Grades');
    if (outcome === 'superseded') {
      setSent({ text: 'Envoi remplacé par un chargement plus récent : ces pièces ne sont pas dans l’onglet Icônes.', tone: 'warn' });
      return;
    }
    setSent(store.getState().status ?? { text: 'Grades : envoi terminé.', tone: 'ok' });
  };

  const id = view.kind === 'rank' ? view.facts.id : view.style;
  return (
    <>
      <p class={styles.muted}>
        Cet onglet remplace peu à peu l’ancienne page{' '}
        <a href="../rank-generator.html" data-legacy>Générateur de grades</a>, toujours disponible.
      </p>
      {error !== null && <p role="alert" class={styles.status} data-tone="error">{error}</p>}
      <div class={styles.columns}>
        <div class={styles.column}>
          <RankSettings form={form} onEdit={onEdit} />
        </div>
        <div class={styles.column}>
          <Preview form={form} view={view} onEdit={onEdit} id={id} lines={lines} />
          <section class={styles.panel} aria-labelledby="rank-h-files">
            <h2 id="rank-h-files">Fichiers</h2>
            <div class={styles.actions}>
              <button type="button" id="rank-download" class={styles.primary} onClick={onDownload}>
                {view.kind === 'rank' ? 'Télécharger texture.png' : 'Télécharger les 12 pièces (.zip)'}
              </button>
              <button type="button" id="rank-send" class={styles.button} onClick={() => { void onSend(); }}>Envoyer dans l’onglet Icônes</button>
            </div>
            <p class={styles.muted}>
              Rien n’est écrit dans vos dossiers : le téléchargement produit le fichier, l’envoi ajoute
              {view.kind === 'rank' ? ' l’icône' : ' les 12 pièces'} à la liste de l’onglet Icônes pour la vérifier.
            </p>
            {sent && (
              <div class={styles.actions}>
                <p id="rank-status" class={styles.status} role="status" aria-live="polite" data-tone={sent.tone}>{sent.text}</p>
                <button type="button" class={styles.button} onClick={onShowIcons}>Voir l’onglet Icônes</button>
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

function Preview({ form, view, onEdit, id, lines }: {
  readonly form: RankForm; readonly view: ReturnType<typeof viewOf>; readonly onEdit: (e: FormEdit) => void;
  readonly id: string; readonly lines: readonly FactLine[];
}) {
  const game = useRef<HTMLCanvasElement>(null);
  const zoom = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (game.current) drawGame(game.current, view.preview, form.gui);
    if (zoom.current) drawZoom(zoom.current, view.preview, form.cuts);
  }, [view, form.gui, form.cuts]);
  return (
    <section class={styles.panel} aria-labelledby="rank-h-preview">
      <h2 id="rank-h-preview">Aperçu en jeu de <code class={r.code}>{id}</code></h2>
      <div class={r.grid}>
        <GuiSelect form={form} onEdit={onEdit} />
        <label class={r.check}>
          <input id="rank-cuts" type="checkbox" checked={form.cuts} onChange={(e) => { onEdit({ kind: 'cuts', value: e.currentTarget.checked }); }} />
          Montrer les coupures en cases
        </label>
      </div>
      <p class={styles.stageLabel}>Dans le texte</p>
      <div class={r.stage}>
        <canvas
          id="rank-game" role="img" aria-label={'Aperçu en jeu de ' + id} ref={game}
          data-width={view.preview.image.width}
          data-advance={view.kind === 'rank' ? JSON.stringify(view.badge.advance) : undefined}
        />
      </div>
      <p class={styles.stageLabel}>Image agrandie (×8)</p>
      <div class={r.stage}><canvas id="rank-zoom" role="img" aria-label={'Image agrandie de ' + id} ref={zoom} /></div>
      <ul id="rank-facts" class={styles.notes} aria-label="Vérifications">
        {lines.map((l, i) => (
          <li key={i} class={styles.note} data-tone={l.tone === 'warn' ? 'warn' : l.tone} data-issue={l.issue ?? undefined}>
            {l.parts.map((p, j) => (typeof p === 'string' ? p : <code key={j} class={r.code}>{p.code}</code>))}
          </li>
        ))}
      </ul>
    </section>
  );
}
