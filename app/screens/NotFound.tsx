import { HOME_PATH } from '../routes';
import screen from './Screen.module.css';

export function NotFound() {
  return (
    <div class={screen.screen}>
      <div>
        <h1 class={screen.title} tabIndex={-1}>Page introuvable</h1>
        <p class={screen.lead}>Cette adresse ne correspond à aucun écran du Studio.</p>
      </div>
      <p>
        <a class={screen.actionLink} href={`#${HOME_PATH}`}>Aller à l’Atelier</a>
      </p>
    </div>
  );
}
