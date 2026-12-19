import type { LegacyTool } from '../routes';
import styles from './LegacyLinks.module.css';

interface LegacyLinksProps {
  readonly tools: readonly LegacyTool[];
}

/** Links to the legacy tool pages that still cover a screen's content. */
export function LegacyLinks({ tools }: LegacyLinksProps) {
  return (
    <ul class={styles.list}>
      {tools.map((tool) => (
        <li key={tool.href}>
          <a class={styles.link} href={tool.href} data-legacy>{tool.label}</a>
        </li>
      ))}
    </ul>
  );
}
