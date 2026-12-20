// The "Icônes et grades" screen of the new Studio (next/#/glyphs): the icon checker rebuilt on the shared
// rules. The first block ports the old page's UI flows case for case; the next ones cover what the new
// screen adds: reading an opened pack folder, the checks at the screen boundary, newest load wins, the
// downloaded zip read back entry by entry, and, on every state, no error, no outside request, no
// horizontal scroll at 375 px. Every PNG, zip and pack here is synthetic, built by the test.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const zlib = require('zlib');

const SCREEN = '/next/#/glyphs';
const APP = '/next/';

/* ---------- node-side PNG + ZIP builders (independent of the page) ---------- */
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
/** Opaque columns [x0, x1), transparent elsewhere. */
const band = (w, h, x0, x1) => png(w, h, (x) => (x >= x0 && x < x1 ? [240, 170, 0, 255] : [0, 0, 0, 0]));

function buildZip(entries, deflate = true) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const comp = deflate && data.length ? zlib.deflateRawSync(data) : data;
    const method = deflate && data.length ? 8 : 0;
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = zlib.crc32(data) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, comp);
    centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** Independent ZIP parser, CRCs checked with node's zlib. */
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
const jsonFile = (name, text) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
const zipFile = (name, buffer) => ({ name, mimeType: 'application/zip', buffer });

/* ---------- page helpers ---------- */

/** Records page errors, console errors and any request leaving the site origin. */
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

/** The state on screen: no error so far, no outside request, and no horizontal scroll at 375 px. */
async function expectClean(page, problems) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 800 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.setViewportSize(size);
  expect(problems).toEqual([]);
}

async function open(page) {
  await page.goto(SCREEN, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText('Icônes et grades');
}

const card = (page, id) => page.locator(`[data-testid="icon"][data-id="${id}"]`);
const icons = (page) => page.locator('[data-testid="icon"]');
const refused = (page, id) => page.locator(`[data-testid="refused"][data-id="${id}"]`);

/** Max alpha of each device-pixel column of the "Rendu seul" canvas, with its advance and string width. */
async function alone(page) {
  return page.locator('#glyphs-alone').evaluate((c) => {
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const cols = [];
    for (let x = 0; x < c.width; x++) {
      let m = 0;
      for (let y = 0; y < c.height; y++) m = Math.max(m, d[(y * c.width + x) * 4 + 3]);
      cols.push(m);
    }
    return { cols, end: Number(c.dataset.end), width: Number(c.dataset.width) };
  });
}

async function download(page) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#glyphs-export')]);
  expect(dl.suggestedFilename()).toBe('glyphs.zip');
  return parseZip(fs.readFileSync(await dl.path()));
}

/* ---------- synthetic pack in the origin private file system ---------- */

/** The picker returns the private-file-system directory named in localStorage "pick". */
const STUB_PICKER = () => {
  window.showDirectoryPicker = async () => {
    let dir = await navigator.storage.getDirectory();
    for (const name of (localStorage.getItem('pick') ?? '').split('/')) dir = await dir.getDirectoryHandle(name);
    return dir;
  };
};

const YML = ['config.yml', 'items.yml', 'lang.yml', 'ores.yml'].map((f) => `src/main/resources/${f}`);

/** Writes each `{ path, data }` (bytes) under the directory `root` of the private file system. */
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

async function openPack(page, root, files) {
  await page.goto(APP, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText('Atelier');
  await writeFiles(page, root, [...YML.map((p) => ({ path: p, data: Buffer.from('a: 1\n') })), ...files]);
  await page.evaluate((r) => { localStorage.setItem('pick', r); }, root);
  const panel = page.getByRole('region', { name: 'Dossier du pack' });
  await panel.getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' }).click();
  // Scanning a 600-folder pack was at 384/600 after the default 5 s under the full suite's load.
  await expect(panel).toContainText('Dossier ouvert : ' + root, { timeout: 30_000 });
  await page.goto(SCREEN, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText('Icônes et grades');
}

/* =========================================================================
 * Ported from the old page's UI flows, case for case
 * ========================================================================= */
test.describe('icons: flows of the old page', () => {
  test('drop PNGs + chars.json: predicted chars, placeholders, escape, download only glyphs/<id>/texture.png + chars.json', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const vip = solid(16, 16, [40, 200, 80, 255]);
    const admin = band(48, 16, 1, 47); // 46 px once trimmed: 3 cells
    await page.setInputFiles('#glyphs-pick-chars', jsonFile('chars.json', '{ "vip": { "char": "F900", "cells": 1 } }'));
    await page.setInputFiles('#glyphs-pick-png', [pngFile('vip.png', vip), pngFile('admin.png', admin)]);
    await expect(card(page, 'admin').getByTestId('char')).toHaveText('U+F901–U+F903');
    await expect(card(page, 'vip').getByTestId('char')).toHaveText('U+F900');
    const chars = '{\n  "admin": { "char": "F901", "cells": 3 },\n  "vip": { "char": "F900", "cells": 1 }\n}\n';
    await expect(page.locator('#glyphs-chars-out')).toHaveText(chars);
    await expect(page.locator('#glyphs-chars-state')).toContainText('BeltariaContent le réécrirait');

    await page.selectOption('#glyphs-subject', 'g:admin');
    await expect(page.getByTestId('form-0')).toHaveText('%beltariacontent_glyph_admin%');
    await expect(page.getByTestId('cost-0')).toContainText('9');
    await expect(page.getByTestId('form-1')).toHaveText('%beltariacontent_glyph_raw_admin%');
    await expect(page.getByTestId('cost-1')).toContainText('7');
    await expect(page.getByTestId('form-2')).toHaveText('\\uF901\\uFAFF\\uFAFE\\uF902\\uFAFF\\uFAFE\\uF903');
    await expect(page.locator('#glyphs-use')).toContainText('tagprefix: "%beltariacontent_glyph_raw_admin% &c"');
    await expect(page.locator('#glyphs-use')).toContainText('items.yml ne lit pas les placeholders');
    await expect(page.locator('#glyphs-use')).toContainText('Les joueurs ne peuvent pas taper ces caractères');
    await expect(page.locator('#glyphs-tag-info')).toHaveAttribute('data-length', '10');

    const files = await download(page);
    expect([...files.keys()]).toEqual(['glyphs/admin/texture.png', 'glyphs/vip/texture.png', 'glyphs/chars.json']);
    expect(files.get('glyphs/admin/texture.png').equals(admin)).toBe(true);
    expect(files.get('glyphs/vip/texture.png').equals(vip)).toBe(true);
    expect(files.get('glyphs/chars.json').toString()).toBe(chars);

    await page.uncheck('#glyphs-with-chars');
    expect([...(await download(page)).keys()]).toEqual(['glyphs/admin/texture.png', 'glyphs/vip/texture.png']);
    const html = await page.content();
    expect(html).not.toMatch(/download[^>]*glyph_sizes|unicode_page_[0-9a-f]{2}\.png"/);
    await expectClean(page, problems);
  });

  test('pack-src zip: glyphs/ icons, pack.json override, folder without texture, items ignored, hand-written glyph_sizes.bin collides', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const zip = buildZip([
      { name: 'pack-src/pack.json', data: Buffer.from('{ "description": "d", "glyphs": { "vip": { "char": "FA00" } } }') },
      { name: 'pack-src/glyphs/vip/texture.png', data: solid(16, 16) },
      { name: 'pack-src/glyphs/elite/texture.png', data: solid(32, 32) },
      { name: 'pack-src/glyphs/vide/notes.txt', data: Buffer.from('rien') },
      { name: 'pack-src/glyphs/chars.json', data: Buffer.from('{ "ancienne": { "char": "F900", "cells": 1 } }') },
      { name: 'pack-src/items/epee/texture.png', data: solid(16, 16) },
      { name: 'pack-src/assets/minecraft/font/glyph_sizes.bin', data: Buffer.alloc(65536) },
    ]);
    await page.setInputFiles('#glyphs-pick-zip', zipFile('pack-src.zip', zip));
    await expect(card(page, 'vip').getByTestId('char')).toHaveText('U+FA00');
    await expect(card(page, 'elite').getByTestId('char')).toHaveText('U+F901'); // F900 kept by the retired "ancienne"
    await expect(card(page, 'vide')).toContainText('texture.png attendue');
    await expect(card(page, 'epee')).toHaveCount(0);
    await expect(page.locator('#glyphs-report')).toContainText('Chemin deja present dans le pack : assets/minecraft/font/glyph_sizes.bin');
    await expect(page.locator('#glyphs-report')).toContainText('ancienne');
    await expectClean(page, problems);
  });

  test("rank generator's level zip: style detected, badge 475 rendered seamlessly, cost 3 x digits + 6, odd piece flagged", async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const entries = [{ name: 'or_left/texture.png', data: band(4, 16, 0, 4) }, { name: 'or_right/texture.png', data: band(4, 16, 0, 4) }];
    for (let d = 0; d <= 9; d++) entries.push({ name: `or_${d}/texture.png`, data: band(d === 3 ? 7 : 8, 16, 0, d === 3 ? 7 : 8) });
    await page.setInputFiles('#glyphs-pick-zip', zipFile('or.zip', buildZip(entries, false)));
    await expect(icons(page)).toHaveCount(12);
    await expect(card(page, 'or_3')).toContainText('largeur impaire');
    await page.selectOption('#glyphs-subject', 'l:or');
    await page.fill('#glyphs-level', '475');
    await expect(page.getByTestId('form-0')).toHaveText('%beltariacontent_level_or_475%');
    await expect(page.getByTestId('cost-0')).toContainText('15');
    await expect(page.locator('#glyphs-tag-info')).toHaveAttribute('data-length', '15');
    await page.selectOption('#glyphs-scale', '1');
    await expect(page.locator('#glyphs-alone')).toHaveAttribute('data-end', '17');
    const r = await alone(page);
    // left 2 + 4,7,5 at 4 GUI px + right 2 = 16 GUI px, no hole; then the client's 1 px spacing.
    expect(r.cols.slice(0, 16).every((a) => a === 255)).toBe(true);
    expect(r.cols[16]).toBe(0);
    expect(r.end).toBe(17);
    await page.fill('#glyphs-level', '12k');
    await expect(page.locator('#glyphs-preview-note')).toContainText('laisse le placeholder tel quel');
    await expectClean(page, problems);
  });

  test('preview renderer: cells meet across the 1 px backspace; a last cell over half a cell advances a full 8 GUI px', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#glyphs-pick-png', [pngFile('wide.png', solid(40, 16)), pngFile('gap.png', solid(25, 16))]);
    await expect(icons(page)).toHaveCount(2);
    await page.selectOption('#glyphs-scale', '1');
    await page.selectOption('#glyphs-subject', 'g:wide');
    await expect(page.locator('#glyphs-alone')).toHaveAttribute('data-end', '21');
    const w = await alone(page);
    // wide 40x16: 16 + 16 + 8 px = 8 + 8 + 4 GUI px, contiguous; advance 9 - 1 + 9 - 1 + 5 = 21.
    expect(w.cols.slice(0, 20).every((a) => a === 255)).toBe(true);
    expect(w.cols[20]).toBe(0);
    expect(w.end).toBe(21);
    expect(w.width).toBe(23); // getStringWidth skips U+FAFE after the negative backspace: 9 + 0 + 9 + 0 + 5
    await page.selectOption('#glyphs-scale', '2');
    await expect(page.locator('#glyphs-alone')).toHaveAttribute('width', String((23 + 16) * 2));
    expect((await alone(page)).cols.slice(0, 40).every((a) => a === 255)).toBe(true);
    // gap 25x16: 8 GUI px + 4.5 (drawn on 4 whole pixels at scale 1), but the last cell is declared full: advance 17.
    await page.selectOption('#glyphs-scale', '1');
    await page.selectOption('#glyphs-subject', 'g:gap');
    await expect(page.locator('#glyphs-alone')).toHaveAttribute('data-end', '17');
    const p = await alone(page);
    expect(p.cols.slice(0, 12).every((a) => a === 255)).toBe(true);
    expect(p.cols.slice(12, 17).every((a) => a === 0)).toBe(true);
    expect(p.end).toBe(17);
    await expect(card(page, 'gap')).toContainText('Dernière case large de 9 px');
    await expectClean(page, problems);
  });

  test('bare file names become folder ids; invalid ones are reported in French with the builder reason', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#glyphs-pick-png', [pngFile('Grade VIP.png', solid(16, 16)), pngFile('raw_vip.png', solid(16, 16)), pngFile('neuf.png', solid(51, 9)), pngFile('faux.png', Buffer.from('pas une image'))]);
    await expect(card(page, 'grade_vip').getByTestId('char')).toHaveText('U+F900');
    await expect(card(page, 'raw_vip')).toContainText('Identifiant refusé');
    await expect(card(page, 'neuf')).toContainText('glyphs/neuf : image haute de 9');
    await expect(card(page, 'faux')).toContainText("n'est pas une image lisible");
    // Renaming fixes the id.
    await card(page, 'raw_vip').getByRole('textbox').fill('vip');
    await card(page, 'raw_vip').getByRole('textbox').press('Enter');
    await expect(card(page, 'vip').getByTestId('char')).toHaveText('U+F901');
    await expectClean(page, problems);
  });

  test('screen states: the pack builder builds the font, no link to the retired old pages, demo loads', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await expect(page.locator('#glyphs-panel-icons a[href$=".html"]')).toHaveCount(0);
    await expect(page.locator('#glyphs-font-note')).toContainText('BeltariaContent qui construit la police');
    await expect(page.locator('#glyphs-font-note')).toContainText('glyph_sizes.bin');
    await page.getByRole('tab', { name: 'Grades' }).click();
    await expect(page.locator('#glyphs-panel-ranks a[href$=".html"]')).toHaveCount(0);
    await expect(page.locator('main a[href$="rank-generator.html"], main a[href$="glyph-checker.html"]')).toHaveCount(0);
    await expect(page.locator('#rank-game')).toBeVisible();
    await expect(page.locator('#rank-download')).toHaveText('Télécharger texture.png');
    await page.getByRole('tab', { name: 'Icônes' }).click();
    await page.getByRole('button', { name: 'Charger un exemple' }).click();
    await expect(icons(page)).toHaveCount(14);
    await expect(card(page, 'admin').getByTestId('char')).toHaveText('U+F900–U+F902');
    await page.selectOption('#glyphs-scale', '4');
    await page.selectOption('#glyphs-subject', 'l:or');
    await expect(page.locator('#glyphs-use')).toContainText('Style complet');
    await expectClean(page, problems);
  });

  test('no horizontal scroll at 375 px, with icons loaded at GUI scale 4', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await page.setViewportSize({ width: 375, height: 800 });
    await open(page);
    await page.setInputFiles('#glyphs-pick-png', [pngFile('banniere.png', solid(512, 16)), pngFile('vip.png', solid(16, 16))]);
    await expect(icons(page)).toHaveCount(2);
    await page.selectOption('#glyphs-scale', '4');
    await page.selectOption('#glyphs-subject', 'g:banniere');
    await expect(page.locator('#glyphs-alone')).toHaveAttribute('data-end', /\d+/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * What the new screen adds
 * ========================================================================= */
test.describe('icons: opened pack folder', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(async ({ page }) => { await page.addInitScript(STUB_PICKER); });

  test('icons are read from the opened folder with no extra step; dropped files add to them; closing takes them away', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'GlyphPack', [
      { path: 'pack-src/pack.json', data: Buffer.from('{ "description": "d" }') },
      { path: 'pack-src/glyphs/vip/texture.png', data: solid(16, 16) },
      { path: 'pack-src/glyphs/admin/texture.png', data: band(48, 16, 1, 47) },
      { path: 'pack-src/glyphs/chars.json', data: Buffer.from('{\n  "admin": { "char": "F901", "cells": 3 },\n  "vip": { "char": "F900", "cells": 1 }\n}\n') },
    ]);
    await expect(page.getByText('Icônes lues dans le dossier ouvert « GlyphPack ».')).toBeVisible();
    await expect(card(page, 'vip').getByTestId('char')).toHaveText('U+F900');
    await expect(card(page, 'admin').getByTestId('char')).toHaveText('U+F901–U+F903');
    await expect(page.locator('#glyphs-chars-state')).toContainText('ne le réécrirait pas');
    await expect(page.locator('#glyphs-files')).toContainText('chars.json : ');
    await expectClean(page, problems);

    await page.setInputFiles('#glyphs-pick-png', pngFile('elite.png', solid(16, 16)));
    await expect(card(page, 'elite').getByTestId('char')).toHaveText('U+F904');
    await expect(icons(page)).toHaveCount(3);

    await page.getByRole('button', { name: 'Relire le dossier' }).click();
    await expect(icons(page)).toHaveCount(2);
    await expect(card(page, 'elite')).toHaveCount(0);

    await page.goto(APP, { waitUntil: 'load' });
    await page.getByRole('region', { name: 'Dossier du pack' }).getByRole('button', { name: 'Fermer le dossier' }).click();
    await page.goto(SCREEN, { waitUntil: 'load' });
    await expect(icons(page)).toHaveCount(0);
    await expectClean(page, problems);
  });

  // Design: a drop during a folder read cancels that read; the drop lands on the new folder's empty base,
  // the panel says the read was cancelled and offers to read it again; closing the folder takes away
  // everything added on top of it, the dropped file included.
  test('a file dropped while another folder is read never shows the previous folder under its name; closing leaves nothing', async ({ page, baseURL }) => {
    test.setTimeout(90_000); // 600 folders: writing and scanning them alone took ~20 s under the full suite.
    const problems = watch(page, baseURL);
    // At every change of the page, notes whether a card of folder A is on screen while the panel names folder B.
    await page.addInitScript(() => {
      new MutationObserver(() => {
        const old = document.querySelector('[data-testid="icon"][data-id^="vieux"]');
        const text = document.querySelector('#glyphs-panel-icons')?.textContent ?? '';
        if (old && text.includes('« PackB »')) sessionStorage.setItem('mixed', 'yes');
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    const packJson = { path: 'pack-src/pack.json', data: Buffer.from('{ "description": "d" }') };
    await openPack(page, 'PackA', [
      packJson,
      { path: 'pack-src/glyphs/vieux1/texture.png', data: solid(16, 16) },
      { path: 'pack-src/glyphs/vieux2/texture.png', data: solid(16, 16) },
    ]);
    await expect(page.getByText('Icônes lues dans le dossier ouvert « PackA ».')).toBeVisible();
    await expect(icons(page)).toHaveCount(2);

    // Moves inside the app (no reload), so the icons of A are still held when B is opened.
    const go = async (hash, title) => {
      await page.evaluate((h) => { location.hash = h; }, hash);
      await expect(page.locator('main h1')).toHaveText(title);
    };
    // Folder B, long enough to read that a drop lands during its read.
    await go('', 'Atelier');
    const many = [];
    for (let i = 0; i < 600; i++) many.push({ path: `pack-src/glyphs/b${i}/texture.png`, data: solid(16, 16) });
    await writeFiles(page, 'PackB', [...YML.map((p) => ({ path: p, data: Buffer.from('a: 1\n') })), packJson, ...many]);
    await page.evaluate(() => { localStorage.setItem('pick', 'PackB'); });
    const panel = page.getByRole('region', { name: 'Dossier du pack' });
    await panel.getByRole('button', { name: 'Changer de dossier' }).click();
    await expect(panel).toContainText('Dossier ouvert : PackB', { timeout: 30_000 });
    await go('#/glyphs', 'Icônes et grades');
    await expect(page.getByRole('progressbar', { name: 'Images lues' })).toBeVisible();
    // Read once, not retried: a retry would wait until B's read lands and hide the bug.
    expect(await card(page, 'vieux1').count()).toBe(0);
    expect(await page.evaluate(() => sessionStorage.getItem('mixed'))).toBeNull();

    // A real drop event on the files frame, while B is read.
    await page.evaluate(({ b64 }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], 'depot.png', { type: 'image/png' }));
      document.querySelector('section[aria-labelledby="glyphs-files-title"]')
        .dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, { b64: solid(16, 16, [40, 200, 80, 255]).toString('base64') });
    await expect(card(page, 'depot')).toHaveCount(1);
    await expect(page.locator('#glyphs-pack-read')).toContainText('Lecture du dossier ouvert « PackB » annulée');
    await expect(page.locator('#glyphs-pack-read')).not.toContainText('Icônes lues');
    await expect(page.getByRole('button', { name: 'Relire le dossier' })).toBeVisible();
    // Nothing of the cancelled read, nor of A, lands afterwards; the export holds only the dropped file.
    await page.waitForTimeout(500);
    await expect(icons(page)).toHaveCount(1);
    expect([...(await download(page)).keys()]).toEqual(['glyphs/depot/texture.png', 'glyphs/chars.json']);

    await go('', 'Atelier');
    await panel.getByRole('button', { name: 'Fermer le dossier' }).click();
    await go('#/glyphs', 'Icônes et grades');
    await expect(icons(page)).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('mixed'))).toBeNull();
    await expectClean(page, problems);
  });

  // Design: the opened folder is read automatically once; coming back from another screen never reads it
  // again on its own (only "Relire le dossier" does), so nothing the user added is lost on the way.
  test('coming back from another screen after a drop cancelled the folder read keeps the drop and reads nothing', async ({ page, baseURL }) => {
    test.setTimeout(90_000); // 600 folders: writing and scanning them alone took ~20 s under the full suite.
    const problems = watch(page, baseURL);
    const many = [{ path: 'pack-src/pack.json', data: Buffer.from('{ "description": "d" }') }];
    for (let i = 0; i < 600; i++) many.push({ path: `pack-src/glyphs/b${i}/texture.png`, data: solid(16, 16) });
    await openPack(page, 'PackB', many);
    await expect(page.getByRole('progressbar', { name: 'Images lues' })).toBeVisible();
    await dropPng(page, 'depot.png', solid(16, 16, [40, 200, 80, 255]));
    await expect(card(page, 'depot')).toHaveCount(1);
    await expect(page.locator('#glyphs-pack-read')).toContainText('Lecture du dossier ouvert « PackB » annulée');

    await goInApp(page, '', 'Atelier');
    await goInApp(page, '#/glyphs', 'Icônes et grades');
    await expect(page.locator('#glyphs-pack-read')).toContainText('Lecture du dossier ouvert « PackB » annulée');
    await expect(card(page, 'depot')).toHaveCount(1);
    // A read started by the return would show its progress and, later, B's cards: neither comes.
    await page.waitForTimeout(500);
    await expect(page.getByRole('progressbar', { name: 'Images lues' })).toHaveCount(0);
    await expect(card(page, 'b0')).toHaveCount(0);
    await expect(icons(page)).toHaveCount(1);
    await expectClean(page, problems);
  });

  test('coming back from another screen after the folder was read keeps its icons and the dropped one', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'GlyphPack', [
      { path: 'pack-src/pack.json', data: Buffer.from('{ "description": "d" }') },
      { path: 'pack-src/glyphs/vip/texture.png', data: solid(16, 16) },
      { path: 'pack-src/glyphs/admin/texture.png', data: band(48, 16, 1, 47) },
    ]);
    await expect(page.getByText('Icônes lues dans le dossier ouvert « GlyphPack ».')).toBeVisible();
    await expect(icons(page)).toHaveCount(2);
    await dropPng(page, 'elite.png', solid(16, 16));
    await expect(card(page, 'elite')).toHaveCount(1);

    await goInApp(page, '', 'Atelier');
    await goInApp(page, '#/glyphs', 'Icônes et grades');
    await expect(page.getByText('Icônes lues dans le dossier ouvert « GlyphPack ».')).toBeVisible();
    await page.waitForTimeout(500);
    await expect(icons(page)).toHaveCount(3);
    for (const id of ['vip', 'admin', 'elite']) await expect(card(page, id)).toHaveCount(1);
    await expectClean(page, problems);
  });
});

/** Moves inside the app by its hash (no reload: the app-level stores keep what they hold). */
async function goInApp(page, hash, title) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await expect(page.locator('main h1')).toHaveText(title);
}

/** A real drop event of one PNG on the files frame. */
async function dropPng(page, name, buffer) {
  await page.evaluate(({ name, b64 }) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], name, { type: 'image/png' }));
    document.querySelector('section[aria-labelledby="glyphs-files-title"]')
      .dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { name, b64: buffer.toString('base64') });
}

test.describe('icons: checks at the screen boundary', () => {
  test('an id made only of dots is refused in French and never exported', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#glyphs-pick-png', [pngFile('vip.png', solid(16, 16)), pngFile('....png', solid(16, 16))]);
    await expect(refused(page, '...')).toContainText('un identifiant fait seulement de points');
    await expect(card(page, '...')).toHaveCount(0);
    await expect(icons(page)).toHaveCount(1);
    expect([...(await download(page)).keys()]).toEqual(['glyphs/vip/texture.png', 'glyphs/chars.json']);
    // Renamed, it comes back as an icon.
    await refused(page, '...').getByRole('textbox').fill('points');
    await refused(page, '...').getByRole('textbox').press('Enter');
    await expect(card(page, 'points').getByTestId('char')).toHaveText(/^U\+F9/);
    await expectClean(page, problems);
  });

  test('a chars.json key with a quote is refused before it can break the rewritten file', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#glyphs-pick-chars', jsonFile('chars.json', '{ "a\\"b": { "char": "F900", "cells": 1 }, "vip": { "char": "F905", "cells": 1 } }'));
    await page.setInputFiles('#glyphs-pick-png', pngFile('vip.png', solid(16, 16)));
    await expect(page.locator('#glyphs-files')).toContainText('rendrait chars.json illisible');
    // Computed without the refused file: a first build.
    await expect(card(page, 'vip').getByTestId('char')).toHaveText('U+F900');
    const out = await page.locator('#glyphs-chars-out').textContent();
    expect(JSON.parse(out)).toEqual({ vip: { char: 'F900', cells: 1 } });
    const files = await download(page);
    expect(JSON.parse(files.get('glyphs/chars.json').toString())).toEqual({ vip: { char: 'F900', cells: 1 } });
    await expectClean(page, problems);
  });

  test('the same id from two sources is reported; the first stays, the second can replace it', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const first = solid(16, 16, [10, 10, 200, 255]);
    const second = solid(16, 16, [200, 10, 10, 255]);
    await page.setInputFiles('#glyphs-pick-png', pngFile('vip.png', first));
    await expect(card(page, 'vip')).toHaveCount(1);
    await page.setInputFiles('#glyphs-pick-zip', zipFile('autre.zip', buildZip([{ name: 'glyphs/vip/texture.png', data: second }])));
    await expect(refused(page, 'vip')).toContainText('« vip » existe déjà (vip.png)');
    await expect(icons(page)).toHaveCount(1);
    expect((await download(page)).get('glyphs/vip/texture.png').equals(first)).toBe(true);
    await refused(page, 'vip').getByRole('button', { name: /Remplacer/ }).click();
    await expect(refused(page, 'vip')).toHaveCount(0);
    expect((await download(page)).get('glyphs/vip/texture.png').equals(second)).toBe(true);
    await expectClean(page, problems);
  });

  test('names, entries and JSON text are shown as text, never as markup', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#glyphs-pick-zip', zipFile('<img src=x onerror=alert(1)>.zip', buildZip([
      { name: 'glyphs/<b>x/texture.png', data: solid(16, 16) },
      { name: 'pack-src/pack.json', data: Buffer.from('{ "description": "<script>alert(1)</script>", "glyphs": { "<i>y": { "char": "zz" } } }') },
    ])));
    await expect(page.locator('#glyphs-status')).toContainText('Archive');
    await expect(page.locator('main img, main script, main b, main i')).toHaveCount(0);
    await expectClean(page, problems);
  });
});

test.describe('icons: loading', () => {
  test('the newest load wins: a quick drop during a long one replaces it, with progress shown meanwhile', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const many = [];
    for (let i = 0; i < 400; i++) many.push({ name: `glyphs/n${i}/texture.png`, data: solid(16, 16) });
    await page.setInputFiles('#glyphs-pick-zip', zipFile('grand.zip', buildZip(many)));
    await expect(page.getByRole('progressbar', { name: 'Images lues' })).toBeVisible();
    await page.setInputFiles('#glyphs-pick-png', pngFile('vip.png', solid(16, 16)));
    await expect(card(page, 'vip').getByTestId('char')).toHaveText('U+F900');
    await expect(page.getByRole('progressbar')).toHaveCount(0);
    // Nothing of the older load lands afterwards.
    await page.waitForTimeout(500);
    await expect(icons(page)).toHaveCount(1);
    await expect(page.locator('#glyphs-status')).toContainText('Images');
    await expectClean(page, problems);
  });

  test('"Tout retirer" empties the screen; the export has nothing left', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#glyphs-pick-png', pngFile('vip.png', solid(16, 16)));
    await expect(icons(page)).toHaveCount(1);
    await page.getByRole('button', { name: 'Tout retirer' }).click();
    await expect(icons(page)).toHaveCount(0);
    await expect(page.locator('#glyphs-status')).toContainText('Tout est retiré');
    await expect(page.locator('#glyphs-export')).toBeDisabled();
    await expectClean(page, problems);
  });
});

test.describe('glyphs screen: tabs', () => {
  test('two tabs by keyboard; the Grades tab holds the rank generator and links the old page', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const icon = page.getByRole('tab', { name: 'Icônes' });
    await expect(icon).toHaveAttribute('aria-selected', 'true');
    await icon.focus();
    await page.keyboard.press('ArrowRight');
    const ranks = page.getByRole('tab', { name: 'Grades' });
    await expect(ranks).toBeFocused();
    await expect(ranks).toHaveAttribute('aria-selected', 'true');
    const panel = page.getByRole('tabpanel', { name: 'Grades' });
    await expect(panel).not.toContainText('pas encore construit');
    await expect(panel.getByRole('combobox', { name: 'Type' })).toHaveValue('rank');
    await expect(panel.getByRole('img', { name: 'Aperçu en jeu de legendaire' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Télécharger texture.png' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Générateur de grades' })).toHaveCount(0);
    await expect(page.locator('#glyphs-panel-icons')).toBeHidden();
    await page.keyboard.press('Home');
    await expect(icon).toBeFocused();
    await expect(page.locator('#glyphs-panel-icons')).toBeVisible();
    for (const target of await page.locator('main button:visible, main label[for]:visible').all()) {
      const box = await target.boundingBox();
      expect(box.height, await target.textContent()).toBeGreaterThanOrEqual(44);
    }
    await expectClean(page, problems);
  });
});
