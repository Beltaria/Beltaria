import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { SoundsState, SoundsStore } from './store';

interface SoundsContextValue {
  readonly state: SoundsState;
  readonly store: SoundsStore;
}

const SoundsContext = createContext<SoundsContextValue | null>(null);

/**
 * Hands the app-level sounds store down the tree (Provider pattern over Preact context) and re-renders
 * its consumers on each change (Observer). The store lives as long as the app, so the work survives a
 * trip to another screen.
 */
export function SoundsProvider({ store, children }: { readonly store: SoundsStore; readonly children: ComponentChildren }) {
  const [state, setState] = useState(() => store.getState());
  useEffect(() => {
    setState(store.getState());
    return store.subscribe(setState);
  }, [store]);
  return <SoundsContext.Provider value={{ state, store }}>{children}</SoundsContext.Provider>;
}

export function useSounds(): SoundsContextValue {
  const value = useContext(SoundsContext);
  if (!value) throw new Error('useSounds() used outside <SoundsProvider>');
  return value;
}
