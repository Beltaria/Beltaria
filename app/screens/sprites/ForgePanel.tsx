// "Animer un item" tab: the animation forge (replaces the old AnimForge page's interface). The rules are
// in src/rules/textures; this file only shows the store's state and sends the user's actions to it.
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { buildTargetMask, PRESETS, stripBadges, stripDisplayScale, type PaletteColour } from '../../../src/rules/textures/effects';
import { CATEGORIES, folderHint, nonSquareWarning, ORE_HOSTS } from '../../../src/rules/textures/names';
import { entryProblemText } from '../../sprites/boundary';
import { offered, takePicked } from '../../sprites/browser';
import { useSprites } from '../../sprites/SpritesContext';
import { WORDS } from '../../sprites/wording';
import { Check, cx, FileButton, Notices, Range, Select } from './controls';
import { ForgePreview } from './ForgePreview';
import styles from './Sprites.module.css';

const PRESET_LABELS: Readonly<Record<keyof typeof PRESETS, string>> = {
  glint_sparkles: '✨ Glint Tête + Étincelles',
  sanguine_drips: '🩸 Sanguinaire (Gouttes + Reflet)',
  rising_embers: '🔥 Braises & Aura Dorée',
  cryo_orbit: '❄️ Orbite Cryolithe',
};

const MASK_MODES = [
  { id: 'color', label: '🎨 Par Couleurs (Tête/Lame)' },
  { id: 'head_geo', label: '📐 Haut / Diagonale' },
  { id: 'all', label: '🌟 Tout l’item' },
] as const;

const GLINT_SWATCHES = [
  { hex: '#FFFFFF', title: 'Blanc Pur' },
  { hex: '#FDE68A', title: 'Or Divin' },
  { hex: '#F5D0FE', title: 'Améthyste Clair' },
  { hex: '#FDA4AF', title: 'Éclat Sanguinaire' },
  { hex: '#A5F3FC', title: 'Glace Cryolithe' },
  { hex: '#BEF264', title: 'Acide Viridium' },
] as const;

const PARTICLE_THEMES = [
  { label: 'Améthyste', c1: '#E879F9', c2: '#FDE047' },
  { label: 'Sanguin', c1: '#F43F5E', c2: '#881337' },
  { label: 'Or', c1: '#FBBF24', c2: '#FEF08A' },
  { label: 'Cryo', c1: '#38BDF8', c2: '#E0F2FE' },
  { label: 'Poison', c1: '#4ADE80', c2: '#BEF264' },
] as const;

interface Family {
  readonly id: string;
  readonly name: string;
  readonly badge: string;
  readonly order: number;
  readonly hexes: string[];
}

function families(palette: ReadonlyMap<string, PaletteColour>): Family[] {
  const map = new Map<string, Family>();
  for (const c of palette.values()) {
    const f = map.get(c.family.id) ?? { ...c.family, hexes: [] };
    f.hexes.push(c.hex);
    map.set(c.family.id, f);
  }
  return [...map.values()].sort((a, b) => a.order - b.order);
}

export function ForgePanel({ active }: { readonly active: boolean }) {
  const { state, store } = useSprites();
  const f = state.forge;
  const s = f.settings;
  const result = store.forgeResult();
  const names = store.forgeNames();
  const mcmeta = store.forgeMcmetaText();
  const id = f.id.trim();
  const idError = entryProblemText(f.cat, id, names);
  const square = nonSquareWarning(f.image.width, f.image.height);
  const badges = stripBadges(f.image.width, f.image.height, result.frames.length);
  const showMask = f.showMask;
  const setShowMask = (v: boolean): void => { store.setForgeView({ showMask: v }); };
  const mask = useMemo(
    () => (showMask ? buildTargetMask(f.image, s, f.targeted) : null),
    [showMask, f.image, s.maskMode, s.geoDirection, s.geoThreshold, s.geoExcludeDark, f.targeted],
  );
  const fams = useMemo(() => families(f.palette), [f.palette]);
  const guides = f.guides;
  const setGuides = (v: boolean): void => { store.setForgeView({ guides: v }); };
  const stripRef = useRef<HTMLCanvasElement>(null);

  // The whole strip, with optional frame separators (never in the exported PNG).
  useEffect(() => {
    const c = stripRef.current;
    if (!c) return;
    const st = result.strip;
    c.width = st.width;
    c.height = st.height;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canevas 2D indisponible dans ce navigateur');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(st.data), st.width, st.height), 0, 0);
    if (guides) {
      ctx.fillStyle = 'rgba(168, 85, 247, 0.45)';
      const fh = f.image.height;
      for (let k = 1; k < result.frames.length; k++) ctx.fillRect(0, k * fh, st.width, 1);
    }
    const z = stripDisplayScale(st.width);
    c.style.width = `${String(st.width * z)}px`;
    c.style.height = `${String(st.height * z)}px`;
  }, [result, guides, f.image.height]);

  // Ctrl+V of an image while this tab is shown, as on the old page.
  useEffect(() => {
    if (!active) return undefined;
    const onPaste = (e: ClipboardEvent): void => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const it of items) {
        if (it.type.startsWith('image/')) {
          const file = it.getAsFile();
          if (file) void store.importImage(offered(file));
          break;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('paste', onPaste); };
  }, [active, store]);

  const numberedOk = CATEGORIES.find((c) => c.id === f.cat)?.numbered ?? false;

  return (
    <>
      <div class={styles.panel}>
        <p class={styles.groupLabel}>Presets</p>
        <div class={styles.actions}>
          {(Object.keys(PRESET_LABELS) as (keyof typeof PRESETS)[]).map((p) => (
            <button key={p} class={styles.button} type="button" data-preset={p} onClick={() => { store.applyPreset(p); }}>{PRESET_LABELS[p]}</button>
          ))}
          <button id="sprites-forge-seed" class={styles.button} type="button" title="Générer un nouveau placement aléatoire des particules" onClick={() => { store.newSeed(); }}>
            🎲 Varier Particules
          </button>
        </div>
        <Notices id="sprites-forge-notices" notices={f.notices} />
      </div>
      <div class={styles.columns}>
        <div class={styles.column}>
          <section class={styles.panel} aria-labelledby="sprites-forge-base-title">
            <h2 id="sprites-forge-base-title">Image de base</h2>
            <p class={styles.muted}>Importez votre item (ou glissez-déposez sur l’aperçu / Ctrl+V). Il garde sa taille.</p>
            <div class={styles.actions}>
              <button id="sprites-forge-demo-pickaxe" class={styles.button} type="button" onClick={() => { store.loadDemo('pickaxe'); }}>⛏️ Pioche Démo</button>
              <button id="sprites-forge-demo-sword" class={styles.button} type="button" onClick={() => { store.loadDemo('sword'); }}>⚔️ Épée Démo</button>
              <FileButton id="sprites-forge-file" label="📂 Importer une image" accept="image/*" primary
                onFiles={(input) => { const [file] = takePicked(input); if (file) void store.importImage(file); }} />
            </div>
            <div class={styles.fields}>
              <Range id="sprites-forge-frames" label="Nombre de frames" value={s.frameCount} min={4} max={32}
                shown={WORDS.frameCount(s.frameCount)} hint="Hauteur totale = hauteur image × frames"
                onValue={(v) => { store.setSettings({ frameCount: v || 10 }); }} />
              <Range id="sprites-forge-frametime" label="Vitesse MC (frametime)" value={s.frameTimeTicks} min={1} max={10}
                shown={WORDS.frameTime(s.frameTimeTicks)} hint="1 tick Minecraft = 50 ms (20 FPS max)"
                onValue={(v) => { store.setSettings({ frameTimeTicks: v || 2 }); }} />
            </div>
          </section>

          <section class={styles.panel} aria-labelledby="sprites-forge-mask-title">
            <h2 id="sprites-forge-mask-title">Zone ciblée</h2>
            <p class={styles.muted}>Où s’appliquent le reflet, l’aura et l’émanation des particules.</p>
            <Check id="sprites-forge-show-mask" checked={showMask} onValue={setShowMask}>Voir masque</Check>
            <div class={styles.segmented} role="group" aria-label="Mode de ciblage">
              {MASK_MODES.map((m) => (
                <button key={m.id} class={styles.button} type="button" data-mask={m.id} aria-pressed={s.maskMode === m.id}
                  onClick={() => { store.setSettings({ maskMode: m.id }); }}>{m.label}</button>
              ))}
            </div>
            <div id="sprites-forge-mask-colours" hidden={s.maskMode !== 'color'} class={styles.column}>
              <p class={styles.muted}>Cliquez sur une famille, une couleur, ou directement sur l’aperçu :</p>
              <div class={styles.actions}>
                <button id="sprites-forge-all-colours" class={styles.button} type="button" onClick={() => { store.targetAll(); }}>Tout</button>
                <button id="sprites-forge-no-outline" class={styles.button} type="button" onClick={() => { store.targetAllButOutline(); }}>Sans contours</button>
              </div>
              <div id="sprites-forge-families" class={styles.chips}>
                {fams.map((fam) => (
                  <button key={fam.id} class={styles.chip} type="button" aria-pressed={fam.hexes.every((h) => f.targeted.has(h))}
                    onClick={() => { store.toggleFamily(fam.id); }}>
                    <span class={styles.dot} style={{ background: fam.badge }} />
                    {`${fam.name} (${String(fam.hexes.length)})`}
                  </button>
                ))}
              </div>
              <div id="sprites-forge-swatches" class={styles.swatches}>
                {[...f.palette.values()].map((c) => (
                  <button key={c.hex} class={styles.swatch} type="button" style={{ background: c.hex }}
                    aria-pressed={f.targeted.has(c.hex)}
                    title={`${c.hex} — Cliquez pour inclure/exclure cette couleur de la zone animée`}
                    aria-label={`${c.hex} (${String(c.count)} px)`}
                    onClick={() => { store.toggleColour(c.hex); }} />
                ))}
              </div>
            </div>
            <div id="sprites-forge-mask-geo" hidden={s.maskMode !== 'head_geo'} class={styles.column}>
              <Select id="sprites-forge-geo-direction" label="Direction de la tête de l’item" value={s.geoDirection}
                options={[
                  { value: 'top_right', label: 'Haut-Droite (Pioche / Épée / Hache)' },
                  { value: 'top_left', label: 'Haut-Gauche (Faux / Arc)' },
                  { value: 'top_only', label: 'Haut vertical uniquement' },
                ]}
                onValue={(v) => { store.setSettings({ geoDirection: v }); }} />
              <Range id="sprites-forge-geo-threshold" label="Seuil de coupure (exclure le manche)" value={s.geoThreshold} min={15} max={90}
                shown={WORDS.percent(s.geoThreshold)} onValue={(v) => { store.setSettings({ geoThreshold: v || 52 }); }} />
              <Check id="sprites-forge-geo-dark" checked={s.geoExcludeDark} onValue={(v) => { store.setSettings({ geoExcludeDark: v }); }}>
                Exclure automatiquement les contours noirs très sombres du reflet
              </Check>
            </div>
          </section>

          <section class={styles.panel} aria-labelledby="sprites-forge-effects-title">
            <h2 id="sprites-forge-effects-title">Effets</h2>
            <div class={styles.effect}>
              <div class={styles.effectHead}>
                <Check id="sprites-forge-glint" checked={s.enableGlint} onValue={(v) => { store.setSettings({ enableGlint: v }); }}>✨ Effet 1 — Reflet balayant</Check>
                <input id="sprites-forge-glint-colour" class={styles.colour} type="color" aria-label="Couleur du reflet" title="Couleur du reflet"
                  value={s.glintColor.toLowerCase()} onInput={(e) => { store.setSettings({ glintColor: e.currentTarget.value.toUpperCase() }); }} />
              </div>
              <div hidden={!s.enableGlint} class={styles.column}>
                <div class={styles.fields}>
                  <Select id="sprites-forge-glint-angle" label="Angle du balayage" value={s.glintAngle}
                    options={[
                      { value: 'diag_1', label: 'Diagonale 45° (Haut-Gauche ➔ Bas-Droite)' },
                      { value: 'diag_2', label: 'Diagonale -45° (Manche ➔ Pointe)' },
                      { value: 'horizontal', label: 'Horizontal (Gauche ➔ Droite)' },
                      { value: 'vertical', label: 'Vertical (Haut ➔ Bas)' },
                    ]}
                    onValue={(v) => { store.setSettings({ glintAngle: v }); }} />
                  <Select id="sprites-forge-glint-style" label="Style de rendu" value={s.glintStyle}
                    options={[
                      { value: 'pixel_crisp', label: 'Pixel-Art Net (Paliers francs)' },
                      { value: 'smooth_add', label: 'Éclat Doux & Lumineux' },
                    ]}
                    onValue={(v) => { store.setSettings({ glintStyle: v }); }} />
                </div>
                <div class={styles.fields}>
                  <Range id="sprites-forge-glint-width" label="Largeur du reflet" value={s.glintWidth} min={2} max={14}
                    shown={WORDS.px(s.glintWidth)} onValue={(v) => { store.setSettings({ glintWidth: v || 5 }); }} />
                  <Range id="sprites-forge-glint-intensity" label="Intensité d’éclat" value={s.glintIntensity} min={15} max={100}
                    shown={WORDS.percent(s.glintIntensity)} onValue={(v) => { store.setSettings({ glintIntensity: v || 75 }); }} />
                </div>
                <p class={styles.groupLabel}>Teintes rapides</p>
                <div class={styles.swatches}>
                  {GLINT_SWATCHES.map((g) => (
                    <button key={g.hex} class={styles.swatch} type="button" data-glint-col={g.hex} style={{ background: g.hex }}
                      aria-pressed={s.glintColor.toUpperCase() === g.hex} title={g.title} aria-label={g.title}
                      onClick={() => { store.setSettings({ glintColor: g.hex }); }} />
                  ))}
                </div>
              </div>
            </div>

            <div class={styles.effect}>
              <div class={styles.effectHead}>
                <Check id="sprites-forge-particles" checked={s.enableParticles} onValue={(v) => { store.setSettings({ enableParticles: v }); }}>🪐 Effet 2 — Particules et gouttes</Check>
                <input id="sprites-forge-particle-colour-1" class={styles.colour} type="color" aria-label="Couleur principale des particules" title="Couleur principale des particules"
                  value={s.particleColor1.toLowerCase()} onInput={(e) => { store.setSettings({ particleColor1: e.currentTarget.value.toUpperCase() }); }} />
                <input id="sprites-forge-particle-colour-2" class={styles.colour} type="color" aria-label="Couleur secondaire des particules" title="Couleur secondaire des particules"
                  value={s.particleColor2.toLowerCase()} onInput={(e) => { store.setSettings({ particleColor2: e.currentTarget.value.toUpperCase() }); }} />
              </div>
              <div hidden={!s.enableParticles} class={styles.column}>
                <div class={styles.fields}>
                  <Select id="sprites-forge-particle-mode" label="Comportement" value={s.particleMode}
                    options={[
                      { value: 'sparkles', label: '✨ Étincelles Flottantes' },
                      { value: 'embers', label: '🔥 Braises / Aura Montante' },
                      { value: 'drips', label: '🩸 Gouttes Tombantes (Sang/Poison)' },
                      { value: 'orbit', label: '🪐 Orbite Magique (Autour de la tête)' },
                    ]}
                    onValue={(v) => { store.setSettings({ particleMode: v }); }} />
                  <Select id="sprites-forge-particle-shape" label="Taille et forme" value={s.particleShape}
                    options={[
                      { value: 'mixed', label: 'Mixte (Pixels 1px + Étoiles 3×3)' },
                      { value: 'px1', label: 'Pixels 1×1 px uniquement' },
                      { value: 'star3', label: 'Croix / Étoiles 3×3 pulsantes' },
                      { value: 'streak', label: 'Traînées verticales (1×2 px)' },
                    ]}
                    onValue={(v) => { store.setSettings({ particleShape: v }); }} />
                </div>
                <div class={styles.fields}>
                  <Range id="sprites-forge-particle-count" label="Nombre de particules" value={s.particleCount} min={2} max={24}
                    shown={String(s.particleCount)} onValue={(v) => { store.setSettings({ particleCount: v || 9 }); }} />
                  <Range id="sprites-forge-particle-spread" label="Rayon / distance" value={s.particleSpread} min={1} max={10}
                    shown={WORDS.px(s.particleSpread)} onValue={(v) => { store.setSettings({ particleSpread: v || 5 }); }} />
                </div>
                <Select id="sprites-forge-particle-layer" label="Plan" value={s.particleLayer}
                  options={[
                    { value: 'around', label: 'Autour (Dans le vide + devant)' },
                    { value: 'behind', label: 'Strictement derrière l’item' },
                    { value: 'front', label: 'Devant l’item aussi' },
                  ]}
                  onValue={(v) => { store.setSettings({ particleLayer: v }); }} />
                <p class={styles.groupLabel}>Thèmes</p>
                <div class={styles.actions}>
                  {PARTICLE_THEMES.map((t) => (
                    <button key={t.label} class={styles.button} type="button" data-pcols={`${t.c1},${t.c2}`}
                      onClick={() => { store.setSettings({ particleColor1: t.c1, particleColor2: t.c2 }); }}>{t.label}</button>
                  ))}
                </div>
              </div>
            </div>

            <div class={styles.effect}>
              <div class={styles.effectHead}>
                <Check id="sprites-forge-pulse" checked={s.enablePulse} onValue={(v) => { store.setSettings({ enablePulse: v }); }}>🔮 Effet 3 — Aura et pulsation</Check>
                <input id="sprites-forge-pulse-colour" class={styles.colour} type="color" aria-label="Couleur de l’aura" title="Couleur de l’aura"
                  value={s.pulseColor.toLowerCase()} onInput={(e) => { store.setSettings({ pulseColor: e.currentTarget.value.toUpperCase() }); }} />
              </div>
              <div hidden={!s.enablePulse} class={styles.column}>
                <Select id="sprites-forge-pulse-mode" label="Type d’aura" value={s.pulseMode}
                  options={[
                    { value: 'inner_glow', label: 'Pulsation interne (Tête/Lame)' },
                    { value: 'outer_outline', label: 'Contour Halo 1px autour de l’item' },
                    { value: 'both', label: 'Pulsation interne + Halo 1px' },
                  ]}
                  onValue={(v) => { store.setSettings({ pulseMode: v }); }} />
                <Range id="sprites-forge-pulse-strength" label="Puissance de pulsation" value={s.pulseStrength} min={10} max={100}
                  shown={WORDS.percent(s.pulseStrength)} onValue={(v) => { store.setSettings({ pulseStrength: v || 45 }); }} />
              </div>
            </div>
          </section>
        </div>

        <div class={styles.column}>
          <section class={styles.panel} aria-labelledby="sprites-forge-preview-title">
            <div class={styles.actions}>
              <h2 id="sprites-forge-preview-title">Aperçu animé</h2>
              <span id="sprites-forge-single" class={styles.mono}>{badges.single}</span>
            </div>
            <p class={styles.muted}>Cliquez sur un pixel de l’item pour cibler ou retirer sa couleur.</p>
            <ForgePreview
              base={f.image}
              frames={result.frames}
              mask={mask}
              frameTimeTicks={s.frameTimeTicks}
              playing={f.playing}
              frame={f.frame}
              loading={f.loading}
              onPick={(x, y) => { store.pickPixel(x, y); }}
              onPlayback={(playing, frame) => { store.forgePlayback(playing, frame); }}
              onDropFile={(file) => { void store.importImage(offered(file)); }}
            />
          </section>
        </div>

        <div class={styles.column}>
          <section class={styles.panel} aria-labelledby="sprites-forge-strip-title">
            <div class={styles.actions}>
              <h2 id="sprites-forge-strip-title">Bande Minecraft</h2>
              <span id="sprites-forge-strip-size" class={styles.mono}>{badges.strip}</span>
            </div>
            <p class={styles.muted}>Frames alignées de haut en bas, sans écart.</p>
            <div class={styles.actions}>
              <button id="sprites-forge-export-png" class={styles.primary} type="button" onClick={() => { void store.exportForgePng(); }}>⬇ Télécharger la bande (.png)</button>
              <button id="sprites-forge-export-mcmeta" class={styles.button} type="button" onClick={() => { store.exportForgeMcmeta(); }}>📄 .png.mcmeta</button>
              <button id="sprites-forge-copy-mcmeta" class={styles.button} type="button" onClick={() => { void store.copyForgeMcmeta(); }}>📋 Copier JSON</button>
            </div>
            <h3>Fichiers pour BeltariaContent</h3>
            <div class={styles.fields}>
              <Select id="sprites-forge-name" label="Nom des fichiers" value={f.nameMode}
                options={[
                  { value: 'texture', label: 'texture.png + texture.png.mcmeta' },
                  { value: 'numbered', label: 'texture_<n>.png + .mcmeta', disabled: !numberedOk },
                  { value: 'item', label: 'Nom de l’image (<nom>.png)' },
                ]}
                onValue={(v) => { store.setForgeNameMode(v); }} />
              {f.nameMode === 'numbered' ? (
                <label class={styles.field} for="sprites-forge-n">
                  <span>Numéro &lt;n&gt;</span>
                  <input id="sprites-forge-n" class={styles.input} type="number" min={1} step={1} inputMode="numeric" value={f.n}
                    onInput={(e) => { store.setForgeNumber(e.currentTarget.value); }} />
                </label>
              ) : null}
            </div>
            <div class={styles.fields}>
              <Select id="sprites-forge-category" label="Catégorie" value={f.cat}
                options={CATEGORIES.map((c) => ({ value: c.id, label: c.label }))}
                onValue={(v) => { store.setForgeCategory(v); }} />
              <label class={styles.field} for="sprites-forge-id">
                <span id="sprites-forge-id-label">{WORDS.idLabel(f.cat)}</span>
                <input id="sprites-forge-id" class={cx(styles.input, styles.mono)} type="text" list="sprites-ore-hosts" autoComplete="off" spellcheck={false}
                  value={f.id} aria-invalid={idError !== null} aria-describedby="sprites-forge-id-error"
                  onInput={(e) => { store.setForgeId(e.currentTarget.value); }} />
              </label>
            </div>
            <p id="sprites-forge-id-error" class={styles.error} role="alert" hidden={idError === null}>{idError ?? ''}</p>
            <p id="sprites-forge-square" class={styles.warn} hidden={square === null}>{square ?? ''}</p>
            {/* A refused id never names a folder (a "." or ".." id would point outside its category). */}
            <p id="sprites-forge-folder" class={styles.hint} hidden={idError !== null}>{idError === null ? folderHint(f.cat, id, names.bc ?? 'texture.png') : ''}</p>
            <div class={styles.actions}>
              <button id="sprites-forge-zip" class={styles.button} type="button" disabled={idError !== null} onClick={() => { void store.exportForgeZip(); }}>
                {WORDS.zipLabel(f.cat, id)}
              </button>
            </div>
            <div class={styles.actions}>
              <span class={styles.muted}>Bande complète (<span id="sprites-forge-strip-summary">{badges.summary}</span>)</span>
              <Check id="sprites-forge-guides" checked={guides} onValue={setGuides}>Repères frames</Check>
            </div>
            <div class={styles.strip}>
              <canvas id="sprites-forge-strip" ref={stripRef} role="img" aria-label="Bande complète des frames" />
            </div>
            <div class={styles.actions}>
              <span class={styles.muted}>Contenu <code id="sprites-forge-mcmeta-name">{names.mcmeta ?? '—'}</code></span>
              <Check id="sprites-forge-interpolate" checked={s.interpolateMcmeta} onValue={(v) => { store.setSettings({ interpolateMcmeta: v }); }}>interpolate</Check>
            </div>
            <pre id="sprites-forge-mcmeta" class={styles.code}>{mcmeta}</pre>
          </section>
        </div>
      </div>
      <datalist id="sprites-ore-hosts">
        {ORE_HOSTS.map((h) => <option key={h} value={h} />)}
      </datalist>
    </>
  );
}
