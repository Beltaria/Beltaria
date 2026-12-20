import { takePicked } from '../../glyphs/dom-files';
import type { OfferedFile } from '../../items/files';
import styles from './Items.module.css';

interface FilePickProps {
  readonly id: string;
  readonly label: string;
  readonly accept?: string;
  readonly multiple?: boolean;
  readonly folder?: boolean;
  readonly primary?: boolean;
  readonly onPick: (files: OfferedFile[]) => void;
}

/** A file input styled as a 44 px button; the picked files are copied out and the input reset. */
export function FilePick({ id, label, accept, multiple, folder, primary, onPick }: FilePickProps) {
  return (
    <div class={styles.fileControl}>
      <input
        id={id}
        class="sr-only"
        type="file"
        {...(accept ? { accept } : {})}
        multiple={multiple ?? folder ?? false}
        {...(folder ? { webkitdirectory: true } : {})}
        onChange={(e) => {
          const files = takePicked(e.currentTarget);
          if (files.length > 0) onPick(files);
        }}
      />
      <label for={id} class={primary ? styles.primary : styles.button}>{label}</label>
    </div>
  );
}
