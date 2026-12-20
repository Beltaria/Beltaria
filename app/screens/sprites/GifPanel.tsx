// "GIF vers bande" tab: a GIF becomes a vertical strip PNG plus its .mcmeta (replaces the old
// gif_to_spritesheet page's sections 1 to 3). The strip is shown through a same-origin blob: URL.
import { useEffect, useState } from 'preact/hooks';
import { delayInfo, delayInfoText } from '../../../src/rules/textures/mcmeta';
import { CATEGORIES, folderHint } from '../../../src/rules/textures/names';
import { frameGeometry, gifSummary, gifSummaryText } from '../../../src/rules/textures/strip';
import { offered, takePicked } from '../../sprites/browser';
import { useSprites } from '../../sprites/SpritesContext';
import { WORDS } from '../../sprites/wording';
import { Check, cx, FileButton, Select } from './controls';
import styles from './Sprites.module.css';

function useBlobUrl(bytes: Uint8Array | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!bytes) { setUrl(null); return undefined; }
    const u = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
    setUrl(u);
    return () => { URL.revokeObjectURL(u); };
  }, [bytes]);
  return url;
}

export function GifPanel() {
  const { state, store } = useSprites();
  const g = state.gif;
  const d = g.decoded;
  const [dropping, setDropping] = useState(false);
  const names = store.gifNames();
  const meta = store.gifMcmetaText();
  const id = g.id.trim();
  const err = store.gifEntryProblem();
  const geo = d ? frameGeometry(g.wText, g.hText, g.mode, d.width, d.height) : null;
  const summary = d && geo ? gifSummary(d.frames.length, d.width, d.height, geo) : null;
  const delays = d ? delayInfo(d.frames.map((f) => f.delay)) : null;
  const preview = useBlobUrl(g.result?.png ?? null);
  const numberedOk = CATEGORIES.find((c) => c.id === g.cat)?.numbered ?? false;

  return (
    <div class={styles.columns2}>
      <div class={styles.column}>
        <section class={styles.panel} aria-labelledby="sprites-gif-file-title">
          <h2 id="sprites-gif-file-title">Fichier GIF</h2>
          <p class={styles.muted}>Les frames sont recomposées comme dans le GIF animé.</p>
          <div
            id="sprites-gif-drop"
            class={cx(styles.drop, dropping && styles.dropping)}
            onDragOver={(e) => { e.preventDefault(); setDropping(true); }}
            onDragLeave={() => { setDropping(false); }}
            onDrop={(e) => {
              e.preventDefault();
              setDropping(false);
              const f = e.dataTransfer?.files[0];
              if (f) void store.loadGif(offered(f));
            }}
          >
            <p>Glissez-déposez votre GIF ici, ou :</p>
            <FileButton id="sprites-gif-file" label="Choisir un GIF" accept=".gif" primary
              onFiles={(input) => { const [file] = takePicked(input); if (file) void store.loadGif(file); }} />
            {g.fileName !== null ? <p id="sprites-gif-file-name" class={styles.muted}>{WORDS.fileChosen(g.fileName)}</p> : null}
          </div>
          {g.loading ? <p id="sprites-gif-loading" role="status">Analyse du GIF en cours...</p> : null}
          {g.error !== null ? <p id="sprites-gif-error" class={styles.status} data-tone="error" role="alert">{g.error}</p> : null}
        </section>

        <section class={styles.panel} aria-labelledby="sprites-gif-size-title">
          <h2 id="sprites-gif-size-title">Taille d’une frame</h2>
          <p class={styles.muted}>Redimensionnement au plus proche voisin (aucun flou).</p>
          {d && summary ? (
            <div id="sprites-gif-settings" class={styles.column}>
              <p id="sprites-gif-info">{gifSummaryText(summary)}</p>
              <div class={styles.fields}>
                <label class={styles.field} for="sprites-gif-width">
                  <span>Largeur (px)</span>
                  <input id="sprites-gif-width" class={styles.input} type="number" min={1} inputMode="numeric" value={g.wText}
                    onInput={(e) => { store.setGifSize(e.currentTarget.value, g.hText); }} />
                </label>
                <label class={styles.field} for="sprites-gif-height">
                  <span>Hauteur (px)</span>
                  <input id="sprites-gif-height" class={styles.input} type="number" min={1} inputMode="numeric" value={g.hText}
                    onInput={(e) => { store.setGifSize(g.wText, e.currentTarget.value); }} />
                </label>
              </div>
              <Select id="sprites-gif-mode" label="Frames Minecraft 1.8" value={g.mode}
                options={[
                  { value: 'free', label: 'Taille ci-dessus telle quelle' },
                  { value: 'pad', label: 'Carrées : marges transparentes (sans déformation)' },
                  { value: 'stretch', label: 'Carrées : étirées à la largeur' },
                ]}
                onValue={(v) => { store.setGifMode(v); }} />
              {summary.squareWarning ? (
                <div id="sprites-gif-square" class={styles.status} data-tone="warn">
                  <p>Frames non carrées : Minecraft 1.8 découpe une texture animée en frames largeur × largeur (hauteur de l’image = n × largeur), l’animation serait coupée de travers en jeu.</p>
                  <div class={styles.actions}>
                    <button id="sprites-gif-square-pad" class={styles.button} type="button" onClick={() => { store.setGifMode('pad'); }}>Carré par marges</button>
                    <button id="sprites-gif-square-stretch" class={styles.button} type="button" onClick={() => { store.setGifMode('stretch'); }}>Carré étiré</button>
                  </div>
                </div>
              ) : null}
              <div class={styles.actions}>
                <button id="sprites-gif-convert" class={styles.primary} type="button" disabled={g.converting} onClick={() => { void store.convertGif(); }}>
                  Générer la bande
                </button>
              </div>
            </div>
          ) : (
            <p id="sprites-gif-settings-empty" class={styles.muted}>Importez un GIF pour régler la taille des frames.</p>
          )}
        </section>
      </div>

      <section class={styles.panel} aria-labelledby="sprites-gif-result-title">
        <h2 id="sprites-gif-result-title">Bande générée</h2>
        <p class={styles.muted}>Frames alignées de haut en bas, sans écart.</p>
        {g.result ? (
          <div class={styles.actions}>
            <button id="sprites-gif-download" class={styles.primary} type="button" onClick={() => { store.saveGifPng(); }}>
              ⬇ Télécharger <span id="sprites-gif-png-name">{names.png ?? '—'}</span>
            </button>
          </div>
        ) : (
          <p id="sprites-gif-result-empty" class={styles.muted}>Aucune bande pour l’instant : importez un GIF puis cliquez sur « Générer la bande ».</p>
        )}
        <h3>Fichiers pour BeltariaContent</h3>
        <div class={styles.fields}>
          <Select id="sprites-gif-name" label="Nom des fichiers" value={g.nameMode}
            options={[
              { value: 'texture', label: 'texture.png + texture.png.mcmeta' },
              { value: 'numbered', label: 'texture_<n>.png + .mcmeta', disabled: !numberedOk },
              { value: 'gif', label: 'Nom du GIF (<gif>_spritesheet.png)' },
            ]}
            onValue={(v) => { store.setGifNameMode(v); }} />
          {g.nameMode === 'numbered' ? (
            <label class={styles.field} for="sprites-gif-n">
              <span>Numéro &lt;n&gt;</span>
              <input id="sprites-gif-n" class={styles.input} type="number" min={1} step={1} inputMode="numeric" value={g.n}
                onInput={(e) => { store.setGifNumber(e.currentTarget.value); }} />
            </label>
          ) : null}
        </div>
        <div class={styles.fields}>
          <Select id="sprites-gif-category" label="Catégorie" value={g.cat}
            options={CATEGORIES.map((c) => ({ value: c.id, label: c.label }))}
            onValue={(v) => { store.setGifCategory(v); }} />
          <label class={styles.field} for="sprites-gif-id">
            <span id="sprites-gif-id-label">{WORDS.idLabel(g.cat)}</span>
            <input id="sprites-gif-id" class={cx(styles.input, styles.mono)} type="text" list="sprites-ore-hosts" autoComplete="off" spellcheck={false}
              value={g.id} aria-invalid={err !== null} aria-describedby="sprites-gif-id-error"
              onInput={(e) => { store.setGifId(e.currentTarget.value); }} />
          </label>
        </div>
        <p id="sprites-gif-id-error" class={styles.error} role="alert" hidden={err === null}>{err ?? ''}</p>
        {/* A refused id never names a folder (a "." or ".." id would point outside its category). */}
        <p id="sprites-gif-folder" class={styles.hint} hidden={err !== null}>{err === null ? folderHint(g.cat, id, names.bc ?? 'texture.png') : ''}</p>
        <div class={styles.actions}>
          <span class={styles.muted}>Contenu <code id="sprites-gif-mcmeta-name">{names.mcmeta ?? '—'}</code></span>
          <Check id="sprites-gif-interpolate" checked={g.interpolate} onValue={(v) => { store.setGifInterpolate(v); }}>interpolate</Check>
        </div>
        <pre id="sprites-gif-mcmeta" class={styles.code}>{meta ?? ''}</pre>
        <p id="sprites-gif-delays" class={styles.muted}>{delays ? delayInfoText(delays) : ''}</p>
        <div class={styles.actions}>
          <button id="sprites-gif-save-mcmeta" class={styles.button} type="button" disabled={meta === null || names.mcmeta === null}
            onClick={() => { store.saveGifMcmeta(); }}>⬇ .png.mcmeta</button>
          <button id="sprites-gif-zip" class={styles.button} type="button" disabled={err !== null || g.result === null}
            onClick={() => { store.saveGifZip(); }}>{WORDS.zipLabel(g.cat, id)}</button>
          <button id="sprites-gif-verify" class={styles.button} type="button" disabled={g.result === null}
            onClick={() => { void store.verifyGifResult(); }}>Vérifier ce résultat</button>
        </div>
        {preview && g.result ? (
          <div class={styles.strip}>
            <img id="sprites-gif-preview" src={preview} alt="Aperçu de la bande" width={g.result.width} height={g.result.height} />
          </div>
        ) : null}
      </section>
    </div>
  );
}
