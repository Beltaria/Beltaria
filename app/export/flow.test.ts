// The Export screen's write flow over the real PackWriter and an in-memory folder: the plan shows what
// each path holds now, the write writes exactly that plan, and every other writer (another tab, another
// program, a newer preparation) is either refused or wins, never silently overwritten.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createPackWriter, type PackWriter } from '../../src/pack/write';
import { decode, fakeFolder, gate, text, type FakeFolder } from '../../src/pack/write-testing';
import type { ExportFile } from './files';
import { changesOf, ExportFlow, type FlowState } from './flow';
import { planSummary, reportSummary } from './wording';

const file = (path: string, body: string): ExportFile => ({ group: 'ores', path, entry: path, bytes: text(body) });
const writerOf = (f: FakeFolder): PackWriter => createPackWriter(f.source, f.target);

function ready(s: FlowState) {
  if (s.kind !== 'ready') throw new Error('not ready: ' + s.kind);
  return s.plan;
}
function done(s: FlowState) {
  if (s.kind !== 'done') throw new Error('not done: ' + s.kind);
  return s;
}

describe('ExportFlow: the plan', () => {
  it('says for every path whether it is created, replaced or identical; a folder in the way is unreadable', async () => {
    const f = fakeFolder({ 'src/main/resources/ores.yml': 'old', 'pack-src/glyphs/a/texture.png': 'A', 'pack-src/glyphs/b/texture.png/x': 'dir' });
    const flow = new ExportFlow();
    expect(await flow.prepare(writerOf(f), 'BeltariaContent', [
      file('src/main/resources/ores.yml', 'new'),
      file('pack-src/glyphs/a/texture.png', 'A'),
      file('pack-src/glyphs/c/texture.png', 'C'),
      file('pack-src/glyphs/b/texture.png', 'B'),
    ])).toBe('done');
    const plan = ready(flow.getState());
    expect(plan.files.map((p) => [p.path, p.status])).toEqual([
      ['src/main/resources/ores.yml', 'replace'],
      ['pack-src/glyphs/a/texture.png', 'same'],
      ['pack-src/glyphs/c/texture.png', 'create'],
      ['pack-src/glyphs/b/texture.png', 'unreadable'],
    ]);
    expect(changesOf(plan).map((c) => c.path)).toEqual(['src/main/resources/ores.yml', 'pack-src/glyphs/c/texture.png']);
    expect(planSummary(plan)).toBe('Prêt à écrire dans « BeltariaContent » : 1 fichier créé, 1 fichier remplacé, 1 identique, 1 illisible.');
    expect(f.writes).toEqual([]);
  });

  it('a file built on top of the folder\'s text is planned only while the folder still holds that text', async () => {
    const f = fakeFolder({ 'm.json': 'changed', 'n.json': 'base' });
    const flow = new ExportFlow();
    const on = (path: string, body: string, base: string | null): ExportFile => ({ ...file(path, body), base });
    await flow.prepare(writerOf(f), 'F', [
      on('m.json', 'new m', 'base'), // the folder changed since the read: stale
      on('n.json', 'new n', 'base'), // still the read text: replaced
      on('o.json', 'new o', 'gone'), // read as present, now absent: stale
      on('p.json', 'new p', null), // read as absent, still absent: created
    ]);
    const plan = ready(flow.getState());
    expect(plan.files.map((p) => [p.path, p.status])).toEqual([
      ['m.json', 'stale'], ['n.json', 'replace'], ['o.json', 'stale'], ['p.json', 'create'],
    ]);
    const stale = plan.files[0];
    expect(stale?.status === 'stale' ? stale.detail : '').toContain('Relis le dossier dans l’écran Icônes');
    // Read as absent, now present: stale too.
    await flow.prepare(writerOf(f), 'F', [on('n.json', 'x', null)]);
    expect(ready(flow.getState()).files[0]?.status).toBe('stale');
    await flow.prepare(writerOf(f), 'F', [on('m.json', 'new m', 'base'), on('n.json', 'new n', 'base')]);
    expect(await flow.write()).toBe('done');
    expect(f.writes).toEqual(['n.json']);
    expect(decode(f.files.get('m.json') ?? new Uint8Array())).toBe('changed');
  });

  it('the newest preparation wins: an older one that ends last writes nothing', async () => {
    const f = fakeFolder({ 'a.txt': 'x' });
    const g = gate();
    const slowSource = { ...f.source, readFile: async (p: string) => { await g.wait(); return f.source.readFile(p); } };
    const slow = createPackWriter(slowSource, f.target);
    const flow = new ExportFlow();
    const older = flow.prepare(slow, 'old', [file('a.txt', 'y')]);
    const newer = flow.prepare(writerOf(f), 'new', [file('a.txt', 'x')]);
    expect(await newer).toBe('done');
    g.open();
    expect(await older).toBe('superseded');
    expect(ready(flow.getState()).folder).toBe('new');
    expect(ready(flow.getState()).files[0]?.status).toBe('same');
  });

  it('drop forgets a preparation or a ready plan', async () => {
    const f = fakeFolder({});
    const flow = new ExportFlow();
    await flow.prepare(writerOf(f), 'F', [file('a.txt', 'y')]);
    flow.drop();
    expect(flow.getState().kind).toBe('idle');
    expect(await flow.write()).toBe('nothing');
    expect(f.writes).toEqual([]);
  });
});

describe('ExportFlow.keepOnlyFor: a plan is for one folder and one set of bytes', () => {
  it('keeps the plan while the folder and the files are the same (new objects, same bytes)', async () => {
    const f = fakeFolder({});
    const writer = writerOf(f);
    const flow = new ExportFlow();
    await flow.prepare(writer, 'F', [file('a.txt', 'a')]);
    flow.keepOnlyFor(writer, [file('a.txt', 'a')]);
    expect(flow.getState().kind).toBe('ready');
  });

  it('drops it when a byte, a path or the order changes, or when another folder (or none) is open', async () => {
    const f = fakeFolder({});
    const writer = writerOf(f);
    const files = [file('a.txt', 'a'), file('b.txt', 'b')];
    const changes: [PackWriter | null, ExportFile[]][] = [
      [writer, [file('a.txt', 'A'), file('b.txt', 'b')]],
      [writer, [file('a.txt', 'a'), file('c.txt', 'b')]],
      [writer, [file('b.txt', 'b'), file('a.txt', 'a')]],
      [writer, [file('a.txt', 'a')]],
      [writerOf(fakeFolder({})), files],
      [null, files],
    ];
    for (const [w, fs] of changes) {
      const flow = new ExportFlow();
      await flow.prepare(writer, 'F', files);
      flow.keepOnlyFor(w, fs);
      expect(flow.getState().kind).toBe('idle');
      expect(await flow.write()).toBe('nothing');
    }
    expect(f.writes).toEqual([]);
  });

  it('drops a preparation still reading, which then writes nothing more', async () => {
    const f = fakeFolder({ 'a.txt': 'x' });
    const g = gate();
    const slow = createPackWriter({ ...f.source, readFile: async (p: string) => { await g.wait(); return f.source.readFile(p); } }, f.target);
    const flow = new ExportFlow();
    const run = flow.prepare(slow, 'F', [file('a.txt', 'y')]);
    flow.keepOnlyFor(slow, [file('a.txt', 'z')]);
    expect(flow.getState().kind).toBe('idle');
    g.open();
    expect(await run).toBe('superseded');
    expect(flow.getState().kind).toBe('idle');
  });

  it('never touches a write running or its report', async () => {
    const f = fakeFolder({});
    const writer = writerOf(f);
    const flow = new ExportFlow();
    await flow.prepare(writer, 'F', [file('a.txt', 'a')]);
    await flow.write();
    flow.keepOnlyFor(null, []);
    expect(flow.getState().kind).toBe('done');
  });
});

describe('ExportFlow: the write', () => {
  it('writes exactly the planned bytes of the created and replaced files, and reports each', async () => {
    const f = fakeFolder({ 'src/main/resources/ores.yml': 'old', 'pack-src/glyphs/a/texture.png': 'A' });
    const flow = new ExportFlow();
    await flow.prepare(writerOf(f), 'BeltariaContent', [
      file('src/main/resources/ores.yml', 'new'),
      file('pack-src/glyphs/a/texture.png', 'A'),
      file('pack-src/glyphs/c/texture.png', 'C'),
    ]);
    expect(await flow.write()).toBe('done');
    const s = done(flow.getState());
    expect(s.report.results.map((r) => [r.path, r.outcome])).toEqual([
      ['src/main/resources/ores.yml', 'written'],
      ['pack-src/glyphs/c/texture.png', 'written'],
    ]);
    expect(f.writes).toEqual(['src/main/resources/ores.yml', 'pack-src/glyphs/c/texture.png']);
    expect(decode(f.files.get('src/main/resources/ores.yml') ?? new Uint8Array())).toBe('new');
    expect(decode(f.files.get('pack-src/glyphs/c/texture.png') ?? new Uint8Array())).toBe('C');
    expect(reportSummary(s.plan, s.report)).toBe('Écriture dans « BeltariaContent » terminée : 2 écrits, 0 refusé.');
    // A plan is written once: a second click writes nothing until the user prepares again.
    expect(await flow.write()).toBe('nothing');
  });

  it('a file another program changed after the preparation is refused, and keeps that program\'s bytes', async () => {
    const f = fakeFolder({ 'ores.yml': 'old' });
    const flow = new ExportFlow();
    await flow.prepare(writerOf(f), 'F', [file('ores.yml', 'mine'), file('new.txt', 'n')]);
    f.files.set('ores.yml', text('theirs'));
    f.files.set('new.txt', text('theirs too'));
    await flow.write();
    const s = done(flow.getState());
    expect(s.report.results.map((r) => (r.outcome === 'refused' ? r.reason : r.outcome))).toEqual(['changed', 'appeared']);
    expect(decode(f.files.get('ores.yml') ?? new Uint8Array())).toBe('theirs');
    expect(decode(f.files.get('new.txt') ?? new Uint8Array())).toBe('theirs too');
  });

  it('a write that fails midway is reported "unknown", never retried; preparing again loads the file again', async () => {
    const f = fakeFolder({ 'a.txt': 'old' });
    f.hooks.failMidway = (p) => p === 'a.txt';
    const writer = writerOf(f);
    const flow = new ExportFlow();
    await flow.prepare(writer, 'F', [file('a.txt', 'new content')]);
    await flow.write();
    const s = done(flow.getState());
    expect(s.report.results[0]).toMatchObject({ outcome: 'unknown', cause: 'write-failed' });
    expect(reportSummary(s.plan, s.report)).toContain('1 à l’état inconnu, à vérifier');
    expect(f.writes).toEqual(['a.txt']);
    // Preparing again reads what is really there (half the bytes) and plans a replace.
    f.hooks.failMidway = undefined;
    await flow.prepare(writer, 'F', [file('a.txt', 'new content')]);
    expect(ready(flow.getState()).files[0]?.status).toBe('replace');
    await flow.write();
    expect(done(flow.getState()).report.results[0]?.outcome).toBe('written');
    expect(decode(f.files.get('a.txt') ?? new Uint8Array())).toBe('new content');
  });

  it('while a write runs, a preparation and a drop are refused; the report is shown when it ends', async () => {
    const f = fakeFolder({});
    const g = gate();
    f.hooks.beforeWrite = () => g.wait();
    const writer = writerOf(f);
    const flow = new ExportFlow();
    await flow.prepare(writer, 'F', [file('a.txt', 'a')]);
    const writing = flow.write();
    expect(flow.getState().kind).toBe('writing');
    expect(await flow.prepare(writer, 'F', [file('b.txt', 'b')])).toBe('busy');
    flow.drop();
    expect(flow.getState().kind).toBe('writing');
    g.open();
    expect(await writing).toBe('done');
    expect(done(flow.getState()).report.results.map((r) => r.outcome)).toEqual(['written']);
  });

  it('a read-only writer (imported folder) plans, but every write is refused read-only', async () => {
    const f = fakeFolder({});
    const flow = new ExportFlow();
    await flow.prepare(createPackWriter(f.source, undefined), 'import.zip', [file('a.txt', 'a')]);
    await flow.write();
    expect(done(flow.getState()).report.results[0]).toMatchObject({ outcome: 'refused', reason: 'read-only' });
    expect(f.writes).toEqual([]);
    expect(f.permissionRequests).toBe(0);
  });
});

describe('ExportFlow: two tabs and another program', () => {
  it('property: two tabs export the same file at any interleaving: one written, the other refused, the disk holds the winner\'s bytes', async () => {
    await fc.assert(fc.property(fc.nat({ max: 40 }), fc.boolean(), async (delay, bFirst) => {
      const f = fakeFolder({ 'ores.yml': 'base' });
      const a = new ExportFlow();
      const b = new ExportFlow();
      // Two tabs: two writers over the one folder and its one origin-wide lock.
      await a.prepare(writerOf(f), 'F', [file('ores.yml', 'from A')]);
      await b.prepare(writerOf(f), 'F', [file('ores.yml', 'from B')]);
      const tick = async (n: number): Promise<void> => { for (let i = 0; i < n; i++) await Promise.resolve(); };
      const first = bFirst ? b : a;
      const second = bFirst ? a : b;
      const p1 = first.write();
      await tick(delay);
      const p2 = second.write();
      await Promise.all([p1, p2]);
      const outcomes = [done(a.getState()).report.results[0], done(b.getState()).report.results[0]];
      const written = outcomes.filter((r) => r?.outcome === 'written');
      const refused = outcomes.filter((r) => r?.outcome === 'refused' && r.reason === 'changed');
      expect(written).toHaveLength(1);
      expect(refused).toHaveLength(1);
      const winner = done(a.getState()).report.results[0]?.outcome === 'written' ? 'from A' : 'from B';
      expect(decode(f.files.get('ores.yml') ?? new Uint8Array())).toBe(winner);
      expect(f.lock.held).toBe(false);
    }), { numRuns: 60 });
  });

  it('property: whatever another program does to each file between the plan and the write, nothing it wrote is lost', async () => {
    type Other = 'none' | 'edit' | 'delete' | 'create';
    await fc.assert(fc.property(fc.array(fc.constantFrom<Other>('none', 'edit', 'delete', 'create'), { minLength: 1, maxLength: 6 }), async (others) => {
      const initial: Record<string, string> = {};
      others.forEach((o, i) => { if (o !== 'create') initial[`f${String(i)}.txt`] = 'base'; });
      const f = fakeFolder(initial);
      const flow = new ExportFlow();
      await flow.prepare(writerOf(f), 'F', others.map((_, i) => file(`f${String(i)}.txt`, 'studio')));
      others.forEach((o, i) => {
        const p = `f${String(i)}.txt`;
        if (o === 'edit' || o === 'create') f.files.set(p, text('other'));
        else if (o === 'delete') f.files.delete(p);
      });
      await flow.write();
      const results = done(flow.getState()).report.results;
      others.forEach((o, i) => {
        const p = `f${String(i)}.txt`;
        const r = results.find((x) => x.path === p);
        if (o === 'none') {
          expect(r?.outcome).toBe('written');
          expect(decode(f.files.get(p) ?? new Uint8Array())).toBe('studio');
        } else {
          expect(r).toMatchObject({ outcome: 'refused', reason: o === 'edit' ? 'changed' : o === 'delete' ? 'vanished' : 'appeared' });
          if (o === 'delete') expect(f.files.has(p)).toBe(false);
          else expect(decode(f.files.get(p) ?? new Uint8Array())).toBe('other');
        }
      });
    }), { numRuns: 100 });
  });
});
