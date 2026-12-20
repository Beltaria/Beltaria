import { CONTENT_TYPES } from '../../src/pack/layout';
import type { PackIndex } from '../../src/pack/pack-index';
import { countLabel } from '../pack/format';
import { usePack } from '../pack/PackContext';
import { PackPanel } from '../pack/PackPanel';
import { HOME_PATH, ROUTES, hrefOf } from '../routes';
import { LegacyLinks } from './LegacyLinks';
import screen from './Screen.module.css';
import styles from './Atelier.module.css';

const CONTENT_ROUTES = ROUTES.filter((r) => r.path !== HOME_PATH);

/** Home screen: the opened pack and the map of the Studio. */
export function Atelier() {
  const { state } = usePack();
  const index = state.status === 'open' ? state.index : null;

  return (
    <div class={screen.screen}>
      <div>
        <h1 class={screen.title} tabIndex={-1}>Atelier</h1>
        <p class={screen.lead}>
          Le Studio crée et modifie les fichiers du pack, dans un dossier sur ton disque. Il ne se connecte à rien{'\u00a0'}:
          il produit des fichiers, que tu déposes toi-même.
        </p>
      </div>
      <PackPanel />
      {index && <Missing index={index} />}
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
                {index && <th scope="col" class={styles.countHead}>Entrées</th>}
                <th scope="col">État</th>
              </tr>
            </thead>
            <tbody>
              {CONTENT_ROUTES.map((route) => (
                <tr key={route.path}>
                  <td class={styles.name}>
                    <a href={hrefOf(route)}>{route.label}</a>
                    {index && route.folder !== undefined && (
                      <span class={styles.countInline} aria-hidden="true">{countLabel(index.counts[route.folder])}</span>
                    )}
                  </td>
                  <td>{route.purpose}</td>
                  {index && (
                    <td class={styles.count}>
                      {route.folder !== undefined ? (
                        <>
                          <span aria-hidden="true">{index.counts[route.folder]}</span>
                          <span class="sr-only">{countLabel(index.counts[route.folder])}</span>
                        </>
                      ) : (
                        <span class={styles.none}>
                          <span aria-hidden="true">—</span>
                          <span class="sr-only">sans objet</span>
                        </span>
                      )}
                    </td>
                  )}
                  <td>
                    {route.legacy.length > 0 ? (
                      <>
                        <span class={styles.current}>Outil actuel</span>
                        <LegacyLinks tools={route.legacy} />
                      </>
                    ) : route.built ? (
                      <span class={styles.current}>Prêt</span>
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

const FOLDER_OF = new Map(CONTENT_TYPES.map((t) => [t.folder, `pack-src/${t.folder}`]));

/** What the open folder lacks, as read: never a check the Studio did not run. */
function Missing({ index }: { readonly index: PackIndex }) {
  const missing = [...index.missingFolders.map((f) => FOLDER_OF.get(f) ?? f), ...index.missingFiles];
  return (
    <section aria-labelledby="atelier-missing">
      <h2 id="atelier-missing" class={screen.subtitle}>Non trouvé</h2>
      {missing.length === 0 ? (
        <p class={styles.note}>Les dossiers de contenu et les quatre fichiers yml sont tous présents.</p>
      ) : (
        <>
          <p class={styles.note}>Ces chemins manquent dans le dossier ouvert. Le reste a été lu.</p>
          <ul class={styles.missing}>
            {missing.map((path) => <li key={path}><code>{path}</code></li>)}
          </ul>
        </>
      )}
    </section>
  );
}
