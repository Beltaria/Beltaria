import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { PaletteState, PaletteStore } from './store';

interface PaletteContextValue {
  readonly state: PaletteState;
  readonly store: PaletteStore;
}

const PaletteContext = createContext<PaletteContextValue | null>(null);

/**
 * Hands the app-level palette store down the tree (Provider pattern over Preact context) and re-renders
 * its consumers on each change (Observer). The store lives as long as the app, so the work survives a
 * trip to another tab or screen.
 */
export function PaletteProvider({ store, children }: { readonly store: PaletteStore; readonly children: ComponentChildren }) {
  const [state, setState] = useState(() => store.getState());
  useEffect(() => {
    setState(store.getState());
    return store.subscribe(setState);
  }, [store]);
  return <PaletteContext.Provider value={{ state, store }}>{children}</PaletteContext.Provider>;
}

export function usePalette(): PaletteContextValue {
  const value = useContext(PaletteContext);
  if (!value) throw new Error('usePalette() used outside <PaletteProvider>');
  return value;
}
