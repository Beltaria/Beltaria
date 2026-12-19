import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { GlyphState, GlyphStore } from './store';

interface GlyphContextValue {
  readonly state: GlyphState;
  readonly store: GlyphStore;
}

const GlyphContext = createContext<GlyphContextValue | null>(null);

/**
 * Hands the app-level icon store down the tree by composition (Provider pattern over Preact context),
 * like <PackProvider>: subscribes to the store (Observer) and re-renders its consumers on each change.
 * The store lives as long as the app, so icons survive a trip to another screen.
 */
export function GlyphProvider({ store, children }: { readonly store: GlyphStore; readonly children: ComponentChildren }) {
  const [state, setState] = useState(() => store.getState());
  useEffect(() => {
    setState(store.getState());
    return store.subscribe(setState);
  }, [store]);
  return <GlyphContext.Provider value={{ state, store }}>{children}</GlyphContext.Provider>;
}

export function useGlyphs(): GlyphContextValue {
  const value = useContext(GlyphContext);
  if (!value) throw new Error('useGlyphs() used outside <GlyphProvider>');
  return value;
}
