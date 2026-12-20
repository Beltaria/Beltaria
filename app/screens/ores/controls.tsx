// Small form controls of the ore screen. A text field commits on "change" (Enter or leaving the
// field), as the old page did; its value follows the store, so a refused edit shows the stored value
// again on the next render.
import type { ComponentChildren } from 'preact';
import styles from './Ores.module.css';

export function Field({ label, hint, children }: { readonly label: string; readonly hint?: string; readonly children: ComponentChildren }) {
  return (
    <label class={styles.field}>
      <span>{label}</span>
      {children}
      {hint ? <span class={styles.hint}>{hint}</span> : null}
    </label>
  );
}

interface TextProps {
  readonly id: string;
  readonly value: string;
  readonly onCommit: (value: string) => void;
  readonly mono?: boolean;
  readonly placeholder?: string;
  readonly inputMode?: 'text' | 'decimal' | 'numeric';
  readonly ariaLabel?: string;
}

export function TextInput({ id, value, onCommit, mono, placeholder, inputMode, ariaLabel }: TextProps) {
  return (
    <input
      id={id}
      class={mono ? styles.inputMono : styles.input}
      type="text"
      value={value}
      autocomplete="off"
      spellcheck={false}
      {...(placeholder !== undefined ? { placeholder } : {})}
      {...(inputMode ? { inputMode } : {})}
      {...(ariaLabel ? { 'aria-label': ariaLabel } : {})}
      onChange={(e) => { onCommit(e.currentTarget.value); }}
    />
  );
}

export interface Option {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

export function Select({ id, options, value, onPick, ariaLabel }: { readonly id: string; readonly options: readonly Option[]; readonly value: string; readonly onPick: (value: string) => void; readonly ariaLabel?: string }) {
  return (
    <select id={id} class={styles.select} value={value} {...(ariaLabel ? { 'aria-label': ariaLabel } : {})} onChange={(e) => { onPick(e.currentTarget.value); }}>
      {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled ?? false}>{o.label}</option>)}
    </select>
  );
}

/** A visually hidden file input behind its visible label (the label shows the focus). */
export function FilePick({ id, label, accept, folder, primary, ariaLabel, onChange }: {
  readonly id: string;
  readonly label: string;
  readonly accept?: string;
  readonly folder?: boolean;
  readonly primary?: boolean;
  readonly ariaLabel: string;
  readonly onChange: (e: Event) => void;
}) {
  return (
    <div class={styles.fileControl}>
      <input
        id={id}
        class="sr-only"
        type="file"
        aria-label={ariaLabel}
        {...(accept ? { accept } : {})}
        multiple={folder ?? !primary}
        {...(folder ? { webkitdirectory: true } : {})}
        onChange={onChange}
      />
      <label for={id} class={primary ? styles.primary : styles.button}>{label}</label>
    </div>
  );
}
