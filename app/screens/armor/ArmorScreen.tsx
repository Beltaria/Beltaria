// "Sets d'armure": one set (its worn layers, its piece icons), its preview and checks, its zip, and the
// recolour tool. It replaces the old armour preview and fusion pages, which stay online (linked below).
import { useEffect, useMemo } from 'preact/hooks';
import type { Route } from '../../routes';
import { useArmor } from '../../armor/ArmorContext';
import { setView } from '../../armor/view';
import { leadText, packHeader } from '../../armor/wording';
import { usePack } from '../../pack/PackContext';
import { LegacyLinks } from '../LegacyLinks';
import screen from '../Screen.module.css';
import styles from './Armor.module.css';
import { ChecksList, PiecesList, WrittenList } from './ChecksPanel';
import { RecolorPanel } from './RecolorPanel';
import { PackSets, SetFiles } from './SetPanel';
import { WornPreview } from './WornPreview';

export function ArmorScreen({ route }: { readonly route: Route }) {
  const { state, store } = useArmor();
  const pack = usePack();
  const view = useMemo(() => setView(state.set), [state.set]);

  // The opened pack is read with no extra step, once per folder (the store ignores the same folder on a later
  // mount: only "Relire le dossier" reads it again); closing it takes what came from it away.
  const packState = pack.state;
  useEffect(() => {
    if (packState.status === 'open') void store.loadPack(packState.source);
    else if (packState.status === 'empty' || packState.status === 'reopen' || packState.status === 'unreachable') store.closePack();
  }, [packState, store]);
  const source = packState.status === 'open' ? packState.source : null;
  const setsShown = source !== null && state.packRead?.name === source.name && state.packRead.status === 'done';

  return (
    <div class={screen.screen}>
      <div>
        <p class={styles.eyebrow} id="armor-pack">{packHeader(source?.name ?? null)}</p>
        <h1 class={screen.title} tabIndex={-1}>{route.label}</h1>
        <p class={screen.lead} id="armor-lead">{setsShown ? leadText(state.packSets.length) : route.purpose}</p>
      </div>
      <div class={styles.columns}>
        <div class={styles.column}>
          <section class={styles.panel} aria-labelledby="armor-sets-title">
            <h2 id="armor-sets-title">Sets</h2>
            <PackSets source={source} state={state} />
          </section>
          <section class={styles.panel} aria-labelledby="armor-files-title">
            <h2 id="armor-files-title">Fichiers du set</h2>
            <SetFiles view={view} state={state} />
          </section>
          <section class={styles.panel} aria-labelledby="armor-checks-title">
            <h2 id="armor-checks-title">Vérifications</h2>
            <ChecksList view={view} otherSets={state.set.otherSets} />
          </section>
          <section class={styles.panel} aria-labelledby="armor-written-title">
            <h2 id="armor-written-title">Ce qui sera écrit</h2>
            <WrittenList view={view} />
          </section>
        </div>
        <div class={styles.column}>
          <section class={styles.panel} aria-labelledby="armor-preview-title">
            <h2 id="armor-preview-title">Aperçu porté</h2>
            <WornPreview layer1={view.worn.layer1} layer2={view.worn.layer2} />
          </section>
          <section class={styles.panel} aria-labelledby="armor-pieces-title">
            <h2 id="armor-pieces-title">Pièces</h2>
            <PiecesList view={view} />
          </section>
          <section class={styles.panel} aria-labelledby="armor-recolor-title">
            <h2 id="armor-recolor-title">Recolorer depuis un lingot</h2>
            <RecolorPanel />
          </section>
        </div>
      </div>
      <section class={screen.panel} aria-labelledby="armor-legacy-title">
        <h2 id="armor-legacy-title" class={screen.subtitle}>Anciens outils</h2>
        <p>Les pages d’origine restent disponibles, avec leur aperçu 3D :</p>
        <LegacyLinks tools={route.legacy} />
      </section>
    </div>
  );
}
