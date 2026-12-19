import { HOME_PATH, type Route } from '../routes';
import { LegacyLinks } from './LegacyLinks';
import screen from './Screen.module.css';

interface PlaceholderProps {
  readonly route: Route;
}

/** Shared screen for every route whose editor is not built yet. */
export function Placeholder({ route }: PlaceholderProps) {
  return (
    <div class={screen.screen}>
      <div>
        <h1 class={screen.title} tabIndex={-1}>{route.label}</h1>
        <p class={screen.lead}>Cet écran n’est pas encore construit.</p>
      </div>
      <section class={screen.panel} aria-label="Pour l’instant">
        {route.legacy.length > 0 ? (
          <>
            <p>
              En attendant, {route.legacy.length > 1 ? 'les outils actuels couvrent' : 'l’outil actuel couvre'} ce
              contenu{'\u00a0'}:
            </p>
            <LegacyLinks tools={route.legacy} />
          </>
        ) : (
          <>
            <p>Aucun outil actuel ne couvre ce contenu.</p>
            <a class={screen.actionLink} href={`#${HOME_PATH}`}>Retour à l’Atelier</a>
          </>
        )}
      </section>
    </div>
  );
}
