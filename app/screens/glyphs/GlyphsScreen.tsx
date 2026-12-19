import { useRef, useState } from 'preact/hooks';
import type { Route } from '../../routes';
import screen from '../Screen.module.css';
import styles from './Glyphs.module.css';
import { IconsPanel } from './IconsPanel';

type TabId = 'icons' | 'ranks';

const TABS: readonly { readonly id: TabId; readonly label: string }[] = [
  { id: 'icons', label: 'Icônes' },
  { id: 'ranks', label: 'Grades' },
];

/** "Icônes et grades": the icon checker, and (not built yet) the rank drawing. Both panels stay mounted. */
export function GlyphsScreen({ route }: { readonly route: Route }) {
  const [tab, setTab] = useState<TabId>('icons');
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const select = (id: TabId, focus: boolean): void => {
    setTab(id);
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
        <p class={screen.lead}>Une image à la place d’un caractère : grade, symbole, badge de niveau.</p>
      </div>
      <div class={styles.tabs} role="tablist" aria-label="Onglets de l’écran" onKeyDown={onKeyDown}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => { tabRefs.current[t.id] = el; }}
            id={`glyphs-tab-${t.id}`}
            class={styles.tab}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`glyphs-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => { select(t.id, false); }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="glyphs-panel-icons" class={styles.tabPanel} role="tabpanel" aria-labelledby="glyphs-tab-icons" hidden={tab !== 'icons'}>
        <IconsPanel onShowRanks={() => { select('ranks', true); }} />
      </div>
      <div id="glyphs-panel-ranks" class={styles.tabPanel} role="tabpanel" aria-labelledby="glyphs-tab-ranks" hidden={tab !== 'ranks'}>
        <section class={screen.panel} aria-labelledby="glyphs-ranks-title">
          <h2 id="glyphs-ranks-title" class={screen.subtitle}>Grades</h2>
          <p>L’onglet Grades n’est pas encore construit : en attendant, l’outil actuel dessine un grade ou les 12 pièces d’un badge de niveau, puis ses fichiers se vérifient dans l’onglet Icônes.</p>
          <p>
            <a class={screen.actionLink} href="../rank-generator.html" data-legacy>Dessiner un grade</a>
          </p>
        </section>
      </div>
    </div>
  );
}
