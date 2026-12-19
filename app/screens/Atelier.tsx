import { HOME_PATH, ROUTES, hrefOf } from '../routes';
import { LegacyLinks } from './LegacyLinks';
import screen from './Screen.module.css';
import styles from './Atelier.module.css';

const CONTENT_ROUTES = ROUTES.filter((r) => r.path !== HOME_PATH);

/** Home screen: the map of the Studio. */
export function Atelier() {
  return (
    <div class={screen.screen}>
      <div>
        <h1 class={screen.title} tabIndex={-1}>Atelier</h1>
        <p class={screen.lead}>
          Le Studio crée et modifie les fichiers du pack, dans un dossier sur ton disque. Il ne se connecte à rien{'\u00a0'}:
          il produit des fichiers, que tu déposes toi-même.
        </p>
      </div>
      <section aria-labelledby="atelier-map">
        <h2 id="atelier-map" class={screen.subtitle}>Plan du Studio</h2>
        <p class={styles.note}>
          Le Studio se construit écran par écran. Tant qu’un écran n’est pas prêt, l’outil actuel reste en ligne.
        </p>
        <div class={styles.tableWrap}>
          <table class={styles.table}>
            <thead>
              <tr>
                <th scope="col">Écran</th>
                <th scope="col">Ce qu’il permettra</th>
                <th scope="col">État</th>
              </tr>
            </thead>
            <tbody>
              {CONTENT_ROUTES.map((route) => (
                <tr key={route.path}>
                  <td class={styles.name}><a href={hrefOf(route)}>{route.label}</a></td>
                  <td>{route.purpose}</td>
                  <td>
                    {route.legacy.length > 0 ? (
                      <>
                        <span class={styles.current}>Outil actuel</span>
                        <LegacyLinks tools={route.legacy} />
                      </>
                    ) : (
                      <span class={styles.upcoming}>À venir</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
