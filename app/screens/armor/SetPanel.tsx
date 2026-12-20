// The set being checked: the opened pack's sets (with a filter), the two worn layers, a set folder, zip or
// drop, and the set id. Every file goes through the store, which validates it; nothing here reads bytes.
import { useState } from 'preact/hooks';
import type { PackSource } from '../../../src/pack/source';
import { useArmor } from '../../armor/ArmorContext';
import type { ArmorState, Slot } from '../../armor/store';
import type { SetView } from '../../armor/view';
import { NO_PACK_SETS, READING } from '../../armor/wording';
import { droppedFiles, takePicked } from '../../glyphs/dom-files';
import { FilePick } from './controls';
import styles from './Armor.module.css';

const SLOTS: readonly { readonly slot: Slot; readonly id: string; readonly statusId: string; readonly title: string; readonly what: string; readonly file: string }[] = [
  { slot: '1', id: 'layer1', statusId: 'status1', title: 'Couche 1', what: 'Casque, plastron, bottes. 64 × 32', file: 'layer_1.png' },
  { slot: '2', id: 'layer2', statusId: 'status2', title: 'Couche 2', what: 'Jambières', file: 'layer_2.png' },
  { slot: 'both', id: 'layerBoth', statusId: 'statusBoth', title: 'Couche unique', what: 'Sert aux deux couches', file: 'layer.png' },
];

const detail = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The opened pack's set list: shown only under that folder's name, once its read finished. */
export function PackSets({ source, state }: { readonly source: PackSource | null; readonly state: ArmorState }) {
  const { store } = useArmor();
  const [filter, setFilter] = useState('');
  if (!source) {
    return <p class={styles.muted}>Aucun dossier ouvert : importez des couches ou un set, ou ouvrez le dossier BeltariaContent depuis l’Atelier pour lire ses sets.</p>;
  }
  const read = state.packRead?.name === source.name ? state.packRead : null;
  const loadedId = state.set.fromPack ? state.set.typedId : null;
  const wanted = filter.trim().toLowerCase();
  const shown = state.packSets.filter((id) => id.includes(wanted));
  return (
    <>
      <div class={styles.actions}>
        <p id="armor-pack-read">{packReadText(source.name, read)}</p>
        {read?.status !== 'reading' && (
          <button type="button" class={styles.button} onClick={() => { void store.loadPack(source, true); }}>Relire le dossier</button>
        )}
      </div>
      {read?.status === 'done' && (state.packSets.length === 0 ? <p class={styles.muted}>{NO_PACK_SETS}</p> : (
        <>
          <label class={styles.label} for="armor-set-filter">Filtrer les sets</label>
          <input id="armor-set-filter" class={styles.input} type="search" autocomplete="off" spellcheck={false} value={filter} onInput={(e) => { setFilter(e.currentTarget.value); }} />
          <ul class={styles.setList} aria-label="Sets du pack">
            {shown.map((id) => (
              <li key={id}>
                <button type="button" class={styles.setButton} aria-current={id === loadedId ? 'true' : undefined} onClick={() => { void store.loadPackSet(id); }}>{id}</button>
              </li>
            ))}
          </ul>
          {shown.length === 0 && <p class={styles.muted}>Aucun set ne contient « {filter.trim()} ».</p>}
        </>
      ))}
    </>
  );
}

function packReadText(name: string, read: ArmorState['packRead']): string {
  switch (read?.status) {
    case 'reading':
      return READING(name);
    case 'done':
      return 'Sets lus dans le dossier ouvert « ' + name + ' ».';
    case 'cancelled':
      return 'Lecture du dossier ouvert « ' + name + ' » annulée par un autre chargement : ses sets ne sont pas affichés.';
    case 'failed':
      return read.error ?? 'Lecture du dossier ouvert « ' + name + ' » impossible.';
    default:
      return 'Sets du dossier ouvert « ' + name + ' » non affichés.';
  }
}

/** The worn layers, the set files and the set id. */
export function SetFiles({ view, state }: { readonly view: SetView; readonly state: ArmorState }) {
  const { store } = useArmor();
  const [dragging, setDragging] = useState(false);

  const pickLayer = (slot: Slot) => (e: Event): void => {
    const file = takePicked(e.currentTarget as HTMLInputElement)[0];
    if (file) void store.loadLayer(slot, file);
  };
  const pickSet = (e: Event): void => {
    const files = takePicked(e.currentTarget as HTMLInputElement);
    if (files.length > 0) void store.loadSetFiles(files);
  };
  const onDrop = (e: DragEvent): void => {
    e.preventDefault();
    setDragging(false);
    const dt = e.dataTransfer;
    if (!dt) return;
    droppedFiles(dt).then((files) => {
      if (files.length > 0) void store.loadSetFiles(files);
    }, (err: unknown) => { store.sayExportError('❌ ' + detail(err)); });
  };
  const loading = Object.entries(state.loading).filter(([lane]) => lane === 'set' || lane.startsWith('slot'));

  return (
    <>
      <h3 class={styles.groupTitle}>Couches portées</h3>
      <div class={styles.slots}>
        {SLOTS.map((s) => (
          <div key={s.slot} class={styles.slot} data-state={view.slots[s.slot].state ?? undefined}>
            <p class={styles.slotTitle}><strong>{s.title}</strong> <code>armor/{view.setId || '<set>'}/{s.file}</code></p>
            <p class={styles.muted}>{s.what}</p>
            <FilePick id={s.id} label={'Importer ' + s.file} accept="image/png" primary={s.slot === '1'} onChange={pickLayer(s.slot)} />
            <p id={s.statusId} class={styles.status} data-state={view.slots[s.slot].state ?? undefined}>{view.slots[s.slot].text}</p>
          </div>
        ))}
      </div>
      <p class={styles.muted}>Une seule image layer.png peut servir aux deux couches. Format 1.8 : 64x32 ou un multiple HD (128x64, 512x256…) ; une couche numérotée manquante est prise dans layer.png.</p>
      <div
        id="setDrop"
        class={dragging ? styles.dropping : styles.drop}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => { setDragging(false); }}
        onDrop={onDrop}
      >
        <div class={styles.actions}>
          <FilePick id="setFolder" label="Dossier du set" folder onChange={pickSet} />
          <FilePick id="setZip" label="Zip" accept=".zip,application/zip" onChange={pickSet} />
        </div>
        <p class={styles.muted}>Ou glissez ici armor/&lt;set&gt;/, pack-src/ ou un zip. Les icônes items/&lt;set&gt;_&lt;pièce&gt;/texture.png d’un pack-src/ sont reconnues.</p>
      </div>
      <label class={styles.label} for="setId">Nom du set (armor/&lt;set&gt;/)</label>
      <input
        id="setId"
        class={styles.input}
        type="text"
        autocomplete="off"
        spellcheck={false}
        placeholder="adamant"
        value={state.set.typedId}
        onInput={(e) => { store.setTypedId(e.currentTarget.value); }}
      />
      {loading.map(([lane, label]) => <p key={lane} class={styles.muted}>Lecture : {label}…</p>)}
    </>
  );
}
