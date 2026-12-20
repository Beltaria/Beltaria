// What the armour screen shows of a set, derived from the store's state with the rules of src/rules/armor
// (the same derivation as the old preview's refresh and report): pure, so the screen only renders it.
import {
  ArmorExportError,
  armorExportEntries,
  armorSummaryText,
  exportButtonLabel,
  NOTHING_LOADED,
  slotStatusText,
  validLayerSize,
  validateArmorSet,
  type ArmorReport,
} from '../../src/rules/armor/armor-set';
import type { Pixels } from '../../src/rules/fusion/palette';
import { safeDownloadName, setIdOf } from './boundary';
import type { ArmorSetState, Slot } from './store';

export interface SlotView {
  readonly text: string;
  /** 'ok' when the slot's layer (or layer.png standing in) is there, 'error' after a refused upload. */
  readonly state: 'ok' | 'error' | null;
}

export interface SetView {
  readonly setId: string;
  /** Null when nothing is loaded (the summary then asks for layers or a set). */
  readonly report: ArmorReport | null;
  readonly summary: { readonly state: 'error' | 'warn' | 'ok' | null; readonly text: string };
  /** The layers worn by the mannequin: the numbered layer, else layer.png, when its size is valid. */
  readonly worn: { readonly layer1: Pixels | null; readonly layer2: Pixels | null };
  readonly slots: Readonly<Record<Slot, SlotView>>;
  /** The zip's entry names, or null when the rules refuse the set (or nothing is loaded). */
  readonly written: readonly string[] | null;
  readonly exportLabel: string;
  readonly zipName: string;
}

function wornLayer(set: ArmorSetState, own: string): Pixels | null {
  const file = set.files.get(own) ?? set.files.get('layer.png');
  const image = file?.image ?? null;
  return image && validLayerSize(image.width, image.height) ? image : null;
}

/** The report of the rules for the set as loaded, with the id as typed (trimmed). */
export function reportOf(set: ArmorSetState): ArmorReport {
  const sizes = new Map<string, readonly [number, number]>();
  for (const [name, f] of set.files) if (f.image) sizes.set(name, [f.image.width, f.image.height]);
  return validateArmorSet({ setId: setIdOf(set.typedId), files: [...set.files.keys()], itemIcons: [...set.itemIcons.keys()], sizes });
}

/** The zip entries of the set, original bytes (throws ArmorExportError when the rules refuse it). */
export function exportEntriesOf(set: ArmorSetState, report: ArmorReport = reportOf(set)): { name: string; data: Uint8Array }[] {
  const bytes = new Map([...set.files].map(([name, f]) => [name, f.bytes] as const));
  return armorExportEntries(setIdOf(set.typedId), bytes, set.itemIcons, report);
}

function slotView(set: ArmorSetState, slot: Slot): SlotView {
  const error = set.slotErrors[slot];
  if (error !== undefined) return { text: error, state: 'error' };
  const labels: { layer1?: string; layer2?: string; shared?: string } = {};
  const l1 = set.files.get('layer_1.png');
  const l2 = set.files.get('layer_2.png');
  const shared = set.files.get('layer.png');
  if (l1) labels.layer1 = l1.label;
  if (l2) labels.layer2 = l2.label;
  if (shared) labels.shared = shared.label;
  const own = slot === '1' ? 'layer_1.png' : slot === '2' ? 'layer_2.png' : 'layer.png';
  const present = set.files.has(own) || (slot !== 'both' && set.files.has('layer.png'));
  return { text: slotStatusText(slot, labels), state: present ? 'ok' : null };
}

export function setView(set: ArmorSetState): SetView {
  const setId = setIdOf(set.typedId);
  const worn = { layer1: wornLayer(set, 'layer_1.png'), layer2: wornLayer(set, 'layer_2.png') };
  const slots = { '1': slotView(set, '1'), '2': slotView(set, '2'), both: slotView(set, 'both') };
  const common = { setId, worn, slots, exportLabel: exportButtonLabel(setId), zipName: safeDownloadName(`${setId}.zip`) };
  if (set.files.size === 0 && set.itemIcons.size === 0) {
    return { ...common, report: null, summary: set.notice !== null ? { state: 'error', text: set.notice } : { state: null, text: NOTHING_LOADED }, written: null };
  }
  const report = reportOf(set);
  const summary = armorSummaryText(setId, report.messages);
  let written: string[] | null = null;
  try {
    written = exportEntriesOf(set, report).map((e) => e.name);
  } catch (e) {
    if (!(e instanceof ArmorExportError)) throw e;
  }
  return { ...common, report, summary: set.notice !== null ? { state: 'error', text: set.notice } : summary, written };
}
