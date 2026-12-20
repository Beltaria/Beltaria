// The Grades tab's form, held at app level (Observer pattern) so the badge being made survives a trip to
// another screen and the Export screen can offer its files. The form itself is immutable (form.ts).
//
// Synchronization story. One UI thread; the only writer is `set`, called by the Grades tab's edits. Each
// call replaces the whole form (no read-modify-write across an await), and listeners run synchronously.
import { INITIAL_FORM, type RankForm } from './form';

export class RankFormStore {
  private form: RankForm = INITIAL_FORM;
  private readonly listeners = new Set<(form: RankForm) => void>();

  getForm(): RankForm {
    return this.form;
  }

  set(form: RankForm): void {
    if (form === this.form) return;
    this.form = form;
    for (const l of this.listeners) l(form);
  }

  subscribe(listener: (form: RankForm) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
}
