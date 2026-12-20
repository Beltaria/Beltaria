// "Recolorer": the old fusion page's tool. An armour texture (a file, or a layer of the set) takes the exact
// palette of an ingot; the result is downloaded under the chosen name, never written into a folder.
import { useEffect, useState } from 'preact/hooks';
import { ADJUSTMENT_RANGES, type Adjustments } from '../../../src/rules/fusion/adjust';
import {
  adjustmentText,
  DOWNLOAD_OPTIONS,
  downloadHint,
  imageSizeText,
  MODE_DESCRIPTIONS,
  MODE_LABELS,
  NO_IMAGE_SIZE,
  paletteCountText,
  swatchLabel,
  swatchTitle,
} from '../../../src/rules/fusion/names';
import { TRANSFER_MODES } from '../../../src/rules/fusion/transfer';
import { useArmor } from '../../armor/ArmorContext';
import { downloadPng } from '../../armor/download';
import { currentDownloadName, type FusionImage } from '../../armor/fusion';
import {
  BADGE,
  COMPARE_HELD,
  COMPARE_IDLE,
  fusionFromSet,
  PALETTE_EMPTY,
  RESULT_EMPTY_TEXT,
  RESULT_EMPTY_TITLE,
} from '../../armor/wording';
import type { OfferedFile } from '../../glyphs/loader';
import { offeredFromFile, takePicked } from '../../glyphs/dom-files';
import { PixelCanvas } from './controls';
import styles from './Armor.module.css';

const ACCEPT = 'image/png, image/jpeg, image/webp';

const SLIDERS: readonly { readonly key: keyof Adjustments; readonly label: string }[] = [
  { key: 'hue', label: 'Teinte' },
  { key: 'sat', label: 'Saturation' },
  { key: 'bri', label: 'Luminosité' },
  { key: 'con', label: 'Contraste' },
];

interface SourceBoxProps {
  readonly id: string;
  readonly title: string;
  readonly image: FusionImage | null;
  readonly onFile: (file: OfferedFile) => void;
}

/** One source image: a picker that also takes a dropped file, and the image as loaded. */
function SourceBox({ id, title, image, onFile }: SourceBoxProps) {
  const [dragging, setDragging] = useState(false);
  const onDrop = (e: DragEvent): void => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files[0];
    if (file) onFile(offeredFromFile(file, file.name));
  };
  return (
    <div class={styles.source}>
      <span class={styles.label}>{title}</span>
      <input
        id={id}
        class="sr-only"
        type="file"
        accept={ACCEPT}
        onChange={(e) => {
          const file = takePicked(e.currentTarget)[0];
          if (file) onFile(file);
        }}
      />
      <label
        for={id}
        class={dragging ? styles.sourceDropping : styles.sourceBox}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => { setDragging(false); }}
        onDrop={onDrop}
      >
        {image ? (
          <PixelCanvas image={image.image} id={id.replace('input-', 'preview-')} class={styles.sourcePixels} label={title + ' : ' + image.name} />
        ) : (
          <span class={styles.sourceEmpty}>Charger<br />PNG / JPEG</span>
        )}
      </label>
      {image && <span class={styles.fileName}>{image.name}</span>}
    </div>
  );
}

export function RecolorPanel() {
  const { state, store } = useArmor();
  const f = state.fusion;
  const [held, setHeld] = useState(false);
  const result = f.result;

  // Hold to compare: a pointer press anywhere ends on its release; keyboard Space or Enter on the button.
  useEffect(() => {
    if (!held) return;
    const release = (): void => { setHeld(false); };
    window.addEventListener('pointerup', release);
    return () => { window.removeEventListener('pointerup', release); };
  }, [held]);
  const showing = held && f.armor !== null && result !== null;

  const setLayers = [...state.set.files].filter(([name, file]) => file.image !== null && /^layer(_\d+)?\.png$/.test(name));
  const total = f.palette.reduce((sum, c) => sum + c.count, 0);
  const activeCount = f.enabled.filter(Boolean).length;
  const name = currentDownloadName(f);

  return (
    <>
      <div class={styles.actions}>
        <span id="status-badge" class={styles.badge} data-badge={f.badge} role="status" aria-live="polite">{BADGE[f.badge]}</span>
      </div>
      {f.notice !== null && <p id="fusion-notice" class={styles.status} data-state="error" role="alert">{f.notice}</p>}
      <div class={styles.sources}>
        <SourceBox id="input-armor" title="Armure de base" image={f.armor} onFile={(file) => { void store.loadFusionArmor(file); }} />
        <SourceBox id="input-ingot" title="Lingot (couleur)" image={f.ingot} onFile={(file) => { void store.loadFusionIngot(file); }} />
      </div>
      {setLayers.length > 0 && (
        <div class={styles.actions}>
          {setLayers.map(([layer, file]) => (
            <button key={layer} type="button" class={styles.button} onClick={() => { store.useSetLayer(layer); }} title={fusionFromSet(file.label)}>
              Recolorer {layer} du set
            </button>
          ))}
        </div>
      )}
      <fieldset class={styles.controls} disabled={result === null}>
        <legend class={styles.label}>Transfert de palette et ajustements (actifs une fois les deux images chargées)</legend>
        <div class={styles.actions}>
          <div class={styles.modes} role="group" aria-label="Méthode de correspondance des couleurs">
            {TRANSFER_MODES.map((mode) => (
              <button key={mode} type="button" class={styles.modeButton} data-mode={mode} aria-pressed={f.mode === mode} onClick={() => { store.setMode(mode); }}>
                {MODE_LABELS[mode]}
              </button>
            ))}
          </div>
          <button id="btn-reset" type="button" class={styles.button} onClick={() => { store.resetFusion(); }}>Réinitialiser</button>
        </div>
        <p id="mode-desc" class={styles.muted}>{MODE_DESCRIPTIONS[f.mode]}</p>
        <div class={styles.actions}>
          <label class={styles.toggle}>
            <input id="opt-normalize" type="checkbox" checked={f.normalize} disabled={f.mode === 'quantile'} onChange={(e) => { store.setNormalize(e.currentTarget.checked); }} />
            Adapter la plage (Min→Max)
          </label>
          <label class={styles.toggle}>
            <input id="opt-invert" type="checkbox" checked={f.invert} onChange={(e) => { store.setInvert(e.currentTarget.checked); }} />
            Inverser sombre/clair
          </label>
        </div>
        <div class={styles.actions}>
          <span class={styles.label}>Palette extraite (sombre → clair)</span>
          <span id="palette-count" class={styles.muted}>{paletteCountText(f.palette.length, activeCount)}</span>
          {activeCount !== f.palette.length && (
            <button id="btn-enable-all" type="button" class={styles.button} onClick={() => { store.enableAll(); }}>Tout activer</button>
          )}
        </div>
        <div id="palette-swatches" class={styles.swatches}>
          {f.palette.length === 0 ? <span class={styles.muted}>{PALETTE_EMPTY}</span> : f.palette.map((c, i) => {
            const on = f.enabled[i] ?? false;
            return (
              <button
                key={c.hex + String(i)}
                type="button"
                class={styles.swatch}
                style={{ backgroundColor: c.hex }}
                title={swatchTitle(c, total, on)}
                aria-label={swatchLabel(c, total)}
                aria-pressed={on}
                onClick={() => { store.toggleSwatch(i); }}
              />
            );
          })}
        </div>
        <p class={styles.muted}>Cliquez sur une couleur pour l’exclure ou la réactiver (utile pour ignorer un contour ou un manche).</p>
        <div class={styles.sliders}>
          {SLIDERS.map(({ key, label }) => {
            const [min, max] = ADJUSTMENT_RANGES[key];
            return (
              <label key={key} class={styles.slider}>
                <span class={styles.sliderHead}><span>{label}</span><span id={'val-' + key}>{adjustmentText(key, f.adjust[key])}</span></span>
                <input id={'slider-' + key} type="range" min={min} max={max} value={f.adjust[key]} onInput={(e) => { store.setAdjustment(key, Number(e.currentTarget.value)); }} />
              </label>
            );
          })}
        </div>
      </fieldset>
      <div class={styles.actions}>
        <button
          id="btn-compare"
          type="button"
          class={showing ? styles.primary : styles.button}
          disabled={result === null}
          aria-pressed={showing}
          title="Maintenez pour voir l'image de base"
          onPointerDown={() => { setHeld(true); }}
          onPointerCancel={() => { setHeld(false); }}
          onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setHeld(true); } }}
          onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') setHeld(false); }}
        >
          {showing ? COMPARE_HELD : COMPARE_IDLE}
        </button>
        <span id="image-size" class={styles.muted}>{result ? imageSizeText(result.width, result.height) : NO_IMAGE_SIZE}</span>
      </div>
      <div class={styles.result}>
        {result && f.armor ? (
          <PixelCanvas image={showing ? f.armor.image : result} id="preview-canvas" class={styles.resultPixels} label={showing ? 'Armure d’origine' : 'Armure recolorée'} />
        ) : (
          <div id="preview-placeholder" class={styles.placeholder}>
            <strong>{RESULT_EMPTY_TITLE}</strong>
            <span>{RESULT_EMPTY_TEXT}</span>
          </div>
        )}
      </div>
      <button id="btn-download" type="button" class={styles.primary} disabled={result === null} onClick={() => { if (result) downloadPng(name, result); }}>
        Télécharger la texture
      </button>
      <label class={styles.label} for="download-name">Nom du fichier téléchargé</label>
      <select id="download-name" class={styles.input} value={f.choice} onChange={(e) => { store.setChoice(e.currentTarget.value); }}>
        {DOWNLOAD_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <p id="download-hint" class={styles.muted}>{downloadHint(name)}</p>
    </>
  );
}
