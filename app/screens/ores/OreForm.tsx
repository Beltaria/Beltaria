import { DEFAULTS, translateColors } from '../../../src/rules/ores/config';
import { HOSTS, PICKAXE_TIERS, matchMaterial } from '../../../src/rules/ores/catalog';
import { rawOre } from '../../../src/rules/ores/edit';
import {
  flagSelectValue, hostSelectValue, listOf, newWorldName, numberOrText, PICKAXES_BY_TIER, rangeOf, renameWorld, setKey, showVal,
  toolMode, toolModeValue, worldsMode, worldsModeValue,
} from '../../../src/rules/ores/form';
import type { ToolMode, WorldsMode } from '../../../src/rules/ores/form';
import { colorSegments } from '../../../src/rules/ores/names';
import { DROP_KEYS, ORE_KEYS, VEIN_KEYS } from '../../../src/rules/ores/validate';
import { hasOwn, isMap, jstr } from '../../../src/rules/ores/values';
import { useOres } from '../../ores/OreContext';
import { acceptedLine } from '../../ores/views';
import { Field, Select, TextInput } from './controls';
import type { Option } from './controls';
import styles from './Ores.module.css';

type Raw = Readonly<Record<string, unknown>>;

/** The selected entry's fields; every change goes through the store, which edits only its lines. */
export function OreForm() {
  const { state, store } = useOres();
  const { text, sel } = state.doc;
  if (text === null || sel === null) return <p class={styles.muted}>{text === null ? 'Aucun fichier.' : 'Aucun minerai sélectionné.'}</p>;
  const raw = rawOre(text, sel);
  const res = state.res;
  const ore = res?.ores.find((o) => o.id === sel) ?? null;
  const err = res && hasOwn(res.perOre, sel) ? res.perOre[sel] : undefined;
  const mutate = (fn: (o: Raw) => Raw): void => { store.mutate(fn); };
  const used = res ? res.hostsUsed : {};
  const hostOptions: Option[] = [{ value: '', label: '(absent)' }, ...HOSTS.map((h) => {
    const by = hasOwn(used, h.id) ? used[h.id] : undefined;
    return { value: h.id, label: `${h.id} — ${h.wooden ? 'bois, hache' : 'pierre, pioche'}${by && by !== sel ? ' (pris par ' + by + ')' : ''}` };
  })];
  const hostValue = hostSelectValue(raw);
  if (hostValue === '*raw' && isMap(raw)) hostOptions.push({ value: '*raw', label: `valeur actuelle : ${jstr(raw.host)}` });

  const head = (
    <div class={styles.fieldsTwo}>
      <Field label="Identifiant (clé de ores.yml)" hint="minuscules, chiffres, _ ou -">
        <TextInput id="ores-f-id" value={sel} mono ariaLabel="Identifiant du minerai" onCommit={(v) => { store.renameSelected(v); }} />
      </Field>
      <Field label="Hôte" hint="le bloc vanilla occupé ; un seul minerai par hôte">
        <Select id="ores-f-host" options={hostOptions} value={hostValue} onPick={(v) => { if (v !== '*raw') mutate((o) => setKey(o, 'host', v || undefined, ORE_KEYS)); }} />
      </Field>
    </div>
  );
  if (!isMap(raw)) {
    return (
      <div class={styles.form}>
        {head}
        <p class={styles.note} data-tone="error">L'entrée {sel} n'est pas un bloc « clé: valeur » : BeltariaContent la refuse. Corrigez-la dans le texte, ou remplacez-la par un bloc minimal.</p>
        <div class={styles.actions}><button type="button" class={styles.button} onClick={() => { store.replaceMinimal(); }}>Remplacer par un bloc minimal</button></div>
      </div>
    );
  }

  return (
    <div class={styles.form}>
      {head}
      <NameGroup id={sel} raw={raw} mutate={mutate} />
      <ToolGroup raw={raw} mutate={mutate} />
      <DropGroup raw={raw} mutate={mutate} />
      <p class={styles.groupLabel}>Génération (tous les mondes)</p>
      <div class={styles.fields}>
        <VeinField id="ores-f-vpc" k="veins-per-chunk" hint="0 à 64 ; décimal = une chance (défaut 8)" def={DEFAULTS.veinsPerChunk} raw={raw} mutate={mutate} />
        <VeinField id="ores-f-size" k="vein-size" hint="1 à 64 cases (défaut 8)" def={DEFAULTS.veinSize} raw={raw} mutate={mutate} />
        <VeinField id="ores-f-miny" k="min-y" hint="0 à 255 (défaut 5)" def={DEFAULTS.minY} raw={raw} mutate={mutate} />
        <VeinField id="ores-f-maxy" k="max-y" hint="0 à 255 (défaut 40)" def={DEFAULTS.maxY} raw={raw} mutate={mutate} />
        <Field label="replace" hint="blocs remplacés (défaut STONE)">
          <TextInput id="ores-f-replace" value={showVal(raw.replace)} mono placeholder="STONE" onCommit={(v) => { mutate((o) => setKey(o, 'replace', listOf(v), ORE_KEYS)); }} />
        </Field>
      </div>
      <WorldsGroup raw={raw} inherited={ore ? ore.common : DEFAULTS} mutate={mutate} />
      {err ? (
        <p class={styles.note} data-tone="error"><b>BeltariaContent refuse cette entrée : </b>{err.message}</p>
      ) : ore ? (
        <p class={styles.note} data-tone="ok">{acceptedLine(ore)}</p>
      ) : null}
      <div class={styles.actions}>
        <button type="button" id="ores-f-remove" class={styles.danger} onClick={() => { store.removeSelected(); }}>Retirer ce minerai</button>
      </div>
    </div>
  );
}

type Mutate = (fn: (o: Raw) => Raw) => void;

function NameGroup({ id, raw, mutate }: { readonly id: string; readonly raw: Raw; readonly mutate: Mutate }) {
  const rawName = raw.name != null ? jstr(raw.name) : '';
  const isDefault = raw.name == null;
  const segments = colorSegments(isDefault ? id : translateColors(rawName), '#FFFFFF');
  return (
    <>
      <p class={styles.groupLabel}>Nom de l'item</p>
      <Field label="name (codes couleur avec &)" hint="défaut : l'identifiant">
        <TextInput id="ores-f-name" value={rawName} ariaLabel="Nom du minerai" onCommit={(v) => { mutate((o) => setKey(o, 'name', v === '' ? undefined : v, ORE_KEYS)); }} />
      </Field>
      <div id="ores-name-preview" class={styles.namePreview} aria-label="Aperçu du nom en jeu">
        {segments.map((s, i) => (
          <span
            key={i}
            style={{
              color: s.color,
              fontWeight: s.bold ? 700 : undefined,
              fontStyle: s.italic ? 'italic' : undefined,
              textDecoration: [s.underline ? 'underline' : '', s.strike ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
            }}
          >
            {s.text}
          </span>
        ))}
        {isDefault ? <span class={styles.hint}>  (identifiant, faute de name)</span> : null}
      </div>
    </>
  );
}

const TOOL_MODES = (current: ToolMode): Option[] => [
  { value: 'absent', label: '(absent) aucun outil exigé' },
  { value: 'none', label: 'NONE : aucun outil exigé' },
  { value: 'tier', label: 'un palier de pioche (échelle vanilla)' },
  { value: 'list', label: 'une liste exacte d\'items' },
  { value: 'raw', label: '(autre valeur, telle quelle)', disabled: current !== 'raw' },
];

function ToolGroup({ raw, mutate }: { readonly raw: Raw; readonly mutate: Mutate }) {
  const tm = toolMode(raw.tool);
  return (
    <>
      <p class={styles.groupLabel}>Récolte</p>
      <div class={styles.fieldsTwo}>
        <Field label="tool : ce qu'il faut tenir pour récolter" hint="sans l'outil voulu, le bloc casse et ne rend rien">
          <Select id="ores-f-tool-mode" options={TOOL_MODES(tm)} value={tm} onPick={(v) => { mutate((o) => setKey(o, 'tool', toolModeValue(v as ToolMode, o.tool), ORE_KEYS)); }} />
        </Field>
        {tm === 'tier' ? (
          <Field label="Pioche minimale" hint="GOLD_PICKAXE = palier du bois, comme en vanilla">
            <Select
              id="ores-f-tool-tier"
              options={PICKAXES_BY_TIER.map((p) => ({ value: p, label: `${p} (palier ${String(PICKAXE_TIERS[p] ?? 0)})` }))}
              value={matchMaterial(jstr(raw.tool))?.name ?? ''}
              onPick={(v) => { mutate((o) => setKey(o, 'tool', v, ORE_KEYS)); }}
            />
          </Field>
        ) : tm === 'list' || tm === 'raw' ? (
          <Field label={tm === 'list' ? 'Items acceptés (séparés par des virgules)' : 'Valeur'} hint={tm === 'list' ? 'exactement ces items, sans échelle : la seule forme qui sache dire « la hache aussi »' : ''}>
            <TextInput id="ores-f-tool-list" value={showVal(raw.tool)} mono onCommit={(v) => { mutate((o) => setKey(o, 'tool', tm === 'list' ? (listOf(v) ?? []) : (v === '' ? undefined : v), ORE_KEYS)); }} />
          </Field>
        ) : null}
      </div>
    </>
  );
}

const flagOptions = (def: boolean): Option[] => [
  { value: '', label: `(défaut : ${def ? 'oui' : 'non'})` },
  { value: 'true', label: 'true' },
  { value: 'false', label: 'false' },
  { value: '*raw', label: '(autre valeur)', disabled: true },
];

function DropGroup({ raw, mutate }: { readonly raw: Raw; readonly mutate: Mutate }) {
  const drop = raw.drop;
  const on = drop !== undefined && drop !== null;
  const dset = (k: string, v: unknown): void => {
    mutate((o) => setKey(o, 'drop', setKey(isMap(o.drop) ? o.drop : {}, k, v, DROP_KEYS), ORE_KEYS));
  };
  return (
    <>
      <p class={styles.groupLabel}>Butin</p>
      <div class={styles.sub}>
        <label class={styles.check}>
          <input id="ores-f-drop-on" type="checkbox" checked={on} onChange={(e) => { const c = e.currentTarget.checked; mutate((o) => setKey(o, 'drop', c ? {} : undefined, ORE_KEYS)); }} />
          <span>Section drop (sinon le minerai se rend lui-même)</span>
        </label>
        {on && isMap(drop) ? (
          <div class={styles.fields}>
            <Field label="item" hint="id d'items.yml ou matière Bukkit">
              <TextInput id="ores-f-drop-item" value={showVal(drop.item)} mono onCommit={(v) => { dset('item', v === '' ? undefined : v); }} />
            </Field>
            <Field label="data" hint="0 à 32767, défaut 0">
              <TextInput id="ores-f-drop-data" value={showVal(drop.data)} inputMode="numeric" onCommit={(v) => { dset('data', numberOrText(v)); }} />
            </Field>
            <Field label="amount" hint="n ou min, max ; défaut 1">
              <TextInput id="ores-f-drop-amount" value={showVal(drop.amount)} mono onCommit={(v) => { dset('amount', rangeOf(v)); }} />
            </Field>
            <Field label="experience" hint="n ou min, max ; défaut 0">
              <TextInput id="ores-f-drop-exp" value={showVal(drop.experience)} mono onCommit={(v) => { dset('experience', rangeOf(v)); }} />
            </Field>
            <Field label="fortune" hint="multiplie la quantité">
              <Select id="ores-f-drop-fortune" options={flagOptions(false)} value={flagSelectValue(drop.fortune)} onPick={(v) => { dset('fortune', v === '' ? undefined : v === 'true'); }} />
            </Field>
            <Field label="silk-touch" hint="la Soie rend le bloc">
              <Select id="ores-f-drop-silk" options={flagOptions(true)} value={flagSelectValue(drop['silk-touch'])} onPick={(v) => { dset('silk-touch', v === '' ? undefined : v === 'true'); }} />
            </Field>
          </div>
        ) : on ? (
          <p class={styles.muted}>drop vaut « {jstr(drop)} » : ce n'est pas un bloc, BeltariaContent le refuse. Décochez pour le retirer.</p>
        ) : null}
      </div>
    </>
  );
}

function VeinField({ id, k, hint, def, raw, mutate }: { readonly id: string; readonly k: string; readonly hint: string; readonly def: number; readonly raw: Raw; readonly mutate: Mutate }) {
  return (
    <Field label={k} hint={hint}>
      <TextInput id={id} value={showVal(raw[k])} inputMode="decimal" placeholder={String(def)} onCommit={(v) => { mutate((o) => setKey(o, k, numberOrText(v), ORE_KEYS)); }} />
    </Field>
  );
}

const WORLD_MODES = (current: WorldsMode): Option[] => [
  { value: 'none', label: '(absent) nulle part' },
  { value: 'list', label: 'une liste : mêmes réglages partout' },
  { value: 'map', label: 'un bloc par monde : réglages repris' },
  { value: 'raw', label: '(autre valeur)', disabled: current !== 'raw' },
];

interface Inherited { readonly veinsPerChunk: number; readonly veinSize: number; readonly minY: number; readonly maxY: number; readonly replace: readonly string[] }

function WorldsGroup({ raw, inherited, mutate }: { readonly raw: Raw; readonly inherited: Inherited; readonly mutate: Mutate }) {
  const wm = worldsMode(raw.worlds);
  const worlds = isMap(raw.worlds) ? raw.worlds : null;
  /** Writes `worlds` back, only while it is still a map (a stale form never turns it into one). */
  const onWorlds = (fn: (ws: Raw) => Raw): void => {
    mutate((o) => (isMap(o.worlds) ? setKey(o, 'worlds', fn(o.worlds), ORE_KEYS) : o));
  };
  return (
    <>
      <p class={styles.groupLabel}>Mondes</p>
      <div class={styles.sub}>
        <Field label="worlds : où il se génère" hint="un monde absent n'en reçoit aucun">
          <Select id="ores-f-worlds-mode" options={WORLD_MODES(wm)} value={wm} onPick={(v) => { mutate((o) => setKey(o, 'worlds', worldsModeValue(v as WorldsMode, o.worlds), ORE_KEYS)); }} />
        </Field>
        {wm === 'list' ? (
          <Field label="Mondes (séparés par des virgules)">
            <TextInput id="ores-f-worlds-list" value={showVal(raw.worlds)} mono onCommit={(v) => { mutate((o) => setKey(o, 'worlds', listOf(v) ?? [], ORE_KEYS)); }} />
          </Field>
        ) : null}
        {worlds ? (
          <>
            {Object.keys(worlds).map((wn, i) => (
              <WorldBox key={wn} index={i} name={wn} value={worlds[wn]} inherited={inherited} onWorlds={onWorlds} />
            ))}
            <div class={styles.actions}>
              <button type="button" id="ores-f-add-world" class={styles.button} onClick={() => { onWorlds((ws) => setKey(ws, newWorldName(ws), {})); }}>+ Monde</button>
            </div>
            <p class={styles.hint}>Champ vide = repris du minerai ; un monde sans réglage s'écrit « monde: {'{}'} » (les accolades ne sont pas décoratives).</p>
          </>
        ) : null}
        {wm === 'raw' ? <p class={styles.muted}>worlds vaut « {jstr(raw.worlds)} » : ni liste ni bloc, BeltariaContent le refuse.</p> : null}
      </div>
    </>
  );
}

function WorldBox({ index, name, value, inherited, onWorlds }: {
  readonly index: number;
  readonly name: string;
  readonly value: unknown;
  readonly inherited: Inherited;
  readonly onWorlds: (fn: (ws: Raw) => Raw) => void;
}) {
  const set = (k: string, v: unknown): void => {
    onWorlds((ws) => setKey(ws, name, setKey(isMap(ws[name]) ? ws[name] : {}, k, v, VEIN_KEYS)));
  };
  const wf = (k: string, def: string) => (
    <Field label={k}>
      <TextInput
        id={`ores-f-w${String(index)}-${k}`}
        value={isMap(value) ? showVal(value[k]) : ''}
        mono={k === 'replace'}
        inputMode={k === 'replace' ? 'text' : 'decimal'}
        placeholder={def}
        onCommit={(v) => { set(k, k === 'replace' ? listOf(v) : numberOrText(v)); }}
      />
    </Field>
  );
  return (
    <div class={styles.world}>
      <div class={styles.worldHead}>
        <Field label="Monde">
          <TextInput id={`ores-f-w${String(index)}-name`} value={name} mono onCommit={(v) => { onWorlds((ws) => renameWorld(ws, name, v)); }} />
        </Field>
        <button type="button" class={styles.button} aria-label={`Retirer le monde ${name}`} onClick={() => { onWorlds((ws) => setKey(ws, name, undefined)); }}>Retirer</button>
      </div>
      {isMap(value) || value === null || value === undefined ? (
        <div class={styles.fields}>
          {wf('veins-per-chunk', String(inherited.veinsPerChunk))}
          {wf('vein-size', String(inherited.veinSize))}
          {wf('min-y', String(inherited.minY))}
          {wf('max-y', String(inherited.maxY))}
          {wf('replace', inherited.replace.join(', '))}
        </div>
      ) : (
        <p class={styles.muted}>vaut « {jstr(value)} » : pas un bloc, BeltariaContent le refuse.</p>
      )}
    </div>
  );
}
