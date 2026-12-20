import { useEffect } from 'preact/hooks';
import type { ComponentChild } from 'preact';
import { ARMOR_PATH, EXPORT_PATH, GLYPHS_PATH, HOME_PATH, ITEMS_PATH, MENUS_PATH, ORES_PATH, SOUNDS_PATH, SPRITES_PATH, findRoute, type Route } from './routes';
import { useHashPath } from './useHashPath';
import { Shell } from './shell/Shell';
import { Atelier } from './screens/Atelier';
import { Placeholder } from './screens/Placeholder';
import { GlyphsScreen } from './screens/glyphs/GlyphsScreen';
import { ArmorScreen } from './screens/armor/ArmorScreen';
import { SpritesScreen } from './screens/sprites/SpritesScreen';
import { ItemsScreen } from './screens/items/ItemsScreen';
import { NotFound } from './screens/NotFound';
import { OresScreen } from './screens/ores/OresScreen';
import { ExportScreen } from './screens/export/ExportScreen';
import { MenusScreen } from './screens/menus/MenusScreen';
import { SoundsScreen } from './screens/sounds/SoundsScreen';

const APP_NAME = 'Beltaria Studio';

export const documentTitle = (screenTitle: string): string => `${screenTitle} · ${APP_NAME}`;

function screenFor(route: Route): ComponentChild {
  if (route.path === HOME_PATH) return <Atelier />;
  if (route.path === GLYPHS_PATH) return <GlyphsScreen route={route} />;
  if (route.path === ITEMS_PATH) return <ItemsScreen route={route} />;
  if (route.path === ORES_PATH) return <OresScreen route={route} />;
  if (route.path === ARMOR_PATH) return <ArmorScreen route={route} />;
  if (route.path === SPRITES_PATH) return <SpritesScreen route={route} />;
  if (route.path === EXPORT_PATH) return <ExportScreen route={route} />;
  if (route.path === SOUNDS_PATH) return <SoundsScreen route={route} />;
  if (route.path === MENUS_PATH) return <MenusScreen route={route} />;
  return <Placeholder route={route} />;
}

export function App() {
  const path = useHashPath();
  const route = findRoute(path);
  const title = route ? route.label : 'Page introuvable';

  useEffect(() => { document.title = documentTitle(title); }, [title]);

  return (
    <Shell activePath={route?.path ?? null} screenKey={path}>
      {route ? screenFor(route) : <NotFound />}
    </Shell>
  );
}
