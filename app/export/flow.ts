// The Export screen's write flow (Observer pattern: the screen subscribes and re-renders): prepare a plan
// (what each path holds now: created, replaced or identical), show it, then write exactly that plan
// through the pack writer and show one result per file.
//
// Synchronization story.
// - Writers of `state`: this class's methods only (prepare, write, drop), called by the screen on the UI
//   thread. Newest preparation wins: prepare and drop bump a generation, and a preparation that is no
//   longer the newest writes nothing more (its check and its write are never separated by an await).
// - The plan is a snapshot: the bytes shown are the bytes written, and the writer it was prepared with is
//   the writer it writes through. keepOnlyFor drops a preparation or a plan once the opened folder
//   (writer) or the files change, so a plan is never written into another folder nor with other bytes.
// - Writes into the folder belong to the PackWriter (src/pack/write.ts): its FIFO queue, the origin-wide
//   Web Lock `beltaria-pack-write` across tabs, and the compare step against the bytes `load` recorded
//   here. A file another tab or program changed after the preparation is refused (`changed`, `appeared`,
//   `vanished`), never overwritten.
// - A file built on top of the folder's own (chars.json, `base`) is planned only when the bytes loaded
//   here decode to that base: between the screen's read and this load, a change by another tab or
//   program leaves it `stale` (not written); after this load, the writer's compare step refuses it.
// - A write is irreversible: once started it runs to its end and its report is always shown, whatever
//   happens meanwhile (prepare and drop are refused while it runs). A file that ends "unknown" is said so,
//   never retried nor rolled back (that would be a blind compensation): the user checks it and prepares
//   again, which loads it again.
import { PackError } from '../../src/pack/source';
import { sameBytes, type FileChange, type PackWriter, type WriteReport } from '../../src/pack/write';
import { sameFiles, type ExportFile } from './files';

export type Change = 'create' | 'replace' | 'same';

/**
 * `unreadable`: the path could not be read. `stale`: a file built on top of the folder's own (its
 * `base`) while the folder no longer holds that base. Neither is written.
 */
export type PlannedFile =
  | (ExportFile & { readonly status: Change })
  | (ExportFile & { readonly status: 'unreadable' | 'stale'; readonly detail: string });

export const STALE_DETAIL = 'Le fichier du dossier n’est plus celui que l’écran Icônes a lu : l’écrire effacerait ce qu’il a gagné depuis. Relis le dossier dans l’écran Icônes, puis compare à nouveau.';

const decoder = new TextDecoder();

/** Whether the folder's file (`now`) is still the `base` a file was built on. */
function holdsBase(now: { readonly kind: 'absent' } | { readonly kind: 'file'; readonly bytes: Uint8Array }, base: string | null): boolean {
  return now.kind === 'absent' ? base === null : base !== null && decoder.decode(now.bytes) === base;
}

export interface Plan {
  readonly writer: PackWriter;
  /** The opened folder's name when the plan was made, shown with the result. */
  readonly folder: string;
  readonly files: readonly PlannedFile[];
}

export type FlowState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'preparing'; readonly writer: PackWriter; readonly files: readonly ExportFile[]; readonly done: number; readonly total: number }
  | { readonly kind: 'ready'; readonly plan: Plan }
  | { readonly kind: 'writing'; readonly plan: Plan }
  | { readonly kind: 'done'; readonly plan: Plan; readonly report: WriteReport };

export type FlowOutcome = 'done' | 'superseded' | 'busy' | 'nothing';

/** The files of a plan that change the folder: created or replaced. */
export const changesOf = (plan: Plan): FileChange[] =>
  plan.files.filter((f) => f.status === 'create' || f.status === 'replace').map((f) => ({ path: f.path, bytes: f.bytes }));

/** Why a path could not be read before writing, in French. */
export function loadProblem(e: unknown): string {
  if (e instanceof PackError) {
    if (e.code === 'bad-path') return 'Chemin refusé : le Studio n’écrit jamais à cet endroit.';
    if (e.code === 'unreadable') return 'Un dossier porte ce nom : impossible d’y écrire ce fichier.';
    if (e.code === 'root-unreadable') return 'Le dossier ouvert ne peut plus être lu (déplacé, supprimé ou disque retiré).';
  }
  return 'Lecture impossible : ' + (e instanceof Error ? e.message : String(e));
}

const IDLE: FlowState = Object.freeze({ kind: 'idle' });

export class ExportFlow {
  private state: FlowState = IDLE;
  private generation = 0;
  private readonly listeners = new Set<(state: FlowState) => void>();

  getState(): FlowState {
    return this.state;
  }

  subscribe(listener: (state: FlowState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private set(state: FlowState): void {
    this.state = state;
    for (const l of this.listeners) l(state);
  }

  /** Loads every path through `writer` and compares it with the bytes to write. */
  async prepare(writer: PackWriter, folder: string, files: readonly ExportFile[]): Promise<FlowOutcome> {
    if (this.state.kind === 'writing') return 'busy';
    const g = ++this.generation;
    this.set({ kind: 'preparing', writer, files, done: 0, total: files.length });
    const planned: PlannedFile[] = [];
    for (const f of files) {
      let row: PlannedFile;
      try {
        const now = await writer.load(f.path);
        if (now.kind === 'file' && sameBytes(now.bytes, f.bytes)) row = { ...f, status: 'same' };
        else if (f.base !== undefined && !holdsBase(now, f.base)) row = { ...f, status: 'stale', detail: STALE_DETAIL };
        else row = { ...f, status: now.kind === 'absent' ? 'create' : 'replace' };
      } catch (e) {
        row = { ...f, status: 'unreadable', detail: loadProblem(e) };
      }
      if (g !== this.generation) return 'superseded';
      planned.push(row);
      this.set({ kind: 'preparing', writer, files, done: planned.length, total: files.length });
    }
    this.set({ kind: 'ready', plan: { writer, folder, files: planned } });
    return 'done';
  }

  /**
   * Writes the ready plan. Calls the writer synchronously, inside the click (the permission prompt
   * needs that user gesture). The report is always shown once the write ends.
   */
  async write(): Promise<FlowOutcome> {
    const s = this.state;
    if (s.kind === 'writing') return 'busy';
    if (s.kind !== 'ready') return 'nothing';
    const changes = changesOf(s.plan);
    if (changes.length === 0) return 'nothing';
    const run = s.plan.writer.write(changes);
    this.generation++;
    this.set({ kind: 'writing', plan: s.plan });
    const report = await run;
    this.set({ kind: 'done', plan: s.plan, report });
    return 'done';
  }

  /**
   * Keeps a preparation or a ready plan only while it is for `writer` (the folder open now) and these
   * exact `files` (same paths, same bytes, same order); drops it otherwise. The screen calls it on
   * every change of either, so a plan is never written into another folder nor with other bytes.
   */
  keepOnlyFor(writer: PackWriter | null, files: readonly ExportFile[]): void {
    const s = this.state;
    if (s.kind !== 'preparing' && s.kind !== 'ready') return;
    const was = s.kind === 'ready' ? s.plan.writer : s.writer;
    const compared = s.kind === 'ready' ? s.plan.files : s.files;
    if (was !== writer || !sameFiles(compared, files)) this.drop();
  }

  /** Forgets a preparation or a ready plan. A write's report stays. */
  drop(): void {
    if (this.state.kind !== 'preparing' && this.state.kind !== 'ready') return;
    this.generation++;
    this.set(IDLE);
  }
}
