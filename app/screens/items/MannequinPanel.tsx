import { useItems } from '../../items/ItemContext';
import { mannequinText } from '../../items/wording';
import { FilePick } from './FilePick';
import styles from './Items.module.css';

/** The player around the item: shown or not, pose, armor (from the loaded files or picked), skin. */
export function MannequinPanel() {
  const { state, store } = useItems();
  const sets = state.indexed?.armorSets ?? [];
  const a = state.armor;
  const info = mannequinText(a ? { name: a.name, w1: a.layer1.width, h1: a.layer1.height, w2: a.layer2.width, h2: a.layer2.height } : null, state.ctx);
  const inSets = a !== null && sets.some((s) => s.name === a.name);
  const armorValue = a ? a.name : '';
  return (
    <details id="bcMannequin" class={styles.details} open>
      <summary>Mannequin</summary>
      <div class={styles.actions}>
        <label class={styles.check} for="bcShowPlayer">
          <input type="checkbox" id="bcShowPlayer" checked={state.showPlayer} onChange={(e) => { store.setShowPlayer(e.currentTarget.checked); }} />
          <span>Afficher le joueur (vues 3e personne et Tête)</span>
        </label>
        <label class={styles.check} for="bcShowItem">
          <input type="checkbox" id="bcShowItem" checked={state.showItem} onChange={(e) => { store.setShowItem(e.currentTarget.checked); }} />
          <span>Afficher le modèle réglé</span>
        </label>
        <label class={styles.field} for="bcPose">
          <span>Pose (vue Tête)</span>
          <select id="bcPose" class={styles.select} value={state.pose} onChange={(e) => { store.setPose(e.currentTarget.value === 'bras' ? 'bras' : 'debout'); }}>
            <option value="debout">Debout</option>
            <option value="bras">Bras écartés</option>
          </select>
        </label>
      </div>
      <div class={styles.actions}>
        <label class={styles.field} for="bcArmor">
          <span>Armure du pack</span>
          <select id="bcArmor" class={styles.select} value={armorValue} onChange={(e) => { void store.setArmor(e.currentTarget.value); }}>
            <option value="">aucune</option>
            {sets.map((s) => (
              <option key={s.name} value={s.name} disabled={s.problem !== ''}>
                {s.problem ? `${s.name} — refusé : ${s.problem}` : s.name}
              </option>
            ))}
            {a && !inSets && <option value={a.name}>{a.name}</option>}
          </select>
        </label>
        <FilePick id="bcArmorFiles" label="Couches d’armure (layer_1.png + layer_2.png, ou layer.png)" accept="image/png" multiple onPick={(files) => { void store.loadArmorFiles(files); }} />
      </div>
      <div class={styles.actions}>
        <label class={styles.field} for="bcSkin">
          <span>Peau</span>
          <select
            id="bcSkin"
            class={styles.select}
            value={state.skin ? 'custom' : 'default'}
            onChange={(e) => { if (e.currentTarget.value === 'default') void store.loadSkin(null); }}
          >
            <option value="default">Mannequin par défaut</option>
            <option value="custom" disabled={!state.skin}>Peau chargée</option>
          </select>
        </label>
        <FilePick id="bcSkinFile" label="Charger une peau (PNG 64×64 ou 64×32)" accept="image/png" onPick={(files) => { void store.loadSkin(files[0] ?? null); }} />
      </div>
      <p id="bcManInfo" class={styles.muted}>{info}</p>
      {state.armorMsg && <p class={styles.msg} data-tone={state.armorMsg.tone}>{state.armorMsg.text}</p>}
      {state.skinMsg && <p class={styles.msg} data-tone={state.skinMsg.tone}>{state.skinMsg.text}</p>}
    </details>
  );
}
