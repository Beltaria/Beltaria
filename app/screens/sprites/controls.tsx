// Small controls shared by the three tabs. Every text is rendered as text (JSX children), never as markup.
import type { ComponentChildren } from 'preact';
import type { Notice } from '../../sprites/store';
import styles from './Sprites.module.css';

/** Joins CSS module classes, leaving out the missing and switched-off ones. */
export function cx(...names: readonly (string | false | null | undefined)[]): string {
  return names.filter((n): n is string => typeof n === 'string' && n !== '').join(' ');
}

interface RangeProps {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly shown: string;
  readonly hint?: string;
  readonly onValue: (v: number) => void;
}

/** A slider with its label and its current value, as on the old forge ("10 frames", "52%"). */
export function Range({ id, label, value, min, max, shown, hint, onValue }: RangeProps) {
  return (
    <div class={styles.field}>
      <div class={styles.fieldHead}>
        <label for={id}>{label}</label>
        <output id={`${id}-value`} for={id}>{shown}</output>
      </div>
      <input
        id={id}
        class={styles.range}
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        aria-valuetext={shown}
        onInput={(e) => { onValue(Number.parseInt(e.currentTarget.value, 10)); }}
      />
      {hint ? <span class={styles.muted}>{hint}</span> : null}
    </div>
  );
}

interface SelectProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string; readonly disabled?: boolean }[];
  readonly onValue: (v: string) => void;
}

export function Select({ id, label, value, options, onValue }: SelectProps) {
  return (
    <label class={styles.field} for={id}>
      <span>{label}</span>
      <select id={id} class={styles.select} value={value} onChange={(e) => { onValue(e.currentTarget.value); }}>
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled ?? false}>{o.label}</option>)}
      </select>
    </label>
  );
}

interface CheckProps {
  readonly id: string;
  readonly checked: boolean;
  readonly onValue: (v: boolean) => void;
  readonly children: ComponentChildren;
}

export function Check({ id, checked, onValue, children }: CheckProps) {
  return (
    <label class={styles.check} for={id}>
      <input id={id} type="checkbox" checked={checked} onChange={(e) => { onValue(e.currentTarget.checked); }} />
      <span>{children}</span>
    </label>
  );
}

interface FileButtonProps {
  readonly id: string;
  readonly label: string;
  readonly accept: string;
  readonly multiple?: boolean;
  readonly primary?: boolean;
  readonly onFiles: (input: HTMLInputElement) => void;
}

/** A visually hidden file input whose label is the visible button (keyboard focus shows on the label). */
export function FileButton({ id, label, accept, multiple, primary, onFiles }: FileButtonProps) {
  return (
    <div class={styles.fileControl}>
      <input id={id} class="sr-only" type="file" accept={accept} multiple={multiple ?? false} onChange={(e) => { onFiles(e.currentTarget); }} />
      <label for={id} class={primary ? styles.primary : styles.button}>{label}</label>
    </div>
  );
}

export function Notices({ id, notices }: { readonly id: string; readonly notices: readonly Notice[] }) {
  return (
    <ul id={id} class={styles.notes} role="status" aria-live="polite">
      {notices.map((n, i) => <li key={i} class={styles.note} data-tone={n.tone}>{n.text}</li>)}
    </ul>
  );
}
