import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { HOME_PATH } from '../routes';
import { Nav } from './Nav';
import styles from './Shell.module.css';

const NAV_ID = 'studio-nav';
const MAIN_ID = 'main';

interface ShellProps {
  readonly activePath: string | null;
  /** Changes on every navigation: the new screen's heading then takes focus. */
  readonly screenKey: string;
  readonly children: ComponentChildren;
}

export function Shell({ activePath, screenKey, children }: ShellProps) {
  const [navOpen, setNavOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);

  useEffect(() => {
    setNavOpen(false);
    if (firstRender.current) { firstRender.current = false; return; }
    mainRef.current?.querySelector<HTMLElement>('h1')?.focus();
  }, [screenKey]);

  const closeNav = (): void => {
    setNavOpen(false);
    toggleRef.current?.focus();
  };

  const skipToMain = (e: MouseEvent): void => {
    // The hash holds the route: move focus without touching it.
    e.preventDefault();
    mainRef.current?.focus();
  };

  return (
    <div class={styles.shell}>
      <a class={styles.skip} href={`#${MAIN_ID}`} onClick={skipToMain}>Aller au contenu</a>
      <header class={styles.header}>
        <a class={styles.brand} href={`#${HOME_PATH}`}>
          <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
            <path d="M12 2l9 5v10l-9 5-9-5V7l9-5zM12 12l9-5M12 12v10M12 12L3 7" />
          </svg>
          Beltaria Studio
        </a>
        <span class={styles.badge}>En construction</span>
        <button
          ref={toggleRef}
          type="button"
          class={styles.navToggle}
          aria-expanded={navOpen}
          aria-controls={NAV_ID}
          onClick={() => { setNavOpen(!navOpen); }}
        >
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d={navOpen ? 'M6 6l12 12M18 6L6 18' : 'M4 7h16M4 12h16M4 17h16'} />
          </svg>
          Menu
        </button>
      </header>
      <div class={styles.body}>
        <Nav id={NAV_ID} activePath={activePath} open={navOpen} onClose={closeNav} />
        <main id={MAIN_ID} ref={mainRef} tabIndex={-1} class={styles.main}>
          {children}
        </main>
      </div>
    </div>
  );
}
