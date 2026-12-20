import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { ItemState, ItemStore } from './store';

interface ItemContextValue {
  readonly state: ItemState;
  readonly store: ItemStore;
}

const ItemContext = createContext<ItemContextValue | null>(null);

/**
 * Hands the app-level Items store down the tree (Provider pattern over Preact context), like
 * <GlyphProvider>: subscribes to the store (Observer) and re-renders its consumers on each change. The
 * store lives as long as the app, so the open entry and its edits survive a trip to another screen.
 */
export function ItemProvider({ store, children }: { readonly store: ItemStore; readonly children: ComponentChildren }) {
  const [state, setState] = useState(() => store.getState());
  useEffect(() => {
    setState(store.getState());
    return store.subscribe(setState);
  }, [store]);
  return <ItemContext.Provider value={{ state, store }}>{children}</ItemContext.Provider>;
}

export function useItems(): ItemContextValue {
  const value = useContext(ItemContext);
  if (!value) throw new Error('useItems() used outside <ItemProvider>');
  return value;
}
