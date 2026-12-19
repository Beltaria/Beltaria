import { useEffect } from 'preact/hooks';
import type { ComponentChild } from 'preact';
import { HOME_PATH, findRoute, type Route } from './routes';
import { useHashPath } from './useHashPath';
import { Shell } from './shell/Shell';
import { Atelier } from './screens/Atelier';
import { Placeholder } from './screens/Placeholder';
import { NotFound } from './screens/NotFound';

const APP_NAME = 'Beltaria Studio';

export const documentTitle = (screenTitle: string): string => `${screenTitle} · ${APP_NAME}`;

function screenFor(route: Route): ComponentChild {
  return route.path === HOME_PATH ? <Atelier /> : <Placeholder route={route} />;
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
