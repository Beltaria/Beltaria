// Route table of the Studio: one entry per navigation item, in navigation order.
// Screens that are not built yet render the shared placeholder screen.
import type { ContentFolder } from '../src/pack/layout';

export interface LegacyTool {
  readonly label: string;
  /** Legacy page at the site root, relative to the app served under `next/`. */
  readonly href: string;
}

export interface Route {
  /** Hash path, without the leading `#`: `/`, `/items`... */
  readonly path: string;
  readonly label: string;
  readonly section: string | null;
  /** Content folder under `pack-src/` whose count the navigation shows, for content screens. */
  readonly folder?: ContentFolder;
  /** What the screen will let you do, in one phrase. */
  readonly purpose: string;
  readonly legacy: readonly LegacyTool[];
  /** The screen is built. Without legacy pages left, the Atelier shows it ready rather than upcoming. */
  readonly built?: true;
}

const legacy = (label: string, page: string): LegacyTool => ({ label, href: `../${page}` });

export const HOME_PATH = '/';
export const GLYPHS_PATH = '/glyphs';
export const ITEMS_PATH = '/items';
export const ORES_PATH = '/ores';
export const ARMOR_PATH = '/armor';
export const SPRITES_PATH = '/sprites';
export const EXPORT_PATH = '/export';
export const MENUS_PATH = '/menus';
export const SOUNDS_PATH = '/sounds';

export const ROUTES: readonly Route[] = [
  {
    path: HOME_PATH,
    label: 'Atelier',
    section: null,
    purpose: 'Voir le plan du Studio et partir vers chaque écran.',
    legacy: [],
  },
  {
    path: SPRITES_PATH,
    label: 'Sprites et animations',
    section: 'Créer',
    purpose: 'Dessiner au pixel, animer image par image, importer un GIF et recolorer.',
    built: true,
    legacy: [
      legacy('AnimForge', 'animforge.html'),
      legacy('GIF vers spritesheet', 'gif_to_spritesheet.html'),
      legacy('PixelPalette Studio', 'pixelpalette_studio.html'),
    ],
  },
  {
    path: ITEMS_PATH,
    folder: 'items',
    label: 'Items',
    section: 'Contenu',
    purpose: 'Régler la texture, la fiche et l’aperçu 3D d’un item.',
    legacy: [legacy('Item 3D', 'item-3d-maker.html')],
  },
  {
    path: ARMOR_PATH,
    folder: 'armor',
    label: "Sets d'armure",
    section: 'Contenu',
    purpose: 'Voir les calques portés sur un mannequin et recolorer un set depuis un lingot.',
    built: true,
    legacy: [
      legacy('Aperçu d’armure 3D', 'armor_layer_preview.html'),
      legacy('Fusion armure et lingot', 'armor_and_ingot_fusion.html'),
    ],
  },
  {
    path: '/wings',
    folder: 'wings',
    label: 'Ailes',
    section: 'Contenu',
    purpose: 'Placer une aile sur le joueur et régler son modèle.',
    legacy: [],
  },
  {
    path: '/auras',
    folder: 'auras',
    label: 'Auras',
    section: 'Contenu',
    purpose: 'Composer une aura et la voir autour du joueur.',
    legacy: [],
  },
  {
    path: '/trails',
    folder: 'motes',
    label: 'Traînées',
    section: 'Contenu',
    purpose: 'Créer les modèles de traînée laissés derrière le joueur.',
    legacy: [],
  },
  {
    path: '/blocks',
    folder: 'blocks',
    label: 'Blocs et caisses',
    section: 'Contenu',
    purpose: 'Éditer les textures et les noms des blocs et des caisses.',
    legacy: [],
  },
  {
    path: ORES_PATH,
    folder: 'ores',
    label: 'Minerais',
    section: 'Contenu',
    purpose: 'Régler les faces, la lueur, le butin et la génération des minerais.',
    legacy: [legacy('Éditeur de minerais', 'ores-editor.html')],
    built: true,
  },
  {
    path: GLYPHS_PATH,
    folder: 'glyphs',
    label: 'Icônes et grades',
    section: 'Contenu',
    purpose: 'Vérifier les icônes du texte et composer les badges de grade.',
    legacy: [],
    built: true,
  },
  {
    path: '/mobs',
    folder: 'monsters',
    label: 'Monstres et PNJ',
    section: 'Contenu',
    purpose: 'Relier un modèle de monstre ou de PNJ à sa texture et à ses animations.',
    legacy: [],
  },
  {
    path: SOUNDS_PATH,
    folder: 'sounds',
    label: 'Sons',
    section: 'Contenu',
    purpose: 'Vérifier et ranger les sons du pack.',
    legacy: [],
    built: true,
  },
  {
    path: MENUS_PATH,
    label: 'Menus',
    section: 'Contenu',
    purpose: 'Dessiner les menus en jeu et leurs icônes.',
    legacy: [],
    built: true,
  },
  {
    path: EXPORT_PATH,
    label: 'Exporter',
    section: 'Sortie',
    purpose: 'Rassembler les fichiers produits et les écrire dans le dossier ouvert ou les télécharger.',
    legacy: [],
    built: true,
  },
];

export const findRoute = (path: string): Route | undefined => ROUTES.find((r) => r.path === path);

/** Hash for a route path: `#/items`. */
export const hrefOf = (route: Route): string => `#${route.path}`;
