import { useEffect, useState } from 'preact/hooks';
import { HOME_PATH } from './routes';

/** `#/items` -> `/items`; an empty hash is the home path. */
export function pathFromHash(hash: string): string {
  const path = hash.replace(/^#/, '');
  return path === '' ? HOME_PATH : path;
}

/** Current hash path, updated on every `hashchange` (observer on the window). */
export function useHashPath(): string {
  const [path, setPath] = useState(() => pathFromHash(window.location.hash));
  useEffect(() => {
    const onChange = (): void => { setPath(pathFromHash(window.location.hash)); };
    window.addEventListener('hashchange', onChange);
    return () => { window.removeEventListener('hashchange', onChange); };
  }, []);
  return path;
}
