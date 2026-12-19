import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { PackSession, PackState } from '../../src/pack/session';
import type { PackActions } from './controller';

interface PackContextValue {
  readonly state: PackState;
  readonly actions: PackActions;
}

const PackContext = createContext<PackContextValue | null>(null);

interface PackProviderProps {
  readonly session: PackSession;
  readonly actions: PackActions;
  readonly children: ComponentChildren;
}

/**
 * Hands the app-level pack store down the tree by composition (Provider pattern over Preact context):
 * subscribes to the session (Observer) and re-renders its consumers on every state change.
 */
export function PackProvider({ session, actions, children }: PackProviderProps) {
  const [state, setState] = useState(() => session.getState());
  useEffect(() => {
    setState(session.getState());
    return session.subscribe(setState);
  }, [session]);
  useEffect(() => { void actions.restore(); }, [actions]);
  return <PackContext.Provider value={{ state, actions }}>{children}</PackContext.Provider>;
}

export function usePack(): PackContextValue {
  const value = useContext(PackContext);
  if (!value) throw new Error('usePack() used outside <PackProvider>');
  return value;
}
