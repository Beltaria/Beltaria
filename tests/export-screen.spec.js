// The "Exporter" screen: it gathers what the built screens produce, compares it with the opened folder,
// writes exactly what it showed, says what happened to each file, and offers every output as a download.
// No request ever leaves the site's origin, and nothing scrolls sideways at 375 px.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const zlib = require('zlib');

const APP = '/next/';
const SCREEN = '/next/#/export';

/* ---------- node-side PNG builder and ZIP parser (independent of the page) ---------- */
function png(w, h, pixel) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (w * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const solid = (w, h, rgba = [220, 30, 30, 255]) => png(w, h, () => rgba);

function parseZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocd).toBeGreaterThan(-1);
  const count = buf.readUInt16LE(eocd + 10), cdOff = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  let p = cdOff;
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(start, start + csize);
    const data = method === 0 ? raw : zlib.inflateRawSync(raw);
    expect(data.length).toBe(size);
    expect(zlib.crc32(data) >>> 0, `CRC of ${name}`).toBe(crc);
    files.set(name, Buffer.from(data));
    p += 46 + nlen + elen + clen;
  }
  return files;
}

const pngFile = (name, buffer) => ({ name, mimeType: 'image/png', buffer });

/* ---------- page helpers ---------- */

function watch(page, baseURL) {
  const problems = [];
  const origin = new URL(baseURL).origin;
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console: ${msg.text()}`); });
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.origin !== origin && url.protocol !== 'data:' && url.protocol !== 'blob:') problems.push(`external request: ${req.url()}`);
  });
  return problems;
}

async function expectClean(page, problems) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 800 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.setViewportSize(size);
  expect(problems).toEqual([]);
}

/** In-app navigation (the stores live as long as the page). */
async function go(page, hash, title) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await expect(page.locator('main h1')).toHaveText(title);
}

/* ---------- synthetic pack in the origin private file system ---------- */

const STUB_PICKER = () => {
  window.showDirectoryPicker = async () => {
    let dir = await navigator.storage.getDirectory();
    for (const name of (localStorage.getItem('pick') ?? '').split('/')) dir = await dir.getDirectoryHandle(name);
    return dir;
  };
};

const YML = ['config.yml', 'items.yml', 'lang.yml', 'ores.yml'].map((f) => `src/main/resources/${f}`);
const ORES = 'src/main/resources/ores.yml';

async function writeFiles(page, root, files) {
  await page.evaluate(async ({ root, files }) => {
    let base = await navigator.storage.getDirectory();
    for (const name of root.split('/')) base = await base.getDirectoryHandle(name, { create: true });
    for (const { path, b64 } of files) {
      const parts = path.split('/');
      let dir = base;
      for (const name of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(name, { create: true });
      const file = await dir.getFileHandle(parts[parts.length - 1], { create: true });
      const w = await file.createWritable();
      await w.write(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
      await w.close();
    }
  }, { root, files: files.map(({ path, data }) => ({ path, b64: Buffer.from(data).toString('base64') })) });
}

/** The bytes of `path` in the private file system's `root`, or null when absent. */
async function readFile(page, root, path) {
  const b64 = await page.evaluate(async ({ root, path }) => {
    try {
      let dir = await navigator.storage.getDirectory();
      for (const name of root.split('/')) dir = await dir.getDirectoryHandle(name);
      const parts = path.split('/');
      for (const name of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(name);
      const file = await (await dir.getFileHandle(parts[parts.length - 1])).getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      let s = '';
      for (const b of bytes) s += String.fromCharCode(b);
      return btoa(s);
    } catch {
      return null;
    }
  }, { root, path });
  return b64 === null ? null : Buffer.from(b64, 'base64');
}

async function openPack(page, root, files) {
  await page.goto(APP, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText('Atelier');
  await writeFiles(page, root, [...YML.map((p) => ({ path: p, data: Buffer.from('a: 1\n') })), ...files]);
  await page.evaluate((r) => { localStorage.setItem('pick', r); }, root);
  const panel = page.getByRole('region', { name: 'Dossier du pack' });
  await panel.getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' }).click();
  // Scanning a 600-folder pack outlasts the default 5 s under the full suite's load (glyphs-screen.spec.js).
  await expect(panel).toContainText('Dossier ouvert : ' + root, { timeout: 30_000 });
}

const VIP = solid(16, 16, [40, 200, 80, 255]);
const ELITE = solid(16, 16, [200, 40, 80, 255]);
const GOOD_ORES = 'gem_ore:\n  host: oak_wood\n';
const EDITED_ORES = 'gem_ore:\n  host: oak_wood\n  vein-size: 6\n';

/** A pack with one icon and an ores.yml BeltariaContent accepts; then icons and ores are read and changed. */
async function preparePack(page, root) {
  await openPack(page, root, [
    { path: 'pack-src/pack.json', data: Buffer.from('{ "description": "d" }') },
    { path: 'pack-src/glyphs/vip/texture.png', data: VIP },
    { path: ORES, data: Buffer.from(GOOD_ORES) },
  ]);
  await go(page, '#/glyphs', 'Icônes et grades');
  await expect(page.locator('[data-testid="icon"][data-id="vip"]')).toHaveCount(1);
  await page.setInputFiles('#glyphs-pick-png', pngFile('elite.png', ELITE));
  await expect(page.locator('[data-testid="icon"][data-id="elite"]')).toHaveCount(1);
  await go(page, '#/ores', 'Minerais');
  await expect(page.locator('#ores-out')).toHaveValue(GOOD_ORES);
  await typeOres(page, EDITED_ORES, '−0 / +1 ligne(s)');
  await go(page, '#/export', 'Exporter');
}

/** Types into the Minerais text and waits for the screen to take it (it reads the text 250 ms after typing). */
async function typeOres(page, text, diff) {
  await page.fill('#ores-out', text);
  await expect(page.locator('#ores-diff')).toHaveText(diff);
}

const row = (page, path) => page.locator(`#export-table tr[data-path="${path}"]`);
const cell = (page, path, col) => row(page, path).locator(`td[data-col="${col}"]`);

test.describe('export screen', () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript(STUB_PICKER); });

  test('with nothing made and no folder: the lead says nothing is sent, nothing can be written', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await page.goto(SCREEN, { waitUntil: 'load' });
    await expect(page.locator('main h1')).toHaveText('Exporter');
    await expect(page.locator('#export-lead')).toHaveText('Aucun fichier à sortir pour l’instant. Le Studio sort des fichiers et rien d’autre : aucun envoi, aucune connexion à un serveur.');
    await expect(page.locator('#export-pack')).toHaveText('Aucun dossier ouvert');
    await expect(page.locator('#export-folder-note')).toContainText('Aucun dossier ouvert');
    await expect(page.locator('#export-groups li[data-group]')).toHaveCount(4);
    await expect(page.locator('#export-groups li[data-group="ranks"]')).toContainText('Aucun grade en cours');
    await expect(page.locator('#export-prepare')).toBeDisabled();
    await expect(page.locator('#export-zip')).toBeDisabled();
    await expect(page.locator('#export-no-rows')).toBeVisible();
    await expect(page.locator('#export-downloads button')).toHaveCount(0);
    await expectClean(page, problems);
  });

  test('compare shows exactly which paths are created, replaced or identical; write writes them and says what happened', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await preparePack(page, 'ExportPack');
    await expect(page.locator('#export-lead')).toContainText('4 fichiers prêts à sortir.');
    await expect(page.locator('#export-lead')).toContainText('aucune connexion à un serveur');
    await expect(page.locator('#export-check')).toHaveText('4 fichiers conformes, 0 refus.');

    await page.click('#export-prepare');
    await expect(page.locator('#export-flow')).toHaveText('Prêt à écrire dans « ExportPack » : 2 fichiers créés, 1 fichier remplacé, 1 identique.');
    await expect(page.locator('#export-table tbody tr')).toHaveCount(4);
    await expect(cell(page, 'pack-src/glyphs/vip/texture.png', 'change')).toHaveText('Identique : rien à écrire');
    await expect(cell(page, 'pack-src/glyphs/elite/texture.png', 'change')).toHaveText('Nouveau : le fichier sera créé');
    await expect(cell(page, 'pack-src/glyphs/chars.json', 'change')).toHaveText('Nouveau : le fichier sera créé');
    await expect(cell(page, ORES, 'change')).toHaveText('Remplacé : le fichier existe et sera écrasé');
    // Nothing is written by a comparison.
    expect(await readFile(page, 'ExportPack', 'pack-src/glyphs/elite/texture.png')).toBeNull();
    expect((await readFile(page, 'ExportPack', ORES)).toString()).toBe(GOOD_ORES);
    await expectClean(page, problems);

    await expect(page.locator('#export-write')).toHaveText('Écrire ces 3 fichiers dans « ExportPack »');
    await page.click('#export-write');
    await expect(page.locator('#export-flow')).toHaveText('Écriture dans « ExportPack » terminée : 3 écrits, 0 refusé.');
    for (const p of ['pack-src/glyphs/elite/texture.png', 'pack-src/glyphs/chars.json', ORES]) {
      await expect(cell(page, p, 'verdict')).toContainText('Écrit');
      await expect(cell(page, p, 'verdict')).toContainText('relu à l’identique');
    }
    await expect(cell(page, 'pack-src/glyphs/vip/texture.png', 'verdict')).toHaveText('Déjà à jour');
    expect((await readFile(page, 'ExportPack', 'pack-src/glyphs/elite/texture.png')).equals(ELITE)).toBe(true);
    expect((await readFile(page, 'ExportPack', 'pack-src/glyphs/vip/texture.png')).equals(VIP)).toBe(true);
    expect((await readFile(page, 'ExportPack', ORES)).toString()).toBe(EDITED_ORES);
    const chars = JSON.parse((await readFile(page, 'ExportPack', 'pack-src/glyphs/chars.json')).toString());
    expect(Object.keys(chars).sort()).toEqual(['elite', 'vip']);

    // The report stays after a trip to another screen; comparing again finds everything up to date.
    await go(page, '#/glyphs', 'Icônes et grades');
    await go(page, '#/export', 'Exporter');
    await expect(page.locator('#export-flow')).toHaveText('Écriture dans « ExportPack » terminée : 3 écrits, 0 refusé.');
    await page.click('#export-prepare');
    await expect(page.locator('#export-flow')).toHaveText('Rien à écrire dans « ExportPack » : 0 fichier créé, 0 fichier remplacé, 4 identiques.');
    await expect(page.locator('#export-write')).toBeDisabled();
    await expectClean(page, problems);
  });

  test('a file another program changes after the comparison is refused and keeps that program\'s bytes', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await preparePack(page, 'RacePack');
    await page.click('#export-prepare');
    await expect(cell(page, ORES, 'change')).toHaveText('Remplacé : le fichier existe et sera écrasé');
    await writeFiles(page, 'RacePack', [
      { path: ORES, data: Buffer.from('other: 1\n') },
      { path: 'pack-src/glyphs/elite/texture.png', data: Buffer.from('not mine') },
    ]);
    await page.click('#export-write');
    await expect(page.locator('#export-flow')).toHaveText('Écriture dans « RacePack » terminée : 1 écrit, 2 refusés.');
    await expect(cell(page, ORES, 'verdict')).toContainText('Refusé');
    await expect(cell(page, 'pack-src/glyphs/elite/texture.png', 'verdict')).toContainText('Refusé');
    await expect(cell(page, 'pack-src/glyphs/chars.json', 'verdict')).toContainText('Écrit');
    expect((await readFile(page, 'RacePack', ORES)).toString()).toBe('other: 1\n');
    expect((await readFile(page, 'RacePack', 'pack-src/glyphs/elite/texture.png')).toString()).toBe('not mine');
    await expectClean(page, problems);
  });

  test('a comparison is dropped once the files change: the write never puts bytes other than shown', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await preparePack(page, 'StalePack');
    await page.click('#export-prepare');
    await expect(page.locator('#export-write')).toBeVisible();
    await go(page, '#/ores', 'Minerais');
    // Back on the folder's own text: the ores.yml to write changes, so the comparison no longer holds.
    await typeOres(page, GOOD_ORES, 'inchangé');
    await go(page, '#/export', 'Exporter');
    await expect(page.locator('#export-write')).toHaveCount(0);
    await expect(page.locator('#export-prepare')).toBeEnabled();
    await expect(cell(page, ORES, 'change')).toHaveText('À comparer avec le dossier');
    expect((await readFile(page, 'StalePack', ORES)).toString()).toBe(GOOD_ORES);
    await expectClean(page, problems);
  });

  test('the zip lays every file out as the folder; each screen\'s download is its own; a badge from the Grades tab is offered', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await preparePack(page, 'ZipPack');
    await go(page, '#/glyphs', 'Icônes et grades');
    await page.getByRole('tab', { name: 'Grades' }).click();
    await page.fill('#rank-id', 'mvp');
    await go(page, '#/export', 'Exporter');
    await expect(page.locator('#export-lead')).toContainText('5 fichiers prêts à sortir.');
    await expect(page.locator('#export-groups li[data-group="ranks"]')).toContainText('1 fichier conforme.');

    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export-zip')]);
    expect(dl.suggestedFilename()).toBe('BeltariaContent-export.zip');
    const files = parseZip(fs.readFileSync(await dl.path()));
    expect([...files.keys()].sort()).toEqual([
      'pack-src/glyphs/chars.json',
      'pack-src/glyphs/elite/texture.png',
      'pack-src/glyphs/mvp/texture.png',
      'pack-src/glyphs/vip/texture.png',
      ORES,
    ]);
    expect(files.get('pack-src/glyphs/elite/texture.png').equals(ELITE)).toBe(true);
    expect(files.get(ORES).toString()).toBe(EDITED_ORES);

    const [g] = await Promise.all([page.waitForEvent('download'), page.click('#export-dl-glyphs')]);
    expect(g.suggestedFilename()).toBe('glyphs.zip');
    expect([...parseZip(fs.readFileSync(await g.path())).keys()].sort()).toEqual(['glyphs/chars.json', 'glyphs/elite/texture.png', 'glyphs/vip/texture.png']);
    const [r] = await Promise.all([page.waitForEvent('download'), page.click('#export-dl-ranks')]);
    expect(r.suggestedFilename()).toBe('texture.png');
    expect(fs.readFileSync(await r.path()).equals(files.get('pack-src/glyphs/mvp/texture.png'))).toBe(true);
    const [o] = await Promise.all([page.waitForEvent('download'), page.click('#export-dl-ores')]);
    expect(o.suggestedFilename()).toBe('ores.yml');
    expect(fs.readFileSync(await o.path()).toString()).toBe(EDITED_ORES);
    await expectClean(page, problems);
  });

  // The folder's chars.json keeps every icon's character: it is written only on top of itself.
  test('a drop that cancelled the folder read: chars.json is neither planned nor written, the dropped icon is', async ({ page, baseURL }) => {
    test.setTimeout(90_000); // 600 folders: writing and scanning them alone took ~18 s under the full suite.
    const problems = watch(page, baseURL);
    const many = [{ path: 'pack-src/pack.json', data: Buffer.from('{ "description": "d" }') }, { path: CHARS, data: Buffer.from(MEMORY) }];
    for (let i = 0; i < 600; i++) many.push({ path: `pack-src/glyphs/b${i}/texture.png`, data: VIP });
    await openPack(page, 'CancelPack', many);
    await go(page, '#/glyphs', 'Icônes et grades');
    await expect(page.getByRole('progressbar', { name: 'Images lues' })).toBeVisible();
    await dropPng(page, 'depot.png', ELITE);
    await expect(page.locator('[data-testid="icon"][data-id="depot"]')).toHaveCount(1);
    await expect(page.locator('#glyphs-pack-read')).toContainText('annulée');

    await go(page, '#/export', 'Exporter');
    await expect(page.locator('#export-groups li[data-group="glyphs"]')).toContainText('Relis le dossier dans l’écran Icônes');
    await page.click('#export-prepare');
    await expect(page.locator('#export-write')).toBeVisible();
    await expect(row(page, CHARS)).toHaveCount(0);
    await expect(cell(page, 'pack-src/glyphs/depot/texture.png', 'change')).toHaveText('Nouveau : le fichier sera créé');
    await page.click('#export-write');
    await expect(page.locator('#export-flow')).toContainText('terminée : 1 écrit, 0 refusé.');
    expect((await readFile(page, 'CancelPack', CHARS)).toString()).toBe(MEMORY);
    expect((await readFile(page, 'CancelPack', 'pack-src/glyphs/depot/texture.png')).equals(ELITE)).toBe(true);
    await expectClean(page, problems);
  });

  test('chars.json changed in the folder after the icon screen read it: the plan says so and it is not written', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'StaleChars', [
      { path: 'pack-src/pack.json', data: Buffer.from('{ "description": "d" }') },
      { path: 'pack-src/glyphs/vip/texture.png', data: VIP },
      { path: CHARS, data: Buffer.from(MEMORY) },
    ]);
    await go(page, '#/glyphs', 'Icônes et grades');
    await expect(page.getByText('Icônes lues dans le dossier ouvert « StaleChars ».')).toBeVisible();
    await page.setInputFiles('#glyphs-pick-png', pngFile('elite.png', ELITE));
    await expect(page.locator('[data-testid="icon"][data-id="elite"]')).toHaveCount(1);
    const other = MEMORY.replace('}\n}', '},\n  "mod": { "char": "F902", "cells": 1 }\n}');
    await writeFiles(page, 'StaleChars', [{ path: CHARS, data: Buffer.from(other) }]);

    await go(page, '#/export', 'Exporter');
    await page.click('#export-prepare');
    await expect(cell(page, CHARS, 'change')).toHaveText('Changé dans le dossier : pas écrit');
    await expect(cell(page, CHARS, 'verdict')).toContainText('Relis le dossier dans l’écran Icônes');
    await page.click('#export-write');
    await expect(page.locator('#export-flow')).toContainText('terminée : 1 écrit, 0 refusé.');
    expect((await readFile(page, 'StaleChars', CHARS)).toString()).toBe(other);
    await expectClean(page, problems);
  });

  // The Grades tab's send never cancels the folder read (RanksPanel → GlyphStore.sendFiles): the pack's
  // icons and the badge both land, and the read still counts as full, so chars.json stays offered.
  test('a Grades send during a slow folder read: the pack icons and the badge both land, chars.json is still planned', async ({ page, baseURL }) => {
    // Under the full suite's load, writing the 602 files took 15 s and the slowed read ran at ~36 ms a
    // file (265/600 after 9.5 s): the default 30 s per test ran out mid-read. Each step keeps its own wait.
    test.setTimeout(150_000);
    const problems = watch(page, baseURL);
    // Each file read waits 8 ms once the flag is set: 600 icons keep the read running for seconds.
    await page.addInitScript(() => {
      const getFile = FileSystemFileHandle.prototype.getFile;
      FileSystemFileHandle.prototype.getFile = async function slow() {
        if (localStorage.getItem('slowRead') === '1') await new Promise((r) => setTimeout(r, 8));
        return getFile.call(this);
      };
    });
    const many = [{ path: 'pack-src/pack.json', data: Buffer.from('{ "description": "d" }') }, { path: CHARS, data: Buffer.from(MEMORY) }];
    for (let i = 0; i < 600; i++) many.push({ path: `pack-src/glyphs/b${i}/texture.png`, data: VIP });
    await openPack(page, 'SendPack', many);
    await page.evaluate(() => { localStorage.setItem('slowRead', '1'); });
    await go(page, '#/glyphs', 'Icônes et grades');
    await expect(page.getByRole('progressbar', { name: 'Images lues' })).toBeVisible();
    await page.getByRole('tab', { name: 'Grades' }).click();
    await page.fill('#rank-text', 'Elite');
    await page.getByRole('button', { name: 'Envoyer dans l’onglet Icônes' }).click();
    await page.getByRole('tab', { name: 'Icônes' }).click();
    // The send was made while the read ran: the read is still going after it.
    await expect(page.getByRole('progressbar', { name: 'Images lues' })).toBeVisible();
    await expect(page.locator('#glyphs-pack-read')).toHaveText('Icônes lues dans le dossier ouvert « SendPack ».', { timeout: 60_000 });
    await expect(page.locator('[data-testid="icon"]')).toHaveCount(601);
    await expect(page.locator('[data-testid="icon"][data-id="b0"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="icon"][data-id="b599"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="icon"][data-id="elite"]')).toHaveCount(1);

    await page.evaluate(() => { localStorage.removeItem('slowRead'); });
    await go(page, '#/export', 'Exporter');
    await expect(page.locator('#export-groups li[data-group="glyphs"]')).not.toContainText('Relis le dossier');
    await page.click('#export-prepare');
    // The comparison reads the 602 planned paths back from the folder: slower than the default 5 s under load.
    await expect(cell(page, CHARS, 'change')).toHaveText('Remplacé : le fichier existe et sera écrasé', { timeout: 30_000 });
    await expectClean(page, problems);
  });
});

const CHARS = 'pack-src/glyphs/chars.json';
const MEMORY = '{\n  "vip": { "char": "F900", "cells": 1 }\n}\n';

/** A real drop event of one PNG on the icon screen's files frame. */
async function dropPng(page, name, buffer) {
  await page.evaluate(({ name, b64 }) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], name, { type: 'image/png' }));
    document.querySelector('section[aria-labelledby="glyphs-files-title"]')
      .dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { name, b64: buffer.toString('base64') });
}
