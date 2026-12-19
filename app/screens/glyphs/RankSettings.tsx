// The Grades tab's settings: every control of the old rank generator, in its four groups. Each control
// sends its raw DOM value as a FormEdit; the form module checks it (boundary) and the panel applies it.
import { BG_MODES } from '../../../src/rules/ranks/badge';
import { PRESETS, type BadgeColours } from '../../../src/rules/ranks/palette';
import {
  BG_MODE_LABELS, GUI_SCALES, SHADOW_DIR_LABELS, SHADOW_DIRS, shadowDirOf, TEXT_LIMITS,
  type FlagSetting, type FormEdit, type NumberSetting, type RankForm, type TextField,
} from '../../ranks/form';
import styles from './Glyphs.module.css';
import r from './Ranks.module.css';

type Edit = (edit: FormEdit) => void;
const value = (e: Event): string => (e.currentTarget as HTMLInputElement | HTMLSelectElement).value;
const checked = (e: Event): boolean => (e.currentTarget as HTMLInputElement).checked;

function TextBox({ id, label, field, form, onEdit, placeholder }: {
  readonly id: string; readonly label: string; readonly field: TextField; readonly form: RankForm; readonly onEdit: Edit; readonly placeholder?: string;
}) {
  return (
    <label class={r.field}>
      {label}
      <input
        id={id} class={styles.input} type="text" spellcheck={false} autocomplete="off" maxLength={TEXT_LIMITS[field]}
        placeholder={placeholder} value={form[field]} onInput={(e) => { onEdit({ kind: 'text', field, value: value(e) }); }}
      />
    </label>
  );
}

function Select({ id, label, current, options, onChange }: {
  readonly id: string; readonly label: string; readonly current: string;
  readonly options: readonly (readonly [string, string])[]; readonly onChange: (v: string) => void;
}) {
  return (
    <label class={r.field}>
      {label}
      <select id={id} class={styles.select} value={current} onChange={(e) => { onChange(value(e)); }}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  );
}

function Range({ id, label, setting, min, max, form, onEdit, unit = ' px' }: {
  readonly id: string; readonly label: string; readonly setting: NumberSetting; readonly min: number; readonly max: number;
  readonly form: RankForm; readonly onEdit: Edit; readonly unit?: string;
}) {
  const v = String(form.settings[setting]);
  return (
    <label class={r.field}>
      {label}
      <span class={r.range}>
        <input id={id} type="range" min={min} max={max} step={1} value={v}
          onInput={(e) => { onEdit({ kind: 'number', key: setting, value: value(e) }); }} />
        <output for={id}>{unit === '' ? v : v + unit}</output>
      </span>
    </label>
  );
}

function Colour({ id, label, colour, form, onEdit, flag }: {
  readonly id: string; readonly label: string; readonly colour: keyof BadgeColours; readonly form: RankForm; readonly onEdit: Edit;
  /** A switch in front of the colour (Contour, Ombre, Liseré): its checkbox comes first, like the old page. */
  readonly flag?: { readonly id: string; readonly key: FlagSetting };
}) {
  const swatch = (
    <input id={id} class={r.colour} type="color" value={form.colours[colour]} aria-label={flag ? 'Couleur : ' + label : undefined}
      onInput={(e) => { onEdit({ kind: 'colour', key: colour, value: value(e) }); }} />
  );
  if (flag) {
    return (
      <div class={r.row}>
        <label class={r.check}>
          <input id={flag.id} type="checkbox" checked={form.settings[flag.key]} onChange={(e) => { onEdit({ kind: 'flag', key: flag.key, value: checked(e) }); }} />
          {label}
        </label>
        {swatch}
      </div>
    );
  }
  return <label class={r.row}>{label}{swatch}</label>;
}

export function RankSettings({ form, onEdit }: { readonly form: RankForm; readonly onEdit: Edit }) {
  const s = form.settings;
  const level = form.mode === 'level';
  const presetOptions: (readonly [string, string])[] = [['', '— choisir —'], ...[...PRESETS.keys()].map((n) => [n, n] as const)];
  return (
    <>
      <section class={styles.panel} aria-labelledby="rank-h-icon">
        <h2 id="rank-h-icon">Icône</h2>
        <Select id="rank-mode" label="Type" current={form.mode}
          options={[['rank', 'Grade (texte en entier)'], ['level', 'Niveau (12 pièces)']]}
          onChange={(v) => { onEdit({ kind: 'mode', value: v }); }} />
        {level ? (
          <>
            <div class={r.grid}>
              <TextBox id="rank-style" label="Style" field="style" form={form} onEdit={onEdit} />
              <TextBox id="rank-sample" label="Niveau d’aperçu" field="sample" form={form} onEdit={onEdit} />
            </div>
            <p class={r.hint}>
              Le style nomme les pièces : <code class={r.code}>&lt;style&gt;_left</code>, <code class={r.code}>_0</code> à{' '}
              <code class={r.code}>_9</code>, <code class={r.code}>_right</code>. Un style par couleur.
            </p>
          </>
        ) : (
          <>
            <TextBox id="rank-text" label="Texte" field="text" form={form} onEdit={onEdit} />
            <p class={r.hint}>Majuscules, chiffres et <code class={r.code}>- + ! ? . : [ ] ' *</code>. Accents retirés.</p>
            <TextBox id="rank-id" label="Identifiant" field="rankId" form={form} onEdit={onEdit} placeholder="d’après le texte" />
            <p class={r.hint}>
              Le dossier <code class={r.code}>glyphs/&lt;id&gt;</code> du pack : minuscules, chiffres, <code class={r.code}>_ . -</code>,
              sans <code class={r.code}>raw_</code> au début. Vide : tiré du texte.
            </p>
          </>
        )}
      </section>

      <section class={styles.panel} aria-labelledby="rank-h-colours">
        <h2 id="rank-h-colours">Couleurs</h2>
        <Select id="rank-preset" label="Préréglage" current={form.preset} options={presetOptions}
          onChange={(v) => { onEdit({ kind: 'preset', value: v }); }} />
        <Colour id="rank-fg" label="Lettres" colour="fg" form={form} onEdit={onEdit} />
        <Colour id="rank-bg" label="Fond" colour="bg" form={form} onEdit={onEdit} />
        <Select id="rank-bgmode" label="Effet du fond" current={s.bgMode}
          options={BG_MODES.map((m) => [m, BG_MODE_LABELS[m]] as const)}
          onChange={(v) => { onEdit({ kind: 'bgMode', value: v }); }} />
        <Colour id="rank-bg2" label="Seconde couleur du fond" colour="bg2" form={form} onEdit={onEdit} />
        <label class={r.check}>
          <input id="rank-bevel-on" type="checkbox" checked={s.bevelOn} onChange={(e) => { onEdit({ kind: 'flag', key: 'bevelOn', value: checked(e) }); }} />
          Relief (biseau)
        </label>
        <Range id="rank-bevel" label="Force du relief" setting="bevel" min={1} max={5} unit="" form={form} onEdit={onEdit} />
      </section>

      <section class={styles.panel} aria-labelledby="rank-h-letters">
        <h2 id="rank-h-letters">Lettres</h2>
        <Range id="rank-rows" label="Hauteur des lettres" setting="rows" min={5} max={14} form={form} onEdit={onEdit} />
        <div class={r.grid}>
          <Select id="rank-wide" label="Largeur" current={String(s.wide)} options={[['1', 'Normale'], ['2', 'Large (×2)']]}
            onChange={(v) => { onEdit({ kind: 'number', key: 'wide', value: v }); }} />
          <Select id="rank-weight" label="Épaisseur du trait" current={String(s.weight)} options={[['1', 'Fine (1 px)'], ['2', 'Grasse (2 px)']]}
            onChange={(v) => { onEdit({ kind: 'number', key: 'weight', value: v }); }} />
        </div>
        <Range id="rank-spacing" label="Espacement" setting="spacing" min={0} max={3} form={form} onEdit={onEdit} />
        <Colour id="rank-outline" label="Contour" colour="outline" form={form} onEdit={onEdit} flag={{ id: 'rank-outline-on', key: 'outlineOn' }} />
        <Colour id="rank-shadow" label="Ombre" colour="shadow" form={form} onEdit={onEdit} flag={{ id: 'rank-shadow-on', key: 'shadowOn' }} />
        <Select id="rank-shadow-dir" label="Décalage de l’ombre" current={shadowDirOf(s)}
          options={SHADOW_DIRS.map((d) => [d, SHADOW_DIR_LABELS[d]] as const)}
          onChange={(v) => { onEdit({ kind: 'shadowDir', value: v }); }} />
      </section>

      <section class={styles.panel} aria-labelledby="rank-h-border">
        <h2 id="rank-h-border">Bordure et forme</h2>
        <Range id="rank-border-width" label="Épaisseur de bordure" setting="border" min={0} max={3} form={form} onEdit={onEdit} />
        <Colour id="rank-border" label="Couleur de bordure" colour="border" form={form} onEdit={onEdit} />
        <Colour id="rank-inner" label="Liseré intérieur" colour="inner" form={form} onEdit={onEdit} flag={{ id: 'rank-inner-on', key: 'innerOn' }} />
        <Select id="rank-corners" label="Coins" current={String(s.corners)} options={[['0', 'Carrés'], ['1', 'Arrondis'], ['2', 'Très arrondis']]}
          onChange={(v) => { onEdit({ kind: 'number', key: 'corners', value: v }); }} />
        <Range id="rank-padx" label="Marge gauche / droite" setting="padX" min={0} max={8} form={form} onEdit={onEdit} />
      </section>
    </>
  );
}

/** The preview scale select, shown in the preview card (the old page put it there too). */
export function GuiSelect({ form, onEdit }: { readonly form: RankForm; readonly onEdit: Edit }) {
  return (
    <Select id="rank-gui" label="Échelle d’interface" current={String(form.gui)} options={GUI_SCALES.map((g) => [String(g), String(g)] as const)}
      onChange={(v) => { onEdit({ kind: 'gui', value: v }); }} />
  );
}
