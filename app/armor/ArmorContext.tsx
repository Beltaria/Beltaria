import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { ArmorState, ArmorStore } from './store';

interface ArmorContextValue {
  readonly state: ArmorState;
  readonly store: ArmorStore;
}

const ArmorContext = createContext<ArmorContextValue | null>(null);

/**
 * Hands the app-level armour store down the tree (Provider pattern over Preact context), like
 * <GlyphProvider>: subscribes to the store (Observer) and re-renders its consumers on each change. The
 * store lives as long as the app, so a set and the recolour tool survive a trip to another screen.
 */
export function ArmorProvider({ store, children }: { readonly store: ArmorStore; readonly children: ComponentChildren }) {
  const [state, setState] = useState(() => store.getState());
  useEffect(() => {
    setState(store.getState());
    return store.subscribe(setState);
  }, [store]);
  return <ArmorContext.Provider value={{ state, store }}>{children}</ArmorContext.Provider>;
}

export function useArmor(): ArmorContextValue {
  const value = useContext(ArmorContext);
  if (!value) throw new Error('useArmor() used outside <ArmorProvider>');
  return value;
}
