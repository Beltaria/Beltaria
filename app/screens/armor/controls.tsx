// Small controls of the armour screen: a file picker behind its label, and a canvas showing exact pixels.
import { useEffect, useRef } from 'preact/hooks';
import type { Pixels } from '../../../src/rules/fusion/palette';
import styles from './Armor.module.css';

interface FilePickProps {
  readonly id: string;
  readonly label: string;
  readonly accept?: string;
  readonly multiple?: boolean;
  readonly folder?: boolean;
  readonly primary?: boolean;
  readonly onChange: (e: Event) => void;
}

/** A visually hidden file input behind its visible label (the label shows the focus). */
export function FilePick({ id, label, accept, multiple, folder, primary, onChange }: FilePickProps) {
  return (
    <span class={styles.fileControl}>
      <input
        id={id}
        class="sr-only"
        type="file"
        {...(accept ? { accept } : {})}
        multiple={multiple ?? folder ?? false}
        {...(folder ? { webkitdirectory: true } : {})}
        onChange={onChange}
      />
      <label for={id} class={primary ? styles.primary : styles.button}>{label}</label>
    </span>
  );
}

interface PixelCanvasProps {
  readonly image: Pixels;
  readonly id?: string;
  readonly class?: string | undefined;
  readonly label: string;
}

/** The image's exact pixels at their own size; CSS scales them up without smoothing. */
export function PixelCanvas({ image, id, class: cls, label }: PixelCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canevas 2D indisponible dans ce navigateur');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  }, [image]);
  return <canvas ref={ref} {...(id ? { id } : {})} class={cls ?? styles.pixels} role="img" aria-label={label} />;
}
