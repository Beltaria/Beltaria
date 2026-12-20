// "Palette" tab: recolours the colours chosen on image 1 with the hues of image 2 (replaces the old
// PixelPalette Studio page's interface). The rules are in src/rules/palette; this file only shows the
// store's state and sends the user's actions to it. Every text is rendered as text, never as markup.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  chipText, dimensionsLabel, EMPTY_MAPPING, mappingSummary, sliderLabel, swatchTitle1, swatchTitle2, toleranceLabel, totalColours, variationInfo,
} from '../../../src/rules/palette/labels';
import { sliderNumber, SLIDERS } from '../../../src/rules/palette/limits';
import { activeSeeds, gradientPreview } from '../../../src/rules/palette/mapping';
import { downloadNameOption } from '../../../src/rules/palette/names';
import { BLINK_MS, blinkTick, highlightSelection, hexAtPointer, shouldHighlight } from '../../../src/rules/palette/recolour';
import { familyChips1, familyChips2 } from '../../../src/rules/palette/select';
import {
  applyStep, autoMode2, chooseFamily2, clear2, deselectAll1, invert1, manualMode2, mappingOf, pick1, resetImage1, resetSliders, selectAll1,
  setComparing, setMappingMode, setOverride, setSlider, setZoom, toggle1, toggle2, toggleFamily1, toggleInvertGradient, undo, zoomStep,
  type Panel, type SliderKey,
} from '../../../src/rules/palette/session';
import { displayScale, cssSize, zoomLabel } from '../../../src/rules/palette/zoom';
import type { RgbaImage } from '../../../src/rules/textures/strip';
import { usePalette } from '../../palette/PaletteContext';
import { offered, takePicked } from '../../sprites/browser';
import { Check, cx, FileButton, Range, Select } from './controls';
import local from './Palette.module.css';
import styles from './Sprites.module.css';

/**
 * Swatches and mapping rows drawn at most (the page drew them all: an image of 60k colours froze it).
 * The rest is counted in a line under the list; selection still works through chips, buttons and the
 * pipette.
 */
const MAX_SHOWN = 512;

const MAPPING_MODES = [
  { value: 'preserve_contrast', label: 'Préserver le contraste du modèle (recommandé)' },
  { value: 'source_range', label: 'Calquer l’écart min/max des couleurs de l’image 2' },
  { value: 'uniform', label: 'Répartition linéaire uniforme' },
] as const;

const SLIDER_FIELDS: readonly { readonly key: SliderKey; readonly label: string; readonly suffix: '' | '%' | '°'; readonly hint?: string }[] = [
  { key: 'lightnessOffset', label: 'Luminosité', suffix: '' },
  { key: 'saturationOffset', label: 'Saturation', suffix: '' },
  { key: 'contrastScale', label: 'Contraste / relief', suffix: '%' },
  { key: 'hueShiftDeg', label: 'Hue-shift pixel art', suffix: '°', hint: 'Ombres vers le froid, reflets vers le chaud' },
];

interface CanvasProps {
  readonly id: string;
  readonly label: string;
  readonly image: RgbaImage;
  readonly zoom: number | null;
  readonly onPick?: (hex: string | null) => void;
  readonly onDropFile?: (file: File) => void;
  readonly onCanvas?: (c: HTMLCanvasElement | null) => void;
}

/**
 * One of the three canvases: native size, CSS-zoomed (the page's "Auto" fit or a fixed scale), the
 * colour under the pointer in a badge, optional pipette click and file drop.
 */
function PixelCanvas({ id, label, image, zoom, onPick, onDropFile, onCanvas }: CanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const [boxSize, setBoxSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const b = box.current;
    if (!b) return undefined;
    // The content box (the stage's 16 px padding excluded), so an auto-fitted canvas never overflows
    // it; unchanged sizes keep the same state, so a scrollbar cannot start a measure/render loop.
    const measure = (): void => {
      const w = Math.max(1, b.clientWidth - 32);
      const h = Math.max(1, b.clientHeight - 32);
      setBoxSize((old) => (old.w === w && old.h === h ? old : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => { ro.disconnect(); };
  }, []);

  // Drawn in the same commit as the rest of the screen (a plain effect runs a frame later, so the
  // canvas lagged behind the counters and the status line).
  useLayoutEffect(() => {
    const c = ref.current;
    if (!c) return;
    if (c.width !== image.width) c.width = image.width;
    if (c.height !== image.height) c.height = image.height;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canevas 2D indisponible dans ce navigateur');
    ctx.imageSmoothingEnabled = false;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  }, [image]);

  const scale = boxSize.w > 0 ? displayScale(image.width, image.height, zoom, boxSize.w, boxSize.h) : 1;
  const size = cssSize(image.width, image.height, scale);
  const at = (e: MouseEvent): string | null => {
    const c = ref.current;
    return c ? hexAtPointer(image, c.getBoundingClientRect(), e.clientX, e.clientY) : null;
  };

  return (
    <div
      ref={box}
      class={cx(local.stage, dropping && styles.dropping)}
      onDragOver={onDropFile ? (e) => { e.preventDefault(); setDropping(true); } : undefined}
      onDragLeave={onDropFile ? () => { setDropping(false); } : undefined}
      onDrop={onDropFile ? (e) => {
        e.preventDefault();
        setDropping(false);
        const f = e.dataTransfer?.files[0];
        if (f) onDropFile(f);
      } : undefined}
    >
      <canvas
        id={id}
        ref={(el) => { ref.current = el; onCanvas?.(el); }}
        role="img"
        aria-label={label}
        class={onPick ? local.pickable : undefined}
        style={{ width: `${String(size.width)}px`, height: `${String(size.height)}px` }}
        onMouseMove={(e) => { setHover(at(e)); }}
        onMouseLeave={() => { setHover(null); }}
        onClick={onPick ? (e) => { onPick(at(e)); } : undefined}
      />
      <span class={local.dims}>{dimensionsLabel(image.width, image.height)}</span>
      {hover ? (
        <span class={styles.hover} data-hover={id}>
          <span class={local.hoverBox} style={{ background: hover }} />
          {hover}
        </span>
      ) : null}
    </div>
  );
}

/** Zoom buttons of one canvas; `canvas` is read at click time (the page read the element's sizes then). */
function ZoomBar({ panel, zoom, canvas, label }: { readonly panel: Panel; readonly zoom: number | null; readonly canvas: () => HTMLCanvasElement | null; readonly label: string }) {
  const { store } = usePalette();
  const step = (dir: 'in' | 'out'): void => {
    const c = canvas();
    store.update((s) => zoomStep(s, panel, dir, c?.width ?? 0, c?.clientWidth ?? 0));
  };
  return (
    <div class={local.zoom} role="group" aria-label={`Zoom ${label}`}>
      <button class={styles.button} type="button" data-zoom={`${panel}-out`} aria-label={`Zoom arrière ${label}`} onClick={() => { step('out'); }}>−</button>
      <output class={local.zoomLabel} data-zoom-label={panel}>{zoomLabel(zoom)}</output>
      <button class={styles.button} type="button" data-zoom={`${panel}-in`} aria-label={`Zoom avant ${label}`} onClick={() => { step('in'); }}>+</button>
      <button class={styles.button} type="button" data-zoom={`${panel}-1x`} title="Taille réelle 1:1" onClick={() => { store.update((s) => setZoom(s, panel, 1)); }}>1:1</button>
      <button class={styles.button} type="button" data-zoom={`${panel}-fit`} onClick={() => { store.update((s) => setZoom(s, panel, null)); }}>Auto</button>
    </div>
  );
}

function More({ total }: { readonly total: number }) {
  return total > MAX_SHOWN ? <p class={styles.muted}>{`… et ${String(total - MAX_SHOWN)} autres (affichage limité à ${String(MAX_SHOWN)}).`}</p> : null;
}

export function PalettePanel({ active }: { readonly active: boolean }) {
  const { state, store } = usePalette();
  const s = state.session;
  const [blinkPhase, setBlinkPhase] = useState(false);
  const [custom, setCustom] = useState('#d946ef');
  // The canvas elements, for the zoom buttons. A ref, never state: a ref callback runs on every render
  // (null, then the element), so storing it in state would re-render forever.
  const canvases = useRef<Partial<Record<Panel, HTMLCanvasElement | null>>>({});

  // The page's blink timer: the phase flips every 450 ms while the box is ticked and something is
  // selected; only while this tab is shown.
  const selected1 = s.selected1.size;
  useEffect(() => {
    if (!active || !state.blink) { setBlinkPhase(false); return undefined; }
    const t = setInterval(() => { setBlinkPhase((p) => blinkTick(true, p, selected1)); }, BLINK_MS);
    return () => { clearInterval(t); };
  }, [active, state.blink, selected1]);

  // Ctrl+V of an image while this tab is shown goes to image 1, as on the page. The listener also reads
  // `active` as of the last render: the effect's cleanup runs a frame after the tab changes.
  const activeNow = useRef(active);
  activeNow.current = active;
  useEffect(() => {
    if (!active) return undefined;
    const onPaste = (e: ClipboardEvent): void => {
      if (!activeNow.current) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const it of items) {
        if (it.type.startsWith('image/')) {
          const file = it.getAsFile();
          if (file) void store.importImage(1, offered(file));
          break;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('paste', onPaste); };
  }, [active, store]);

  const keep = (panel: Panel) => (c: HTMLCanvasElement | null): void => { canvases.current[panel] = c; };
  const canvasOf = (panel: Panel) => (): HTMLCanvasElement | null => canvases.current[panel] ?? null;

  const image1 = s.image1;
  const shown1 = image1 && shouldHighlight(state.blink, blinkPhase, selected1) ? highlightSelection(image1, s.selected1) : image1;
  const chips1 = familyChips1(s.palette1, s.selected1);
  const chips2 = familyChips2(s.palette2, s.selected2);
  const mapping = mappingOf(s);
  const rows = [...mapping.keys()].flatMap((hex) => { const c = s.palette1.get(hex); return c ? [c] : []; }).sort((a, b) => a.lab.L - b.lab.L);
  const name = downloadNameOption(s.fileName1);
  const notice = state.notice;
  const comparing = (on: boolean): void => { if (on !== s.comparing) store.update((x) => setComparing(x, on)); };

  return (
    <>
      <div class={styles.panel}>
        <div class={styles.actions}>
          <button id="palette-demo" class={styles.button} type="button" onClick={() => { store.reloadDemo(); }}>Charger la démo</button>
          <button id="palette-three-passes" class={styles.button} type="button" title="Exemple : la lame en violet, les ornements en or, le manche en rouge"
            onClick={() => { store.threePassDemo(); }}>Démo 3 passes</button>
          <Check id="palette-blink" checked={state.blink} onValue={(v) => { store.setBlink(v); }}>Clignoter la sélection (image 1)</Check>
        </div>
        <p id="palette-status" class={styles.status} role="status" aria-live="polite" data-tone={notice ? toneOf(notice.kind) : undefined} data-seq={notice?.seq}>
          {notice ? notice.text : 'Recolorie les couleurs choisies de l’image 1 avec les teintes de l’image 2. Glissez-déposez sur les aperçus, ou Ctrl+V pour l’image 1.'}
        </p>
      </div>

      <div class={styles.columns}>
        <section class={styles.panel} aria-labelledby="palette-one-title">
          <h2 id="palette-one-title">1. Image à modifier</h2>
          <div class={styles.actions}>
            <FileButton id="palette-file-1" label={state.loading1 ? 'Lecture…' : 'Importer l’image 1'} accept="image/*" primary
              onFiles={(input) => { const [file] = takePicked(input); if (file) void store.importImage(1, file); }} />
            <button id="palette-undo" class={styles.button} type="button" disabled={s.history.length === 0} title="Annuler la dernière étape"
              onClick={() => { store.step(undo); }}>↩ Annuler</button>
            <button id="palette-reset-1" class={styles.button} type="button" title="Revenir à l’image 1 d’origine" onClick={() => { store.step(resetImage1); }}>Réinit.</button>
          </div>
          {shown1 ? (
            <PixelCanvas id="palette-canvas-1" label="Image 1 : cliquez une couleur pour la sélectionner" image={shown1} zoom={s.zoom.image1}
              onPick={(hex) => { store.update((x) => pick1(x, hex, state.tolerance)); }}
              onDropFile={(f) => { void store.importImage(1, offered(f)); }} onCanvas={keep('image1')} />
          ) : null}
          <ZoomBar panel="image1" zoom={s.zoom.image1} canvas={canvasOf('image1')} label="image 1" />
          <div class={local.head}>
            <p class={styles.groupLabel}>Familles de teintes</p>
            <span id="palette-total-1" class={styles.muted}>{totalColours(s.palette1.size)}</span>
          </div>
          <div id="palette-chips-1" class={styles.chips}>
            {chips1.map((c) => (
              <button key={c.family.id} class={styles.chip} type="button" aria-pressed={c.active} onClick={() => { store.update((x) => toggleFamily1(x, c.family.id)); }}>
                <span class={styles.dot} style={{ background: c.family.badge }} />
                {chipText(c.family.name, c.hexes.length)}
              </button>
            ))}
          </div>
          <div class={styles.fields}>
            <Range id="palette-tolerance" label="Tolérance du clic" value={state.tolerance} min={SLIDERS.tolerance.min} max={SLIDERS.tolerance.max}
              shown={toleranceLabel(state.tolerance)} onValue={(v) => { store.setTolerance(v); }} />
          </div>
          <div class={styles.actions}>
            <button id="palette-select-all" class={styles.button} type="button" onClick={() => { store.update(selectAll1); }}>Tout sélectionner</button>
            <button id="palette-invert" class={styles.button} type="button" onClick={() => { store.update(invert1); }}>Inverser</button>
            <button id="palette-deselect-all" class={styles.button} type="button" onClick={() => { store.update(deselectAll1); }}>Tout désélectionner</button>
          </div>
          <div class={local.head}>
            <h3>Couleurs sélectionnées <span id="palette-count-1" class={local.count}>{String(selected1)}</span></h3>
            <span class={styles.muted}>Triées par luminosité ↑</span>
          </div>
          <div id="palette-swatches-1" class={styles.swatches}>
            {[...s.palette1.values()].slice(0, MAX_SHOWN).map((c) => (
              <button key={c.hex} class={styles.swatch} type="button" style={{ background: c.hex }} aria-pressed={s.selected1.has(c.hex)}
                title={swatchTitle1(c)} aria-label={swatchTitle1(c)} data-hex={c.hex} onClick={() => { store.update((x) => toggle1(x, c.hex)); }} />
            ))}
          </div>
          <More total={s.palette1.size} />
        </section>

        <section class={styles.panel} aria-labelledby="palette-two-title">
          <h2 id="palette-two-title">2. Pipette à couleurs</h2>
          <div class={styles.actions}>
            <FileButton id="palette-file-2" label={state.loading2 ? 'Lecture…' : 'Importer l’image 2'} accept="image/*"
              onFiles={(input) => { const [file] = takePicked(input); if (file) void store.importImage(2, file); }} />
          </div>
          {s.image2 ? (
            <PixelCanvas id="palette-canvas-2" label="Image 2 : cliquez une couleur pour l’ajouter ou la retirer de la rampe" image={s.image2} zoom={s.zoom.image2}
              onPick={(hex) => { store.update((x) => toggle2(x, hex)); }}
              onDropFile={(f) => { void store.importImage(2, offered(f)); }} onCanvas={keep('image2')} />
          ) : null}
          <ZoomBar panel="image2" zoom={s.zoom.image2} canvas={canvasOf('image2')} label="image 2" />
          <div class={styles.segmented} role="group" aria-label="Choix des couleurs de l’image 2">
            <button id="palette-mode-auto" class={styles.button} type="button" aria-pressed={s.mode2 === 'auto'} onClick={() => { store.update(autoMode2); }}>Automatique</button>
            <button id="palette-mode-manual" class={styles.button} type="button" aria-pressed={s.mode2 === 'manual'} onClick={() => { store.step(manualMode2); }}>Pipette manuelle</button>
          </div>
          <div class={local.head}>
            <p class={styles.groupLabel}>Groupes de teintes détectés</p>
            <button id="palette-clear-2" class={styles.button} type="button" onClick={() => { store.update(clear2); }}>Tout désélectionner</button>
          </div>
          <div id="palette-chips-2" class={styles.chips}>
            {chips2.map((c) => (
              <button key={c.family.id} class={styles.chip} type="button" aria-pressed={c.active} onClick={() => { store.update((x) => chooseFamily2(x, c.family.id)); }}>
                <span class={styles.dot} style={{ background: c.family.badge }} />
                {chipText(c.family.name, c.hexes.length)}
              </button>
            ))}
          </div>
          <div class={local.head}>
            <h3>Couleurs sources <span id="palette-count-2" class={local.count}>{String(s.selected2.size)}</span></h3>
            <span id="palette-variation" class={styles.muted}>{variationInfo(selected1, s.selected2.size)}</span>
          </div>
          <div class={local.rampRow}>
            <div id="palette-ramp" class={local.ramp} style={{ background: gradientPreview(activeSeeds(s.palette2, s.selected2, s.settings.invertGradient)) }}
              role="img" aria-label="Aperçu de la rampe de couleurs" />
            <input id="palette-custom-colour" class={styles.colour} type="color" aria-label="Couleur à ajouter" value={custom}
              onInput={(e) => { setCustom(e.currentTarget.value); }} />
            <button id="palette-add-colour" class={styles.button} type="button" onClick={() => { store.addCustomColour(custom); }}>+ Couleur</button>
          </div>
          <div id="palette-swatches-2" class={styles.swatches}>
            {[...s.palette2.values()].slice(0, MAX_SHOWN).map((c) => (
              <button key={c.hex} class={styles.swatch} type="button" style={{ background: c.hex }} aria-pressed={s.selected2.has(c.hex)}
                title={swatchTitle2(c.hex)} aria-label={swatchTitle2(c.hex)} data-hex={c.hex} onClick={() => { store.update((x) => toggle2(x, c.hex)); }} />
            ))}
          </div>
          <More total={s.palette2.size} />
        </section>

        <section class={styles.panel} aria-labelledby="palette-result-title">
          <h2 id="palette-result-title">3. Résultat</h2>
          <div class={styles.actions}>
            <button id="palette-compare" class={styles.button} type="button" aria-pressed={s.comparing}
              title="Maintenir pour voir l’image 1 avant recoloration (souris, toucher, Espace ou Entrée)"
              onPointerDown={(e) => { e.preventDefault(); comparing(true); }}
              onPointerUp={() => { comparing(false); }} onPointerLeave={() => { comparing(false); }} onPointerCancel={() => { comparing(false); }}
              onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); comparing(true); } }}
              onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') comparing(false); }}
              onBlur={() => { comparing(false); }}
              onContextMenu={(e) => { e.preventDefault(); }}>
              👁 Maintenir : avant
            </button>
          </div>
          {s.result ? (
            <PixelCanvas id="palette-canvas-result" label="Résultat recoloré" image={s.result} zoom={s.zoom.result} onCanvas={keep('result')} />
          ) : null}
          <ZoomBar panel="result" zoom={s.zoom.result} canvas={canvasOf('result')} label="résultat" />
          <div class={styles.actions}>
            <button id="palette-apply" class={styles.button} type="button" onClick={() => { store.step(applyStep); }}>✔ Appliquer et continuer</button>
            <button id="palette-download" class={styles.primary} type="button" disabled={!s.result} onClick={() => { void store.download(); }}>⬇ Télécharger PNG</button>
          </div>
          <div class={styles.fields}>
            <Select id="palette-name" label="Nom du PNG" value={state.nameChoice}
              options={[
                { value: 'original', label: name.text, disabled: name.disabled },
                { value: 'dims', label: 'pixelpalette_<L>x<H>.png' },
              ]}
              onValue={(v) => { store.setNameChoice(v); }} />
          </div>

          <div class={local.head}>
            <h3>Réglages des variations</h3>
            <div class={styles.actions}>
              <button id="palette-invert-gradient" class={styles.button} type="button" aria-pressed={s.settings.invertGradient}
                onClick={() => { store.update(toggleInvertGradient); }}>⇄ Inverser le dégradé</button>
              <button id="palette-reset-sliders" class={styles.button} type="button" onClick={() => { store.update(resetSliders); }}>Réinit.</button>
            </div>
          </div>
          <div class={styles.fields}>
            <Select id="palette-mode" label="Distribution" value={s.settings.mappingMode} options={MAPPING_MODES}
              onValue={(v) => { store.update((x) => setMappingMode(x, v)); }} />
          </div>
          <div class={styles.fields}>
            {SLIDER_FIELDS.map((f) => (
              <Range key={f.key} id={`palette-${f.key}`} label={f.label} value={s.settings[f.key]} min={SLIDERS[f.key].min} max={SLIDERS[f.key].max}
                shown={sliderLabel(s.settings[f.key], f.suffix)} {...(f.hint ? { hint: f.hint } : {})}
                onValue={(v) => { store.update((x) => setSlider(x, f.key, sliderNumber(String(v)))); }} />
            ))}
          </div>

          <div class={local.head}>
            <h3>Correspondance</h3>
            <span id="palette-mapping-summary" class={styles.muted}>{mappingSummary(selected1, mapping.size)}</span>
          </div>
          {rows.length === 0 ? <p id="palette-mapping-empty" class={styles.muted}>{EMPTY_MAPPING}</p> : (
            <ul id="palette-mapping" class={local.mapping}>
              {rows.slice(0, MAX_SHOWN).map((c) => {
                const target = mapping.get(c.hex) ?? c.hex;
                return (
                  <li key={c.hex} data-src={c.hex}>
                    <span class={local.chipColour} style={{ background: c.hex }} title={`Couleur d’origine : ${c.hex}`} />
                    <span aria-hidden="true">➔</span>
                    <input class={styles.colour} type="color" value={target.toLowerCase()}
                      aria-label={`Ajuster la teinte qui remplace ${c.hex} (${target})`}
                      onInput={(e) => { const v = e.currentTarget.value; store.update((x) => setOverride(x, c.hex, v)); }} />
                    <span class={local.hex}>{target}</span>
                  </li>
                );
              })}
            </ul>
          )}
          <More total={rows.length} />
        </section>
      </div>
    </>
  );
}

function toneOf(kind: 'success' | 'warn' | 'info'): 'ok' | 'warn' | undefined {
  return kind === 'success' ? 'ok' : kind === 'warn' ? 'warn' : undefined;
}
