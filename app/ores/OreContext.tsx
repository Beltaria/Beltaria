import { createContext } from 'preact';
import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { OreState, OreStore } from './store';

const Ctx = createContext<{ readonly state: OreState; readonly store: OreStore } | null>(null);

export function OreProvider({ store, children }: { store: OreStore; children: ComponentChildren }) {
  const [state, setState] = useState(() => store.getState());
  useEffect(() => {
    setState(store.getState());
    return store.subscribe(setState);
  }, [store]);
  return <Ctx.Provider value={{ state, store }}>{children}</Ctx.Provider>;
}

export function useOres(): { readonly state: OreState; readonly store: OreStore } {
  const v = useContext(Ctx);
  if (!v) throw new Error('useOres() used outside <OreProvider>');
  return v;
}
