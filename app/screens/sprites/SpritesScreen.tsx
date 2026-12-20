// "Sprites et animations": four tabs, because the old pages held four separate jobs with their own
// inputs (animate an item, turn a GIF into a strip, check a texture, recolour a sprite) and none feeds
// the next except "Vérifier ce résultat". All panels stay mounted, so switching tabs keeps each one's
// work and players; the work itself lives in the stores, so leaving the screen and coming back keeps it.
import { useRef } from 'preact/hooks';
import type { Route } from '../../routes';
import type { Tab } from '../../sprites/store';
import { useSprites } from '../../sprites/SpritesContext';
import { LegacyLinks } from '../LegacyLinks';
import screen from '../Screen.module.css';
import { ForgePanel } from './ForgePanel';
import { GifPanel } from './GifPanel';
import { PalettePanel } from './PalettePanel';
import styles from './Sprites.module.css';
import { VerifyPanel } from './VerifyPanel';

const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
  { id: 'forge', label: 'Animer un item' },
  { id: 'gif', label: 'GIF vers bande' },
  { id: 'verify', label: 'Vérifier' },
  { id: 'palette', label: 'Palette' },
];

export function SpritesScreen({ route }: { readonly route: Route }) {
  const { state, store } = useSprites();
  const tab = state.tab;
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  const select = (id: Tab, focus: boolean): void => {
    store.setTab(id);
    if (focus) tabRefs.current[id]?.focus();
  };
  // Tabs pattern (WAI-ARIA): arrows, Home and End move between tabs.
  const onKeyDown = (e: KeyboardEvent): void => {
    const i = TABS.findIndex((t) => t.id === tab);
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    const target = TABS[next];
    if (!target) return;
    e.preventDefault();
    select(target.id, true);
  };

  return (
    <div class={screen.screen}>
      <div>
        <h1 class={screen.title} tabIndex={-1}>{route.label}</h1>
        <p class={screen.lead}>Animer un item, découper un GIF en bande verticale avec son .mcmeta, vérifier une texture animée, recolorer un sprite avec une palette.</p>
        <p class={styles.muted}>Outils actuels, toujours disponibles :</p>
        <LegacyLinks tools={route.legacy} />
      </div>
      <div class={styles.tabs} role="tablist" aria-label="Onglets de l’écran" onKeyDown={onKeyDown}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => { tabRefs.current[t.id] = el; }}
            id={`sprites-tab-${t.id}`}
            class={styles.tab}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`sprites-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => { select(t.id, false); }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="sprites-panel-forge" class={styles.tabPanel} role="tabpanel" aria-labelledby="sprites-tab-forge" hidden={tab !== 'forge'}>
        <ForgePanel active={tab === 'forge'} />
      </div>
      <div id="sprites-panel-gif" class={styles.tabPanel} role="tabpanel" aria-labelledby="sprites-tab-gif" hidden={tab !== 'gif'}>
        <GifPanel />
      </div>
      <div id="sprites-panel-verify" class={styles.tabPanel} role="tabpanel" aria-labelledby="sprites-tab-verify" hidden={tab !== 'verify'}>
        <VerifyPanel />
      </div>
      <div id="sprites-panel-palette" class={styles.tabPanel} role="tabpanel" aria-labelledby="sprites-tab-palette" hidden={tab !== 'palette'}>
        <PalettePanel active={tab === 'palette'} />
      </div>
    </div>
  );
}
