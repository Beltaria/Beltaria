import { ROUTES, hrefOf } from '../routes';
import { groupBySection } from './groupBySection';
import styles from './Nav.module.css';

const GROUPS = groupBySection(ROUTES);

interface NavProps {
  readonly id: string;
  readonly activePath: string | null;
  /** Only meaningful under the collapse breakpoint, where the nav is a toggled panel. */
  readonly open: boolean;
  readonly onClose: () => void;
}

export function Nav({ id, activePath, open, onClose }: NavProps) {
  const onKeyDown = (e: KeyboardEvent): void => {
    if (open && e.key === 'Escape') onClose();
  };

  return (
    <nav id={id} aria-label="Navigation du studio" class={open ? styles.navOpen : styles.nav} onKeyDown={onKeyDown}>
      {GROUPS.map((group, i) => {
        const labelId = `${id}-section-${String(i)}`;
        return (
          <div key={labelId} class={styles.group}>
            {group.section !== null && <p id={labelId} class={styles.section}>{group.section}</p>}
            <ul class={styles.list} aria-labelledby={group.section !== null ? labelId : undefined}>
              {group.routes.map((route) => (
                <li key={route.path}>
                  <a
                    class={styles.item}
                    href={hrefOf(route)}
                    aria-current={route.path === activePath ? 'page' : undefined}
                  >
                    {route.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
