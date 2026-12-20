import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { SpritesState, SpritesStore } from './store';

interface SpritesContextValue {
  readonly state: SpritesState;
  readonly store: SpritesStore;
}

const SpritesContext = createContext<SpritesContextValue | null>(null);

/**
 * Hands the app-level sprites store down the tree (Provider pattern over Preact context) and re-renders
 * its consumers on each change (Observer). The store lives as long as the app, so the work survives a
 * trip to another screen.
 */
export function SpritesProvider({ store, children }: { readonly store: SpritesStore; readonly children: ComponentChildren }) {
  const [state, setState] = useState(() => store.getState());
  useEffect(() => {
    setState(store.getState());
    return store.subscribe(setState);
  }, [store]);
  return <SpritesContext.Provider value={{ state, store }}>{children}</SpritesContext.Provider>;
}

export function useSprites(): SpritesContextValue {
  const value = useContext(SpritesContext);
  if (!value) throw new Error('useSprites() used outside <SpritesProvider>');
  return value;
}
