// The Grades tab's send status: a stale send never overwrites a newer one, and a form edit clears it.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LoadOutcome, StatusLine } from '../glyphs/store';
import { sendBadge, SendStatus, SUPERSEDED_TEXT, type SendTarget } from './send';

/** A store whose sends each wait until the test settles them, in any order. */
function heldTarget() {
  const pending: { label: string; resolve: (o: LoadOutcome) => void }[] = [];
  let status: StatusLine | null = null;
  const target: SendTarget = {
    sendFiles: (files) => new Promise<LoadOutcome>((resolve) => {
      pending.push({ label: files[0]?.path ?? '', resolve });
    }),
    getState: () => ({ status }),
  };
  /** Lets send `i` (in start order) finish; the store's status then names it. */
  const finish = (i: number, outcome: LoadOutcome = 'done'): void => {
    const p = pending[i];
    if (!p) throw new Error('no send ' + String(i));
    status = { text: 'Grades : ' + p.label, tone: 'ok' };
    p.resolve(outcome);
  };
  return { target, finish };
}

const plan = (name: string) => ({ files: [{ name: 'texture.png', path: name, read: () => Promise.resolve(new Uint8Array()) }] });
const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

describe('SendStatus', () => {
  it('a send that ends after a newer one is dropped: the newer result stays', async () => {
    const { target, finish } = heldTarget();
    const seen: (StatusLine | null)[] = [];
    const status = new SendStatus((l) => { seen.push(l); });
    const first = sendBadge(plan('a'), target, status);
    const second = sendBadge(plan('b'), target, status);
    finish(1);
    await second;
    expect(status.current?.text).toBe('Grades : b');
    finish(0);
    await first;
    expect(status.current?.text).toBe('Grades : b');
    expect(seen.map((l) => l?.text)).toEqual(['Grades : b']);
  });

  it('a form edit clears the line, and a send running at that moment shows nothing when it ends', async () => {
    const { target, finish } = heldTarget();
    const status = new SendStatus(() => undefined);
    await sendBadge({ problem: 'Envoi impossible' }, target, status);
    expect(status.current).toEqual({ text: 'Envoi impossible', tone: 'error' });
    status.edit();
    expect(status.current).toBeNull();
    const running = sendBadge(plan('a'), target, status);
    status.edit();
    finish(0);
    await running;
    expect(status.current).toBeNull();
  });

  it('a superseded send says so; a send with no store status says it is done', async () => {
    const { target, finish } = heldTarget();
    const status = new SendStatus(() => undefined);
    const s = sendBadge(plan('a'), target, status);
    finish(0, 'superseded');
    await s;
    expect(status.current).toEqual({ text: SUPERSEDED_TEXT, tone: 'warn' });
    const quiet: SendTarget = { sendFiles: () => Promise.resolve('done'), getState: () => ({ status: null }) };
    await sendBadge(plan('b'), quiet, status);
    expect(status.current).toEqual({ text: 'Grades : envoi terminé.', tone: 'ok' });
  });

  it('property: over any order of sends, edits and send endings, the line is the result of the newest send begun after the last edit, or nothing', async () => {
    type Op = { readonly kind: 'send' } | { readonly kind: 'edit' } | { readonly kind: 'finish'; readonly at: number };
    const op: fc.Arbitrary<Op> = fc.oneof(
      fc.constant({ kind: 'send' as const }),
      fc.constant({ kind: 'edit' as const }),
      fc.record({ kind: fc.constant('finish' as const), at: fc.nat() }),
    );
    await fc.assert(fc.property(fc.array(op, { maxLength: 20 }), async (ops) => {
      const { target, finish } = heldTarget();
      const status = new SendStatus(() => undefined);
      const open: number[] = []; // sends started and not yet finished, by start index
      const runs: Promise<void>[] = [];
      let started = 0;
      // The model: the newest send since the last edit, and whether it has ended.
      let newest: number | null = null;
      let expected: string | null = null;
      for (const o of ops) {
        if (o.kind === 'send') {
          runs.push(sendBadge(plan(String(started)), target, status));
          open.push(started);
          newest = started++;
        } else if (o.kind === 'edit') {
          status.edit();
          newest = null;
          expected = null;
        } else if (open.length) {
          const i = open.splice(o.at % open.length, 1)[0] ?? 0;
          finish(i);
          await settle();
          if (i === newest) expected = 'Grades : ' + String(i);
        }
        expect(status.current?.text ?? null).toBe(expected);
      }
      for (const i of open) finish(i);
      await Promise.all(runs);
      if (newest !== null && open.includes(newest)) expected = 'Grades : ' + String(newest);
      expect(status.current?.text ?? null).toBe(expected);
    }), { numRuns: 200 });
  });
});
