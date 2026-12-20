// "Texture du pack": the first frame (or the running animation, 20 ticks a second) of a host's
// texture, flat and on an isometric cube, with the old page's notes.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { currentFrame, frameRect } from '../../../src/rules/ores/pack';
import type { OreTexture } from '../../ores/loader';
import { useOres } from '../../ores/OreContext';
import { selectedHost, textureCaption, textureInfo, textureOptions } from '../../ores/views';
import styles from './Ores.module.css';

/** The decoded pixels on a canvas, once per texture. */
const canvases = new WeakMap<OreTexture, HTMLCanvasElement>();
function canvasOf(t: OreTexture): HTMLCanvasElement {
  let c = canvases.get(t);
  if (!c) {
    c = document.createElement('canvas');
    c.width = t.image.width;
    c.height = t.image.height;
    c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(t.image.data), t.image.width, t.image.height), 0, 0);
    canvases.set(t, c);
  }
  return c;
}

function draw(flat: HTMLCanvasElement, cube: HTMLCanvasElement, t: OreTexture | null, fi: number): void {
  const g = flat.getContext('2d');
  const c = cube.getContext('2d');
  if (!g || !c) return;
  g.clearRect(0, 0, flat.width, flat.height);
  c.clearRect(0, 0, cube.width, cube.height);
  if (!t) return;
  const src = canvasOf(t);
  const r = frameRect(t.anim, fi);
  g.imageSmoothingEnabled = false;
  g.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, flat.width, flat.height);
  // Three faces (top, left, right), shaded like an inventory block.
  const k = 44 * 1.15;
  const cx = cube.width / 2;
  const top = 14;
  c.imageSmoothingEnabled = false;
  const face = (m: readonly [number, number, number, number, number, number], shade: number): void => {
    c.save();
    c.setTransform(...m);
    c.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, 1, 1);
    if (shade) {
      c.fillStyle = `rgba(0,0,0,${String(shade)})`;
      c.fillRect(0, 0, 1, 1);
    }
    c.restore();
  };
  face([k, k / 2, -k, k / 2, cx, top], 0);
  face([k, k / 2, 0, k, cx - k, top + k / 2], 0.2);
  face([k, -k / 2, 0, k, cx, top + k], 0.4);
}

export function TexturePanel() {
  const { state } = useOres();
  const tex = state.pack.textures;
  const selHost = selectedHost(state.doc.text, state.doc.sel);
  // The old page's choice: keep the picked host while it has a texture, follow the selected entry's
  // host when that changes and has one, else the first texture.
  const [picked, setPicked] = useState<string | null>(null);
  const lastSel = useRef<string | null>(null);
  let host = picked !== null && tex.has(picked) ? picked : selHost !== null && tex.has(selHost) ? selHost : (tex.keys().next().value ?? null);
  if (selHost !== null && tex.has(selHost) && lastSel.current !== selHost) host = selHost;
  useEffect(() => {
    lastSel.current = selHost;
    if (host !== picked) setPicked(host);
  });
  const t = host !== null ? (tex.get(host) ?? null) : null;

  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!t?.anim.animated) return undefined;
    const id = setInterval(() => { setTick((n) => n + 1); }, 50);
    return () => { clearInterval(id); };
  }, [t]);
  const fi = t ? currentFrame(t.anim, tick) : 0;

  const flat = useRef<HTMLCanvasElement>(null);
  const cube = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (flat.current && cube.current) draw(flat.current, cube.current, t, fi);
  }, [t, fi]);

  const options = useMemo(() => textureOptions(state.pack, state.res), [state.pack, state.res]);
  const info = useMemo(() => textureInfo(host, t), [host, t]);

  return (
    <section class={styles.panel} aria-labelledby="ores-h-tex">
      <h2 id="ores-h-tex"><span class={styles.step}>5</span> Texture du pack</h2>
      <label class={styles.field}>
        <span>Hôte</span>
        <select id="ores-tex-host" class={styles.select} aria-label="Hôte dont voir la texture" value={host ?? ''} onChange={(e) => { lastSel.current = selHost; setPicked(e.currentTarget.value || null); }}>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      <div class={styles.preview}>
        <figure>
          <canvas id="ores-tex-flat" ref={flat} class={styles.pixel} width={128} height={128} aria-label="Texture de l'hôte" />
          <figcaption id="ores-tex-flat-cap">{t ? textureCaption(t, fi) : 'texture.png'}</figcaption>
        </figure>
        <figure>
          <canvas id="ores-tex-cube" ref={cube} class={styles.pixel} width={144} height={144} aria-label="Le bloc dans le monde" />
          <figcaption>le bloc (vue isométrique)</figcaption>
        </figure>
      </div>
      <ul id="ores-tex-info" class={styles.notes}>
        {info.map((l, i) => <li key={i} class={styles.note} data-tone={l.kind}>{l.text}</li>)}
      </ul>
    </section>
  );
}
