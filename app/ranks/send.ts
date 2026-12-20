// The Grades tab's send status ("Envoyer dans l'onglet Icônes"), kept out of the component so node tests
// reach it.
//
// Synchronization story. One UI thread; the writers of the status line are the sends (each settles once,
// after its await on the glyph store) and the form edits. A send can settle after a newer send or after
// an edit (the store holds it while a pack read runs, a decode can take long). So every send and every
// edit bumps a counter (a generation token, like the store's newest-load-wins): a send settles only if
// its token is still the newest, and an edit clears the line and makes every running send stale. A stale
// result is dropped, never shown over a newer one. The store itself decides what lands (sendFiles); this
// only decides which sentence the tab shows.
import type { LoadOutcome, StatusLine } from '../glyphs/store';
import type { OfferedFile } from '../glyphs/loader';

export class SendStatus {
  private seq = 0;
  private line: StatusLine | null = null;

  constructor(private readonly onChange: (line: StatusLine | null) => void) {}

  get current(): StatusLine | null {
    return this.line;
  }

  /** A send starts: its token; every older send is now stale. */
  begin(): number {
    return ++this.seq;
  }

  /** Shows `line` only if `token` is still the newest send; returns whether it did. */
  settle(token: number, line: StatusLine): boolean {
    if (token !== this.seq) return false;
    this.line = line;
    this.onChange(line);
    return true;
  }

  /** A form edit: the line goes (it described another badge) and every running send is stale. */
  edit(): void {
    this.seq++;
    if (this.line === null) return;
    this.line = null;
    this.onChange(null);
  }
}

/** What a send needs from the glyph store. */
export interface SendTarget {
  sendFiles(files: readonly OfferedFile[], label: string): Promise<LoadOutcome>;
  getState(): { readonly status: StatusLine | null };
}

export const SUPERSEDED_TEXT = 'Envoi remplacé par un chargement plus récent : ces pièces ne sont pas dans l’onglet Icônes.';

/** One click on "Envoyer dans l'onglet Icônes", from its plan to the line it may show. */
export async function sendBadge(
  plan: { readonly files: readonly OfferedFile[] } | { readonly problem: string },
  target: SendTarget,
  status: SendStatus,
): Promise<void> {
  const token = status.begin();
  if ('problem' in plan) {
    status.settle(token, { text: plan.problem, tone: 'error' });
    return;
  }
  const outcome = await target.sendFiles(plan.files, 'Grades');
  if (outcome === 'superseded') {
    status.settle(token, { text: SUPERSEDED_TEXT, tone: 'warn' });
    return;
  }
  status.settle(token, target.getState().status ?? { text: 'Grades : envoi terminé.', tone: 'ok' });
}
