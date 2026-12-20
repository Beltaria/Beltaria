import { createContext } from 'preact';
import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { MenuState, MenuStore } from './store';

const Ctx = createContext<{ readonly state: MenuState; readonly store: MenuStore } | null>(null);

export function MenuProvider({ store, children }: { store: MenuStore; children: ComponentChildren }) {
  const [state, setState] = useState(() => store.getState());
  useEffect(() => {
    setState(store.getState());
    return store.subscribe(setState);
  }, [store]);
  return <Ctx.Provider value={{ state, store }}>{children}</Ctx.Provider>;
}

export function useMenus(): { readonly state: MenuState; readonly store: MenuStore } {
  const v = useContext(Ctx);
  if (!v) throw new Error('useMenus() used outside <MenuProvider>');
  return v;
}
