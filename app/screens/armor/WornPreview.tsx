// "Aperçu porté": the mannequin's 64x64 skin dressed with the worn layers (the old preview's 2D pass, same
// pixels), its flat front and back views, and the animated enchantment glow. The 3D viewer of the old page
// is not carried over: it loaded a library from another site, and the screen makes no such request.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Pixels } from '../../../src/rules/fusion/palette';
import { paintSkin, paintView } from '../../armor/paint';
import { BACK_VIEW, FRONT_VIEW, GLOW_PERIOD_MS, nextWave } from '../../armor/skin';
import { VIEWER_HINT } from '../../armor/wording';
import styles from './Armor.module.css';

interface WornPreviewProps {
  readonly layer1: Pixels | null;
  readonly layer2: Pixels | null;
}

export function WornPreview({ layer1, layer2 }: WornPreviewProps) {
  const skinRef = useRef<HTMLCanvasElement>(null);
  const frontRef = useRef<HTMLCanvasElement>(null);
  const backRef = useRef<HTMLCanvasElement>(null);
  const [glowing, setGlowing] = useState(false);
  const [wave, setWave] = useState(0);
  const dressed = layer1 !== null || layer2 !== null;

  // The glow moves every 50 ms while it is on and something is worn (the old page's period and step).
  useEffect(() => {
    if (!glowing || !dressed) return;
    const timer = setInterval(() => { setWave(nextWave); }, GLOW_PERIOD_MS);
    return () => { clearInterval(timer); };
  }, [glowing, dressed]);

  useEffect(() => {
    const skin = skinRef.current;
    if (!skin) return;
    paintSkin(skin, layer1, layer2, glowing ? wave : null);
    if (frontRef.current) paintView(frontRef.current, skin, FRONT_VIEW);
    if (backRef.current) paintView(backRef.current, skin, BACK_VIEW);
  }, [layer1, layer2, glowing, wave]);

  return (
    <>
      <div class={styles.views}>
        <figure class={styles.view}>
          <canvas ref={frontRef} class={styles.figure} role="img" aria-label="Armure portée, de face" />
          <figcaption>Face</figcaption>
        </figure>
        <figure class={styles.view}>
          <canvas ref={backRef} class={styles.figure} role="img" aria-label="Armure portée, de dos" />
          <figcaption>Dos</figcaption>
        </figure>
        <figure class={styles.view}>
          <canvas ref={skinRef} id="skin_canvas" data-testid="skin" class={styles.skin} role="img" aria-label="Texture du joueur habillé (64 × 64)" />
          <figcaption>Texture portée</figcaption>
        </figure>
      </div>
      {!dressed && <p id="viewerHint" class={styles.muted}>{VIEWER_HINT}</p>}
      <label class={styles.toggle}>
        <input id="glowing" type="checkbox" checked={glowing} onChange={(e) => { setGlowing(e.currentTarget.checked); }} /> ✨ Enchantement animé
      </label>
    </>
  );
}
