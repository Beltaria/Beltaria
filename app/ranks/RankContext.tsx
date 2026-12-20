import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { RankForm } from './form';
import type { RankFormStore } from './form-store';

interface RankContextValue {
  readonly form: RankForm;
  readonly store: RankFormStore;
}

const RankContext = createContext<RankContextValue | null>(null);

/** Hands the app-level Grades form down the tree (Provider pattern over Preact context), like <GlyphProvider>. */
export function RankProvider({ store, children }: { readonly store: RankFormStore; readonly children: ComponentChildren }) {
  const [form, setForm] = useState(() => store.getForm());
  useEffect(() => {
    setForm(store.getForm());
    return store.subscribe(setForm);
  }, [store]);
  return <RankContext.Provider value={{ form, store }}>{children}</RankContext.Provider>;
}

export function useRanks(): RankContextValue {
  const value = useContext(RankContext);
  if (!value) throw new Error('useRanks() used outside <RankProvider>');
  return value;
}
