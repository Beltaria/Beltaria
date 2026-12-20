import { indexPack, type IndexOptions, type PackIndex } from './pack-index';
import { recognize, type Refusal } from './recognize';
import { PackError, type PackSource } from './source';
import { createPackWriter, type PackWriter, type WriteTarget } from './write';

/** Where the open source comes from: a picked folder (remembered) or an import (not remembered). */
export type SourceOrigin = 'folder' | 'import';

/** Why the last attempt left no folder open, for the open-folder screen. */
export type Notice =
  | { readonly kind: 'refused'; readonly name: string; readonly refusal: Refusal }
  | { readonly kind: 'unreadable'; readonly name: string; readonly detail: string }
  /** A step around the folder failed: the system picker, or forgetting the remembered folder. */
  | { readonly kind: 'failed'; readonly step: 'picker' | 'forget'; readonly detail: string };

/** The pack is open and read, but something around it went wrong. */
export interface OpenWarning {
  /** The folder could not be remembered for the next visit. */
  readonly kind: 'not-remembered';
  readonly detail: string;
}

export type PackState =
  | { readonly status: 'restoring' }
  | { readonly status: 'empty'; readonly notice: Notice | null }
  | { readonly status: 'reopen'; readonly name: string }
  /** The folder itself cannot be read (moved, deleted, drive unplugged): it is kept, to retry later. */
  | { readonly status: 'unreachable'; readonly name: string; readonly detail: string }
  | { readonly status: 'indexing'; readonly name: string; readonly done: number; readonly total: number }
  | {
      readonly status: 'open';
      readonly source: PackSource;
      readonly origin: SourceOrigin;
      /**
       * The only way the screens change files in this folder (src/pack/write.ts): one writer per opening,
       * over this exact source, so its records never outlive the folder they were read from. Read-only
       * (`writable` false) for an import, or where the browser gave no write target.
       */
      readonly writer: PackWriter;
      readonly index: PackIndex;
      readonly warning: OpenWarning | null;
    };

/** The message of `error`, for the detail line of a notice. */
export const detailOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * One user request (open, restore, close) against the session. Starting a request aborts the previous one
 * (cancellation token); a request only changes the state while it is the newest.
 */
export interface PackRequest {
  readonly signal: AbortSignal;
}

/**
 * - `open`: read and shown;
 * - `refused`: the folder was read and is not a project, or a read inside it failed;
 * - `unreachable`: the folder itself cannot be read;
 * - `superseded`: a newer request took over, nothing was written for this one.
 */
export type OpenOutcome = 'open' | 'refused' | 'unreachable' | 'superseded';

const isRootUnreadable = (e: unknown): boolean => e instanceof PackError && e.code === 'root-unreadable';

/**
 * The app-level store of the opened pack: the current source and its index (Observer pattern: the UI
 * subscribes and re-renders on every change).
 *
 * Newest request wins: `begin()` aborts the running request's AbortController and hands out a fresh one.
 * Every state write made on behalf of a request first checks that its signal is not aborted, and the
 * indexing itself stops at its next checkpoint, so an older indexing result can never overwrite a newer
 * state. All writes happen on the one UI thread, between awaits: the check and the write are not separated
 * by any await, so no other request can land in between.
 */
export class PackSession {
  private state: PackState;
  private readonly listeners = new Set<(state: PackState) => void>();
  private current = new AbortController();

  constructor(
    initial: PackState,
    private readonly indexOptions: Pick<IndexOptions, 'pause' | 'step'> = {},
  ) {
    this.state = initial;
  }

  getState(): PackState {
    return this.state;
  }

  subscribe(listener: (state: PackState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Starts a new request: the previous one is aborted and can no longer change the state. */
  begin(): PackRequest {
    this.current.abort(new DOMException('A newer request replaced this one', 'AbortError'));
    this.current = new AbortController();
    return { signal: this.current.signal };
  }

  /**
   * Recognizes then indexes `source`; the state ends `open`, `unreachable` when the folder itself cannot
   * be read, or `empty` with the reason.
   *
   * Inside the folder an absent entry reads as "missing", and a folder that vanished answers every read
   * as absent. So the root is checked once at each point where absences would otherwise be taken as the
   * answer: before a refusal, before the index is accepted as final, and before a read error is reported.
   * This is a best-effort detection of a folder that vanished, not a guard against concurrent edits: a
   * folder that disappears and comes back between two reads is not noticed.
   *
   * `target` is the write side of that same folder (undefined: read-only). The open state carries a new
   * writer over `source` and `target`; an import always gets a read-only one.
   */
  async open(request: PackRequest, source: PackSource, origin: SourceOrigin, target?: WriteTarget): Promise<OpenOutcome> {
    const { signal } = request;
    // A call, not a property read: TypeScript would keep `signal.aborted` narrowed to false across awaits.
    const superseded = (): boolean => signal.aborted;
    this.write(request, { status: 'indexing', name: source.name, done: 0, total: 0 });
    try {
      const refusal = await recognize(source);
      if (superseded()) return 'superseded';
      if (refusal !== null) {
        await source.checkRoot();
        if (superseded()) return 'superseded';
        this.write(request, { status: 'empty', notice: { kind: 'refused', name: source.name, refusal } });
        return 'refused';
      }
      const index = await indexPack(source, {
        ...this.indexOptions,
        signal,
        onProgress: ({ done, total }) => { this.write(request, { status: 'indexing', name: source.name, done, total }); },
      });
      await source.checkRoot();
      if (superseded()) return 'superseded';
      // An import is never written to, whatever target a caller passes.
      const writer = createPackWriter(source, origin === 'folder' ? target : undefined);
      this.write(request, { status: 'open', source, origin, writer, index, warning: null });
      return 'open';
    } catch (e) {
      if (superseded()) return 'superseded';
      const rootError = isRootUnreadable(e) ? e : await source.checkRoot().then(() => null, (r: unknown) => r ?? new Error('The opened folder cannot be read'));
      if (superseded()) return 'superseded';
      if (rootError !== null) {
        this.unreachable(request, source.name, rootError);
        return 'unreachable';
      }
      this.fail(request, source.name, e);
      return 'refused';
    }
  }

  /** The folder itself cannot be read; it stays on offer for a retry. */
  unreachable(request: PackRequest, name: string, error: unknown): void {
    this.write(request, { status: 'unreachable', name, detail: detailOf(error) });
  }

  /** The open pack stays open, with a warning that its folder will not be remembered. */
  warnNotRemembered(request: PackRequest, error: unknown): void {
    if (this.state.status !== 'open') return;
    this.write(request, { ...this.state, warning: { kind: 'not-remembered', detail: detailOf(error) } });
  }

  /** A remembered folder needs a permission prompt, which only a click can trigger. */
  offerReopen(request: PackRequest, name: string): void {
    this.write(request, { status: 'reopen', name });
  }

  /** No folder open; `notice` says why, when an attempt failed. */
  showEmpty(request: PackRequest, notice: Notice | null = null): void {
    this.write(request, { status: 'empty', notice });
  }

  /** Reports a failure of `request` (unreadable import, refused path) on the open-folder screen. */
  fail(request: PackRequest, name: string, error: unknown): void {
    this.write(request, { status: 'empty', notice: { kind: 'unreadable', name, detail: detailOf(error) } });
  }

  private write(request: PackRequest, next: PackState): void {
    if (request.signal.aborted) return;
    this.state = next;
    for (const listener of this.listeners) listener(next);
  }
}
