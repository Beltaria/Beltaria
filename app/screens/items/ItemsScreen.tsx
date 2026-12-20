import { useEffect, useRef, useState } from 'preact/hooks';
import { useItems } from '../../items/ItemContext';
import type { Route } from '../../routes';
import screen from '../Screen.module.css';
import { EntryPanel } from './EntryPanel';
import styles from './Items.module.css';
import { MannequinPanel } from './MannequinPanel';
import { View3D } from './View3D';
import { VoxelPanel } from './VoxelPanel';

type TabId = 'entry' | 'relief';

const TABS: readonly { readonly id: TabId; readonly label: string }[] = [
  { id: 'entry', label: 'Entrée pack.json' },
  { id: 'relief', label: 'Texture en relief' },
];

const MODE_KEYS: Readonly<Record<string, 'translate' | 'rotate' | 'scale'>> = { g: 'translate', r: 'rotate', s: 'scale' };

/** True when a key press belongs to a text field (the shortcuts then stay out of the way). */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'range' && target.type !== 'radio' && target.type !== 'button';
}

/** "Items": the pack.json entry editor with its 3D preview, and the relief viewer. Both panels stay mounted. */
export function ItemsScreen({ route }: { readonly route: Route }) {
  const { state, store } = useItems();
  const [tab, setTab] = useState<TabId>('entry');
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

  // Shortcuts of the entry tab: Ctrl+Z / Ctrl+Y / Ctrl+Maj+Z, and G / R / S for the handle mode.
  useEffect(() => {
    if (tab !== 'entry') return;
    const onKey = (e: KeyboardEvent): void => {
      if (typing(e.target) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (key === 'z' && !e.shiftKey) { if (store.undo()) e.preventDefault(); }
        else if (key === 'y' || (key === 'z' && e.shiftKey)) { if (store.redo()) e.preventDefault(); }
        return;
      }
      const mode = MODE_KEYS[key];
      if (mode && store.getState().selection && store.blocked(mode) === '') {
        store.setGizmoMode(mode);
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [tab, store]);

  return (
    <div class={screen.screen}>
      <div>
        <h1 class={screen.title} tabIndex={-1}>{route.label}</h1>
        <p class={screen.lead}>
          Régler une entrée de pack.json (placements par contexte, géométrie) avec un aperçu 3D, ou voir une texture en relief.
          Rien n’est envoyé : les fichiers restent sur cet appareil, la sortie est un téléchargement.
        </p>
        <p class={styles.muted}>
          Ancienne version : <a href="../item-3d-maker.html" data-legacy>Item 3D</a>
        </p>
      </div>
      <div class={styles.tabs} role="tablist" aria-label="Onglets de l’écran" onKeyDown={onKeyDown}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => { tabRefs.current[t.id] = el; }}
            id={`items-tab-${t.id}`}
            class={styles.tab}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`items-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => { select(t.id, false); }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="items-panel-entry" role="tabpanel" aria-labelledby="items-tab-entry" class={styles.tabPanel} hidden={tab !== 'entry'} aria-busy={state.loading !== null}>
        <div class={styles.layout}>
          <div id="bcSide" class={styles.side}>
            <EntryPanel />
            <MannequinPanel />
          </div>
          <View3D />
        </div>
      </div>
      <div id="items-panel-relief" role="tabpanel" aria-labelledby="items-tab-relief" class={styles.tabPanel} hidden={tab !== 'relief'}>
        <VoxelPanel />
      </div>
    </div>
  );
}
