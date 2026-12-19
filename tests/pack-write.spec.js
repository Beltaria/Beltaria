// The write side of pack access (src/pack/write.ts over app/pack/fs-access.ts) running in Chromium against
// real FileSystemDirectoryHandle objects of the origin private file system. No screen uses it yet: the two
// modules are bundled by Vite for this test and injected into a page of the site.
const { test, expect } = require('@playwright/test');
const path = require('path');

const ROOT = path.dirname(__dirname);
const ENTRY = 'pack-write-test-entry';
const ORES = 'src/main/resources/ores.yml';

let bundle = '';

/** Builds the real modules into one IIFE exposing `window.PackWrite` (one bundle: one PackError class). */
async function buildBundle() {
  const { build } = await import('vite');
  const posix = (p) => JSON.stringify(path.join(ROOT, p).replace(/\\/g, '/'));
  const source = [
    `export { directorySource, directoryTarget, webLocks } from ${posix('app/pack/fs-access.ts')};`,
    `export { createPackWriter } from ${posix('src/pack/write.ts')};`,
  ].join('\n');
  const out = await build({
    configFile: false,
    logLevel: 'warn',
    root: ROOT,
    plugins: [{
      name: ENTRY,
      enforce: 'pre',
      resolveId: (id) => (id.endsWith(ENTRY) ? `\0${ENTRY}` : null),
      load: (id) => (id === `\0${ENTRY}` ? source : null),
    }],
    build: { write: false, minify: false, lib: { entry: ENTRY, formats: ['iife'], name: 'PackWrite' } },
  });
  return (Array.isArray(out) ? out[0] : out).output[0].code;
}

/** Records page errors and any request leaving the site origin. */
function watch(page, baseURL) {
  const problems = [];
  const origin = new URL(baseURL).origin;
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.origin !== origin && url.protocol !== 'data:' && url.protocol !== 'blob:') problems.push(`external request: ${req.url()}`);
  });
  return problems;
}

/** A page of the site with the bundle loaded. */
async function openPage(page) {
  // The new application's page: it ships its own fonts, so any request leaving the origin is ours.
  await page.goto('/next/', { waitUntil: 'load' });
  await page.addScriptTag({ content: bundle });
}

/** A page of the site with the bundle loaded and a fresh folder `root` holding `files` (path to text). */
async function setup(page, root, files) {
  await openPage(page);
  await page.evaluate(async ({ root, files }) => {
    const opfs = await navigator.storage.getDirectory();
    await opfs.removeEntry(root, { recursive: true }).catch(() => undefined);
    const base = await opfs.getDirectoryHandle(root, { create: true });
    for (const [p, s] of Object.entries(files)) {
      const parts = p.split('/');
      let dir = base;
      for (const name of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(name, { create: true });
      const w = await (await dir.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
      await w.write(s);
      await w.close();
    }
  }, { root, files });
}

/** Reads `p` under `root` straight from the private file system (not through the module), or null. */
const readRaw = (page, root, p) =>
  page.evaluate(async ({ root, p }) => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(root);
    const parts = p.split('/');
    try {
      for (const name of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(name);
      return await (await (await dir.getFileHandle(parts[parts.length - 1])).getFile()).text();
    } catch {
      return null;
    }
  }, { root, p });

test.describe('pack write (File System Access adapter, private file system)', () => {
  test.beforeAll(async () => { bundle = await buildBundle(); });

  test('writes a loaded file and creates a new one in new folders; read back identical; no request', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await setup(page, 'W1', { [ORES]: 'ores: v1' });
    const results = await page.evaluate(async ({ ores }) => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('W1');
      const { createPackWriter, directorySource, directoryTarget, webLocks } = window.PackWrite;
      const writer = createPackWriter(directorySource(root), directoryTarget(root, webLocks()));
      const enc = (s) => new TextEncoder().encode(s);
      const loaded = await writer.load(ores);
      const absent = await writer.load('pack-src/glyphs/star/texture.png');
      const report = await writer.write([
        { path: ores, bytes: enc('ores: v2') },
        { path: 'pack-src/glyphs/star/texture.png', bytes: enc('png') },
      ]);
      const second = await writer.write([{ path: ores, bytes: enc('ores: v3') }]);
      return { loaded: new TextDecoder().decode(loaded.bytes), absent: absent.kind, report: report.results, second: second.results };
    }, { ores: ORES });
    expect(results.loaded).toBe('ores: v1');
    expect(results.absent).toBe('absent');
    expect(results.report).toEqual([
      { path: ORES, outcome: 'written' },
      { path: 'pack-src/glyphs/star/texture.png', outcome: 'written' },
    ]);
    expect(results.second).toEqual([{ path: ORES, outcome: 'written' }]);
    expect(await readRaw(page, 'W1', ORES)).toBe('ores: v3');
    expect(await readRaw(page, 'W1', 'pack-src/glyphs/star/texture.png')).toBe('png');
    expect(problems).toEqual([]);
  });

  test('a file changed by another writer since load is refused and keeps its content', async ({ page }) => {
    await setup(page, 'W2', { [ORES]: 'ores: v1' });
    const result = await page.evaluate(async ({ ores }) => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('W2');
      const { createPackWriter, directorySource, directoryTarget, webLocks } = window.PackWrite;
      const writer = createPackWriter(directorySource(root), directoryTarget(root, webLocks()));
      await writer.load(ores);
      // Another writer (an editor, git, a second tab) replaces the file.
      let dir = root;
      for (const name of ores.split('/').slice(0, -1)) dir = await dir.getDirectoryHandle(name);
      const w = await (await dir.getFileHandle('ores.yml')).createWritable();
      await w.write('ores: edited elsewhere');
      await w.close();
      return (await writer.write([{ path: ores, bytes: new TextEncoder().encode('ores: v2') }])).results;
    }, { ores: ORES });
    expect(result).toMatchObject([{ path: ORES, outcome: 'refused', reason: 'changed' }]);
    expect(await readRaw(page, 'W2', ORES)).toBe('ores: edited elsewhere');
  });

  test('readwrite permission is asked at the write only; a refusal writes nothing', async ({ page }) => {
    await setup(page, 'W3', { [ORES]: 'ores: v1' });
    const result = await page.evaluate(async ({ ores }) => {
      const asked = [];
      // The private file system grants everything: the prompt answer of a picked folder is stubbed.
      FileSystemHandle.prototype.requestPermission = function ({ mode }) { asked.push(mode); return Promise.resolve('denied'); };
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('W3');
      const { createPackWriter, directorySource, directoryTarget, webLocks } = window.PackWrite;
      const writer = createPackWriter(directorySource(root), directoryTarget(root, webLocks()));
      await writer.load(ores);
      await writer.load('new.yml');
      const askedBeforeWrite = asked.length;
      const report = await writer.write([
        { path: ores, bytes: new TextEncoder().encode('ores: v2') },
        { path: 'new.yml', bytes: new TextEncoder().encode('x') },
      ]);
      return { askedBeforeWrite, asked, results: report.results };
    }, { ores: ORES });
    expect(result.askedBeforeWrite).toBe(0);
    expect(result.asked).toEqual(['readwrite']);
    expect(result.results).toMatchObject([
      { outcome: 'refused', reason: 'permission-denied' },
      { outcome: 'refused', reason: 'permission-denied' },
    ]);
    expect(await readRaw(page, 'W3', ORES)).toBe('ores: v1');
    expect(await readRaw(page, 'W3', 'new.yml')).toBeNull();
  });

  test('hostile paths are refused and nothing lands outside the opened folder', async ({ page }) => {
    await setup(page, 'W4', { 'a.yml': 'a' });
    const result = await page.evaluate(async () => {
      const opfs = await navigator.storage.getDirectory();
      const root = await opfs.getDirectoryHandle('W4');
      const { createPackWriter, directorySource, directoryTarget, webLocks } = window.PackWrite;
      const writer = createPackWriter(directorySource(root), directoryTarget(root, webLocks()));
      const paths = ['../escape.yml', '/escape.yml', 'a\\escape.yml', 'C:/escape.yml', 'x//escape.yml', 'x/\u0000.yml'];
      const loads = [];
      for (const p of paths) loads.push(await writer.load(p).then(() => 'loaded', (e) => `${e.name}:${e.code}`));
      const report = await writer.write(paths.map((p) => ({ path: p, bytes: new TextEncoder().encode('x') })));
      const top = [];
      for await (const name of opfs.keys()) top.push(name);
      const inside = [];
      for await (const name of root.keys()) inside.push(name);
      return { loads, results: report.results.map((r) => r.reason), top, inside };
    });
    expect(result.loads.every((l) => l === 'PackError:bad-path')).toBe(true);
    expect(result.results.every((r) => r === 'bad-path')).toBe(true);
    expect(result.top).not.toContain('escape.yml');
    expect(result.inside).toEqual(['a.yml']);
  });

  test('two pages (two tabs) write the same file at once: the real Web Lock lets one write, the other is refused', async ({ page, context }) => {
    const pageA = page;
    const pageB = await context.newPage();
    await setup(pageA, 'W5', { [ORES]: 'ores: v1' });
    await openPage(pageB);
    // B loads first: both tabs hold the same base.
    await pageB.evaluate(async ({ ores }) => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('W5');
      const { createPackWriter, directorySource, directoryTarget, webLocks } = window.PackWrite;
      window.writerB = createPackWriter(directorySource(root), directoryTarget(root, webLocks()));
      await window.writerB.load(ores);
    }, { ores: ORES });
    // A loads, then writes; its target stops inside the window (re-read done, bytes not landed) until opened.
    await pageA.evaluate(async ({ ores }) => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('W5');
      const { createPackWriter, directorySource, directoryTarget, webLocks } = window.PackWrite;
      const target = directoryTarget(root, webLocks());
      let open;
      const gate = new Promise((r) => { open = r; });
      window.openA = open;
      window.aInWindow = false;
      const held = { ...target, writeFile: async (p, b) => { window.aInWindow = true; await gate; return target.writeFile(p, b); } };
      const writer = createPackWriter(directorySource(root), held);
      await writer.load(ores);
      window.resultA = writer.write([{ path: ores, bytes: new TextEncoder().encode('from A') }]).then((r) => r.results);
    }, { ores: ORES });
    await pageA.waitForFunction(() => window.aInWindow === true);
    // B writes now, while A is inside its window: B must wait for the lock A holds.
    const lockState = await pageB.evaluate(async ({ ores }) => {
      window.bSettled = false;
      window.resultB = window.writerB.write([{ path: ores, bytes: new TextEncoder().encode('from B') }]).then((r) => { window.bSettled = true; return r.results; });
      for (let i = 0; i < 100; i++) {
        const q = await navigator.locks.query();
        if (q.pending.some((l) => l.name === 'beltaria-pack-write')) return { held: q.held.map((l) => l.name), pending: q.pending.map((l) => l.name), bSettled: window.bSettled };
        await new Promise((r) => setTimeout(r, 20));
      }
      return { held: [], pending: [], bSettled: window.bSettled };
    }, { ores: ORES });
    expect(lockState).toEqual({ held: ['beltaria-pack-write'], pending: ['beltaria-pack-write'], bSettled: false });
    expect(await readRaw(pageA, 'W5', ORES)).toBe('ores: v1');
    await pageA.evaluate(() => window.openA());
    const resultA = await pageA.evaluate(() => window.resultA);
    const resultB = await pageB.evaluate(() => window.resultB);
    expect(resultA).toEqual([{ path: ORES, outcome: 'written' }]);
    expect(resultB).toMatchObject([{ path: ORES, outcome: 'refused', reason: 'changed' }]);
    expect(await readRaw(pageA, 'W5', ORES)).toBe('from A');
    expect(await pageB.evaluate(async () => (await navigator.locks.query()).held.length)).toBe(0);
  });

  test('the opened folder is deleted: load rejects root-unreadable, writes are refused folder-unreadable', async ({ page }) => {
    await setup(page, 'W6', { [ORES]: 'ores: v1' });
    const result = await page.evaluate(async ({ ores }) => {
      const opfs = await navigator.storage.getDirectory();
      const root = await opfs.getDirectoryHandle('W6');
      const { createPackWriter, directorySource, directoryTarget, webLocks } = window.PackWrite;
      const writer = createPackWriter(directorySource(root), directoryTarget(root, webLocks()));
      await writer.load(ores);
      await writer.load('new.yml');
      await opfs.removeEntry('W6', { recursive: true });
      const load = await writer.load('other.yml').then((r) => `loaded:${r.kind}`, (e) => `${e.name}:${e.code}`);
      const report = await writer.write([
        { path: ores, bytes: new TextEncoder().encode('v2') },
        { path: 'new.yml', bytes: new TextEncoder().encode('n') },
      ]);
      const top = [];
      for await (const name of opfs.keys()) top.push(name);
      return { load, results: report.results.map((r) => `${r.outcome}:${r.reason}`), top };
    }, { ores: ORES });
    expect(result.load).toBe('PackError:root-unreadable');
    expect(result.results).toEqual(['refused:folder-unreadable', 'refused:folder-unreadable']);
    expect(result.top).not.toContain('W6');
  });
});
