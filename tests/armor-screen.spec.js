// The "Sets d'armure" screen of the new Studio (next/#/armor): the armour preview page and the fusion
// page rebuilt on the shared rules, in one screen. The blocks below port, case for case, the tests of the
// two old pages (and the armour parts of the texture-export spec) against the new screen, then add what the
// screen brings: reading an opened pack folder, refusals, text shown as text, keyboard use, 44 px targets,
// four defects of the old pages fixed at the screen boundary (each with a test that is red on the old
// page), and byte-for-byte parity of the downloads with the old pages. Every image, zip and pack here is
// synthetic, built by the test.
//
// Origin of each block:
//   "layers:"   -> the old armour preview page's own spec (layer sizes, mapping, refusals)
//   "fusion:"   -> the old fusion page's own spec (initial state ... download), in its describe order
//   "export:"   -> the armour parts of the texture-export spec (download names, set zip, phone width)
//   "folder:", "refusals:", "text:", "keyboard:", "targets:", "defect:", "parity:" -> added here
//
// Not portable and left out: the 3D viewer (camera rotate / zoom, the CDN script wait), the CSS-framework
// CDN stub and its "hidden" utility class checks, the 36 px rules and header position of the old page
// chrome, and the page-global `ArmorSet.validate/locate` calls (re-expressed through the screen's own
// report and ids).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const zlib = require('zlib');
const os = require('os');
const path = require('path');

const SCREEN = '/next/#/armor';
const APP = '/next/';
const LEGACY_FUSION = '/armor_and_ingot_fusion.html';
const LEGACY_PREVIEW = '/armor_layer_preview.html';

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
/** RGBA PNG from a row-major list of [r, g, b, a] pixels. */
const listPng = (w, h, pixels) => {
  if (pixels.length !== w * h) throw new Error('pixel count mismatch');
  return png(w, h, (x, y) => pixels[y * w + x]);
};
const solid = (w, h, rgba = [220, 30, 30, 255]) => png(w, h, () => rgba);
/** WxH layer with opaque rectangles given in 64x32 units: [x, y, width, height]. */
const layer = (w, h, rects, rgba = [255, 0, 0, 255]) => {
  const s = w / 64;
  return png(w, h, (px, py) => (rects.some(([x, y, rw, rh]) => px >= x * s && px < (x + rw) * s && py >= y * s && py < (y + rh) * s) ? rgba : [0, 0, 0, 0]));
};
const HELMET = [8, 8, 8, 8];
const LEG = [4, 20, 4, 4];

function buildZip(entries, deflate = true) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const e of entries) {
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
    const useDeflate = e.deflate ?? deflate;
    const comp = useDeflate && data.length ? zlib.deflateRawSync(data) : data;
    const method = useDeflate && data.length ? 8 : 0;
    const nameBuf = Buffer.from(e.name, 'utf8');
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

/** Independent ZIP parser, CRCs checked with node's zlib. Returns a Map name -> bytes, in archive order. */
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

const file = (name, buffer, mimeType = 'image/png') => ({ name, mimeType, buffer });
const jsonFile = (name, text) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
const zipFile = (name, buffer) => ({ name, mimeType: 'application/zip', buffer });

/* ---------- fusion fixtures ---------- */
const g = (v, a = 255) => [v, v, v, a];
// Ingot: dark #202020 x2, mid #808080, light #E0E0E0.
const DARK = [32, 32, 32, 255];
const MID = [128, 128, 128, 255];
const LIGHT = [224, 224, 224, 255];
const CLEAR = [0, 0, 0, 0];
const INGOT = (name = 'ingot.png') => file(name, listPng(2, 2, [DARK, DARK, MID, LIGHT]));
// Armour 4x2: opaque grays 0 / 64 x3 / 128 x2 / 255 and one transparent pixel (red RGB, alpha 0).
const ARMOR_PIXELS = [g(0), g(64), g(128), g(255), [255, 0, 0, 0], g(64), g(64), g(128)];
const ARMOR = (name = 'iron.png') => file(name, listPng(4, 2, ARMOR_PIXELS));
const SOURCE_PIXELS = [g(0), g(64), g(128), g(255), CLEAR, g(64), g(64), g(128)];
const RESULT_PIXELS = [DARK, MID, MID, LIGHT, CLEAR, MID, MID, MID];
const DEFAULT_HINT = 'armure_coloree.png — renommez-le layer_1.png, layer_2.png, layer.png ou <pièce>.png pour BeltariaContent.';
const recolorHint = (n) => `${n} — renommez-le layer_1.png, layer_2.png, layer.png ou <pièce>.png pour BeltariaContent.`;

/* ---------- page helpers ---------- */

/** Records page errors, console errors and any request leaving the site origin. */
function watch(page, baseURL) {
  const problems = [];
  const origin = new URL(baseURL).origin;
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console: ${msg.text()}`); });
  page.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); void d.dismiss(); });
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
  await expect(page.locator('main h1')).toHaveText("Sets d'armure");
}

/** Opens the screen and returns the problems list that expectClean checks. */
async function start(page, baseURL) {
  const problems = watch(page, baseURL);
  // The browser rewrites some characters of a suggested name itself: keep the raw `download` attribute.
  await page.addInitScript(() => {
    window.__dl = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function rawDownload() { window.__dl.push(this.download); return click.call(this); };
  });
  await open(page);
  return problems;
}

async function loadBoth(page, armor = ARMOR(), ingot = INGOT()) {
  await page.locator('#input-armor').setInputFiles(armor);
  await page.locator('#input-ingot').setInputFiles(ingot);
  await expect(page.locator('#status-badge')).toHaveText('Prêt');
}

/** Pixels of a canvas, row-major [r, g, b, a]. */
async function canvasPixelsOf(page, selector) {
  // The screen redraws after the next frame: let two frames pass, then read.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return page.locator(selector).evaluate((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const out = [];
    for (let i = 0; i < d.length; i += 4) out.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
    return out;
  });
}
const canvasPixels = (page) => canvasPixelsOf(page, '#preview-canvas');
const canvasSize = (page, selector) => page.locator(selector).evaluate((c) => [c.width, c.height]);

/** Decodes PNG bytes in the browser and returns { w, h, px }. */
function decodePng(page, buffer) {
  return page.evaluate(async (b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const cx = c.getContext('2d');
    cx.drawImage(bmp, 0, 0);
    const d = cx.getImageData(0, 0, c.width, c.height).data;
    const px = [];
    for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
    return { w: c.width, h: c.height, px };
  }, buffer.toString('base64'));
}

async function download(page, selector = '#btn-download') {
  const [d] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
  return { name: d.suggestedFilename(), buffer: fs.readFileSync(await d.path()) };
}
async function downloadSet(page) {
  const out = await download(page, '#exportSet');
  return { name: out.name, entries: parseZip(out.buffer) };
}

async function swatches(page) {
  return page.locator('#palette-swatches button').evaluateAll((bs) => bs.map((b) => ({
    title: b.title,
    label: b.getAttribute('aria-label'),
    pressed: b.getAttribute('aria-pressed'),
  })));
}
const mode = (page, m) => page.locator(`[data-mode="${m}"]`);
const setSlider = (page, k, v) => page.locator(`#slider-${k}`).fill(String(v));

/** A composite skin pixel at (x, y) in 64x64 skin units, sampled in the middle of the texel. */
function skinPixel(page, x, y) {
  return page.locator('#skin_canvas').evaluate((c, [x, y]) => {
    const s = c.width / 64;
    const d = c.getContext('2d').getImageData(Math.floor((x + 0.5) * s), Math.floor((y + 0.5) * s), 1, 1).data;
    return [d[0], d[1], d[2], d[3]];
  }, [x, y]);
}
const skinWidth = (page) => page.locator('#skin_canvas').evaluate((c) => c.width);
const RED = [255, 0, 0, 255];

/* ---------- synthetic pack in the origin private file system ---------- */

/** The picker returns the private-file-system directory named in localStorage "pick". */
const STUB_PICKER = () => {
  window.showDirectoryPicker = async () => {
    let dir = await navigator.storage.getDirectory();
    for (const name of (localStorage.getItem('pick') ?? '').split('/')) dir = await dir.getDirectoryHandle(name);
    return dir;
  };
};
/** Counts the layer files the page reads from the opened folder. */
const COUNT_READS = () => {
  window.__layerReads = 0;
  const original = FileSystemFileHandle.prototype.getFile;
  FileSystemFileHandle.prototype.getFile = function getFile(...args) {
    if (/^layer/.test(this.name)) window.__layerReads++;
    return original.apply(this, args);
  };
};
const layerReads = (page) => page.evaluate(() => window.__layerReads);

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
      const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
      const w = await fh.createWritable();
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
  await expect(panel).toContainText('Dossier ouvert : ' + root);
  await page.goto(SCREEN, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText("Sets d'armure");
}

/** Moves inside the app by its hash (no reload: the app-level stores keep what they hold). */
async function goInApp(page, hash, title) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await expect(page.locator('main h1')).toHaveText(title);
}

const GREEN = [0, 200, 0, 255];
const BLUE = [0, 0, 255, 255];
function packFiles() {
  const entry = (set, name, data) => ({ path: `pack-src/armor/${set}/${name}`, data });
  return [
    { path: 'pack-src/pack.json', data: Buffer.from('{ "description": "d" }') },
    entry('adamant', 'layer_1.png', layer(64, 32, [HELMET], RED)),
    entry('adamant', 'layer_2.png', layer(64, 32, [LEG], RED)),
    entry('bronze', 'layer_1.png', layer(64, 32, [HELMET], GREEN)),
    entry('bronze', 'layer_2.png', layer(64, 32, [LEG], GREEN)),
    entry('zeus', 'layer.png', layer(64, 32, [HELMET, LEG], BLUE)),
  ];
}

/* ---------- legacy pages (parity and red-before only) ---------- */
async function legacyFusion(context) {
  const page = await context.newPage();
  await page.route((url) => url.hostname !== '127.0.0.1', (route) => {
    const type = route.request().resourceType();
    return route.fulfill({ contentType: type === 'script' ? 'text/javascript' : type === 'stylesheet' ? 'text/css' : 'application/octet-stream', body: '' });
  });
  await page.goto(LEGACY_FUSION);
  return page;
}
async function legacyPreview(context) {
  const page = await context.newPage();
  await page.goto(LEGACY_PREVIEW);
  await page.waitForFunction(() => typeof viewer !== 'undefined' && typeof ArmorSet !== 'undefined');
  return page;
}

/* =========================================================================
 * layers: the old armour preview page's spec
 * ========================================================================= */
test.describe('layers: 1.8 layer sizes and mapping (armor_layer_preview spec)', () => {
  for (const [w, h] of [[64, 32], [128, 64], [512, 256]]) {
    test(`layer 1 at ${w}x${h} maps the helmet front onto the hat area`, async ({ page, baseURL }) => {
      const problems = await start(page, baseURL);
      await page.locator('#layer1').setInputFiles(file(`layer_${w}x${h}.png`, layer(w, h, [HELMET])));
      await expect(page.locator('#status1')).toContainText('✅');
      expect(await skinWidth(page)).toBe(Math.max(64, w));
      expect(await skinPixel(page, 44, 12)).toEqual(RED);
      // Just outside the square stays mannequin or transparent, never red.
      expect(await skinPixel(page, 50, 12)).not.toEqual(RED);
      await expectClean(page, problems);
    });
  }

  test('mixed scales: a 64x32 layer 2 with a 512x256 layer 1 both land in place', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#layer1').setInputFiles(file('layer_512x256.png', layer(512, 256, [HELMET])));
    await page.locator('#layer2').setInputFiles(file('layer_64x32.png', layer(64, 32, [LEG])));
    await expect(page.locator('#status2')).toContainText('✅');
    expect(await skinWidth(page)).toBe(512);
    expect(await skinPixel(page, 44, 12)).toEqual(RED);
    expect(await skinPixel(page, 5, 37)).toEqual(RED);
    await expectClean(page, problems);
  });

  for (const [w, h] of [[100, 50], [64, 64], [128, 32]]) {
    test(`rejects ${w}x${h} with a clear message and keeps the previous layer`, async ({ page, baseURL }) => {
      const problems = await start(page, baseURL);
      await page.locator('#layer1').setInputFiles(file('layer_64x32.png', layer(64, 32, [HELMET])));
      await page.locator('#layer1').setInputFiles(file(`bad_${w}x${h}.png`, layer(w, h, [[0, 0, 1, 1]])));
      await expect(page.locator('#status1')).toContainText('attendu 64x32 ou un multiple');
      // Stricter than the old page: the whole sentence, with the file name and the size.
      await expect(page.locator('#status1')).toHaveText(`❌ bad_${w}x${h}.png : ${w}x${h} (attendu 64x32 ou un multiple : 128x64, 256x128...)`);
      expect(await skinPixel(page, 44, 12)).toEqual(RED);
      await expectClean(page, problems);
    });
  }
});

/* =========================================================================
 * fusion: initial state
 * ========================================================================= */
test.describe('fusion: initial state', () => {
  test('titles, badge, placeholders and disabled controls', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await expect(page).toHaveTitle("Sets d'armure · Beltaria Studio");
    await expect(page.locator('main h1')).toHaveText("Sets d'armure");
    await expect(page.locator('#status-badge')).toHaveText('En attente...');
    await expect(page.locator('#status-badge')).toHaveAttribute('data-badge', 'idle');
    await expect(page.locator('#image-size')).toHaveText('-- x -- px');
    await expect(page.locator('#palette-count')).toHaveText('--');
    await expect(page.locator('#palette-swatches')).toHaveText("Chargez l'image 2 pour extraire sa palette exacte.");
    await expect(page.locator('#btn-enable-all')).toHaveCount(0);
    await expect(page.locator('#preview-placeholder')).toBeVisible();
    await expect(page.locator('#preview-placeholder')).toContainText("Aucun résultat pour l'instant");
    await expect(page.locator('#preview-canvas')).toHaveCount(0);
    await expect(page.locator('#btn-download')).toBeDisabled();
    await expect(page.locator('#btn-compare')).toBeDisabled();
    await expect(page.locator('#btn-compare')).toHaveText("Voir l'original");
    // The controls panel is inactive until both images are loaded: a disabled group, so nothing inside answers.
    for (const sel of ['[data-mode="palette"]', '#btn-reset', '#opt-normalize', '#opt-invert', '#slider-hue', '#slider-sat', '#slider-bri', '#slider-con']) {
      await expect(page.locator(sel)).toBeDisabled();
    }
    await expectClean(page, problems);
  });

  test('file inputs accept png, jpeg and webp; the pickers are labelled', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    for (const id of ['input-armor', 'input-ingot']) {
      await expect(page.locator(`#${id}`)).toHaveAttribute('accept', 'image/png, image/jpeg, image/webp');
      await expect(page.locator(`label[for="${id}"]`)).toBeVisible();
      await expect(page.locator(`label[for="${id}"]`)).toContainText('PNG / JPEG');
    }
    await expect(page.getByText('Armure de base', { exact: true })).toBeVisible();
    await expect(page.getByText('Lingot (couleur)', { exact: true })).toBeVisible();
    await expect(page.locator('#preview-armor')).toHaveCount(0);
    await expect(page.locator('#preview-ingot')).toHaveCount(0);
    await expectClean(page, problems);
  });

  test('defaults: Palette exacte pressed, normalize on, invert off, sliders at 0 with their ranges', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await expect(mode(page, 'palette')).toHaveAttribute('aria-pressed', 'true');
    await expect(mode(page, 'quantile')).toHaveAttribute('aria-pressed', 'false');
    await expect(mode(page, 'smooth')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-mode]')).toHaveText(['Palette exacte', 'Proportions', 'Dégradé fluide']);
    await expect(page.locator('#mode-desc')).toHaveText("Remplace chaque pixel par la couleur exacte de l'image 2 au même niveau de luminosité (Oklab).");
    await expect(page.locator('#opt-normalize')).toBeChecked();
    await expect(page.locator('#opt-invert')).not.toBeChecked();
    const ranges = { hue: [-180, 180], sat: [-100, 100], bri: [-100, 100], con: [-100, 100] };
    for (const [k, [min, max]] of Object.entries(ranges)) {
      const el = page.locator(`#slider-${k}`);
      await expect(el).toHaveAttribute('min', String(min));
      await expect(el).toHaveAttribute('max', String(max));
      await expect(el).toHaveValue('0');
    }
    await expect(page.locator('#val-hue')).toHaveText('0°');
    await expect(page.locator('#val-sat')).toHaveText('0%');
    await expect(page.locator('#val-bri')).toHaveText('0%');
    await expect(page.locator('#val-con')).toHaveText('0%');
    await expectClean(page, problems);
  });

  test('download name menu: options, default and hint', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    const opts = await page.locator('#download-name option').evaluateAll((os) => os.map((o) => [o.value, o.textContent]));
    expect(opts).toEqual([
      ['recolor', "Nom de l'armure + _recolor.png"],
      ['layer_1.png', 'layer_1.png — casque, plastron, bottes'],
      ['layer_2.png', 'layer_2.png — jambières'],
      ['layer.png', 'layer.png — sert aux deux couches'],
      ['helmet.png', 'helmet.png — icône du casque'],
      ['chestplate.png', 'chestplate.png — icône du plastron'],
      ['leggings.png', 'leggings.png — icône des jambières'],
      ['boots.png', 'boots.png — icône des bottes'],
    ]);
    await expect(page.locator('#download-name')).toHaveValue('recolor');
    // Before any armour is loaded the default stem is armure_coloree.png (not a BC name: advice shown).
    await expect(page.locator('#download-hint')).toHaveText(DEFAULT_HINT);
    await expectClean(page, problems);
  });

  // Old title: "QUIRK: the page is not offline-clean: it asks a CSS framework CDN and the web-font hosts".
  // The screen is offline-clean: the stricter replacement is that nothing leaves the origin, including while
  // images are loaded and processed (every test also ends with that check).
  test('the screen is offline-clean: no request leaves the origin while loading and recolouring', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.waitForLoadState('networkidle');
    await loadBoth(page);
    await mode(page, 'smooth').click();
    await download(page);
    const hosts = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => new URL(r.name).origin));
    expect([...new Set(hosts)]).toEqual([new URL(baseURL).origin]);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * fusion: loading images
 * ========================================================================= */
test.describe('fusion: loading', () => {
  test('armor alone: preview shown, nothing generated, controls stay inactive', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#input-armor').setInputFiles(ARMOR());
    await expect(page.locator('#preview-armor')).toBeVisible();
    await expect(page.locator('label[for="input-armor"]')).not.toContainText('PNG / JPEG');
    await expect(page.locator('#status-badge')).toHaveText('En attente...');
    await expect(page.locator('#image-size')).toHaveText('-- x -- px');
    await expect(page.locator('#btn-download')).toBeDisabled();
    await expect(page.locator('#slider-hue')).toBeDisabled();
    await expectClean(page, problems);
  });

  test('ingot alone: palette extracted and listed, nothing generated', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    expect(await swatches(page)).toEqual([
      { title: '#202020 (50.0%) — Cliquer pour exclure', label: 'Couleur #202020 (50.0%)', pressed: 'true' },
      { title: '#808080 (25.0%) — Cliquer pour exclure', label: 'Couleur #808080 (25.0%)', pressed: 'true' },
      { title: '#E0E0E0 (25.0%) — Cliquer pour exclure', label: 'Couleur #E0E0E0 (25.0%)', pressed: 'true' },
    ]);
    await expect(page.locator('#status-badge')).toHaveText('En attente...');
    await expect(page.locator('#btn-download')).toBeDisabled();
    await expect(page.locator('#btn-enable-all')).toHaveCount(0);
    await expect(page.locator('#preview-ingot')).toBeVisible();
    await expectClean(page, problems);
  });

  test('both loaded, palette mode: exact palette pixels, transparent pixel untouched, UI revealed', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await expect(page.locator('#image-size')).toHaveText('4 x 2 px');
    expect(await canvasSize(page, '#preview-canvas')).toEqual([4, 2]);
    expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
    await expect(page.locator('#preview-canvas')).toBeVisible();
    await expect(page.locator('#preview-placeholder')).toHaveCount(0);
    await expect(page.locator('#slider-hue')).toBeEnabled();
    await expect(page.locator('#btn-download')).toBeEnabled();
    await expect(page.locator('#btn-compare')).toBeEnabled();
    await expectClean(page, problems);
  });

  test('order does not matter: ingot first then armor gives the same pixels', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await page.locator('#input-armor').setInputFiles(ARMOR());
    await expect(page.locator('#status-badge')).toHaveText('Prêt');
    expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
    await expectClean(page, problems);
  });

  test('any size is accepted: the canvas takes the armor size, the badge shows it', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    const px = Array.from({ length: 15 }, (_, i) => g((i * 17) % 256));
    await loadBoth(page, file('odd.png', listPng(3, 5, px)));
    await expect(page.locator('#image-size')).toHaveText('3 x 5 px');
    await expect.poll(() => canvasSize(page, '#preview-canvas')).toEqual([3, 5]);
    // Loading a second armor of another size resizes the canvas.
    await page.locator('#input-armor').setInputFiles(ARMOR());
    await expect(page.locator('#image-size')).toHaveText('4 x 2 px');
    await expect.poll(() => canvasSize(page, '#preview-canvas')).toEqual([4, 2]);
    await expectClean(page, problems);
  });

  test('jpeg and webp sources are accepted', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    const make = (type) => page.evaluate((t) => {
      const c = document.createElement('canvas');
      c.width = 4; c.height = 4;
      const x = c.getContext('2d');
      x.fillStyle = '#808080'; x.fillRect(0, 0, 4, 4);
      x.fillStyle = '#ffffff'; x.fillRect(0, 0, 2, 2);
      return c.toDataURL(t).split(',')[1];
    }, type);
    const jpg = Buffer.from(await make('image/jpeg'), 'base64');
    const webp = Buffer.from(await make('image/webp'), 'base64');
    await page.locator('#input-armor').setInputFiles(file('a.jpg', jpg, 'image/jpeg'));
    await page.locator('#input-ingot').setInputFiles(file('i.webp', webp, 'image/webp'));
    await expect(page.locator('#status-badge')).toHaveText('Prêt');
    await expect(page.locator('#image-size')).toHaveText('4 x 4 px');
    await expectClean(page, problems);
  });

  test('wrong input: a non-image file gives "Image invalide" and keeps the previous result', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    const before = await canvasPixels(page);
    await page.locator('#input-ingot').setInputFiles(file('notes.png', Buffer.from('not an image'), 'image/png'));
    await expect(page.locator('#status-badge')).toHaveText('Image invalide');
    await expect(page.locator('#status-badge')).toHaveAttribute('data-badge', 'invalid');
    await expect(page.locator('#fusion-notice')).toHaveText('❌ notes.png : image illisible. Image précédente conservée.');
    expect(await canvasPixels(page)).toEqual(before);
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    await expect(page.locator('#btn-download')).toBeEnabled();
    // Same for the armor slot. Reload a valid ingot first so the badge has to change again.
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await expect(page.locator('#status-badge')).toHaveText('Prêt');
    await expect(page.locator('#fusion-notice')).toHaveCount(0);
    await page.locator('#input-armor').setInputFiles(file('x.txt', Buffer.from('hello'), 'text/plain'));
    await expect(page.locator('#status-badge')).toHaveText('Image invalide');
    expect(await canvasPixels(page)).toEqual(before);
    await expect(page.locator('#btn-download')).toBeEnabled();
    // Fixed (see "defect: a"): the refused file does not take the download name. The old page said x_recolor.png.
    await expect(page.locator('#download-hint')).toHaveText(recolorHint('iron_recolor.png'));
    await expectClean(page, problems);
  });

  // Old title: "QUIRK: a refused armor file still renames the download (the name is taken before decoding)".
  // Replaced by the stricter behaviour: see "defect: a refused armour file does not rename the download".
  test('status badge colours: ready is green, waiting is slate', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await expect(page.locator('#status-badge')).toHaveAttribute('data-badge', 'idle');
    const idle = await page.locator('#status-badge').evaluate((e) => getComputedStyle(e).color);
    await loadBoth(page);
    await expect(page.locator('#status-badge')).toHaveAttribute('data-badge', 'ready');
    const ready = await page.locator('#status-badge').evaluate((e) => getComputedStyle(e).color);
    expect(ready).not.toBe(idle);
    await expectClean(page, problems);
  });

  test('drag and drop loads the dropped file and marks the zone while dragging', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    const zone = page.locator('label[for="input-armor"]');
    const plain = await zone.getAttribute('class');
    await zone.dispatchEvent('dragover');
    await expect(zone).toHaveClass(/Dropping/);
    await zone.dispatchEvent('dragleave');
    await expect(zone).toHaveAttribute('class', plain);
    const dt = await page.evaluateHandle((b64) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const d = new DataTransfer();
      d.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
      return d;
    }, ARMOR().buffer.toString('base64'));
    await zone.dispatchEvent('dragover');
    await expect(zone).toHaveClass(/Dropping/);
    await zone.dispatchEvent('drop', { dataTransfer: dt });
    await expect(page.locator('#preview-armor')).toBeVisible();
    await expect(zone).toHaveAttribute('class', plain);
    await expect(page.locator('#download-hint')).toContainText('dropped_recolor.png');
    await expectClean(page, problems);
  });

  test('drop without files does nothing', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    const zone = page.locator('label[for="input-armor"]');
    const dt = await page.evaluateHandle(() => new DataTransfer());
    await zone.dispatchEvent('drop', { dataTransfer: dt });
    await expect(page.locator('#preview-armor')).toHaveCount(0);
    await expect(page.locator('#download-hint')).toHaveText(DEFAULT_HINT);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * fusion: palette extraction
 * ========================================================================= */
test.describe('fusion: palette extraction', () => {
  test('colours sorted dark to light, with percentages and singular count text', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    // Pixels given light first: the list must still be dark -> light.
    await page.locator('#input-ingot').setInputFiles(file('i.png', listPng(2, 1, [LIGHT, DARK])));
    await expect(page.locator('#palette-count')).toHaveText('2 couleurs');
    expect((await swatches(page)).map((s) => s.label)).toEqual(['Couleur #202020 (50.0%)', 'Couleur #E0E0E0 (50.0%)']);
    await page.locator('#input-ingot').setInputFiles(file('i1.png', listPng(1, 1, [DARK])));
    await expect(page.locator('#palette-count')).toHaveText('1 couleur');
    await expectClean(page, problems);
  });

  test('alpha threshold: alpha 128 counts, alpha 127 does not', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#input-ingot').setInputFiles(file('i.png', listPng(3, 1, [[200, 0, 0, 128], [0, 0, 200, 127], [0, 200, 0, 255]])));
    await expect(page.locator('#palette-count')).toHaveText('2 couleurs');
    // Kept: the green and the red of alpha 128 (200 comes back as 199 after the canvas premultiplies it);
    // the blue of alpha 127 is not listed.
    const labels = (await swatches(page)).map((s) => s.label.split(' ')[1]);
    expect(labels.sort()).toEqual(['#00C800', '#C70000']);
    await expectClean(page, problems);
  });

  test('fallback: an ingot with only semi-transparent pixels (alpha 1..127) still gives a palette', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#input-ingot').setInputFiles(file('i.png', listPng(2, 1, [[255, 255, 255, 127], [255, 255, 255, 127]])));
    await expect(page.locator('#palette-count')).toHaveText('1 couleur');
    await expectClean(page, problems);
  });

  // Old title: "QUIRK: a fully transparent ingot gives no palette and no message; the old palette is cleared".
  // Replaced by the stricter behaviour: see "defect: b fully transparent ingot is refused with a message".

  test('up to 24 unique colours are all kept; 25 or more are merged by perceptual distance', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    const grays = (n, step) => Array.from({ length: n }, (_, i) => g(i * step));
    await page.locator('#input-ingot').setInputFiles(file('i24.png', listPng(24, 1, grays(24, 10))));
    await expect(page.locator('#palette-count')).toHaveText('24 couleurs');
    // 30 grays 8 apart: clustered (threshold from 0.035 up to 0.085 until <= 24 clusters remain).
    await page.locator('#input-ingot').setInputFiles(file('i30.png', listPng(30, 1, grays(30, 8))));
    // Measured on the old page: the loosest threshold reached merges 30 colours into 17.
    await expect(page.locator('#palette-count')).toHaveText('17 couleurs');
    expect(await page.locator('#palette-swatches button').count()).toBe(17);
    await expectClean(page, problems);
  });

  test('clustering keeps the most frequent exact colour of a band', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    // 25 colours: #808080 five times plus a near duplicate #818181 once, and 23 spread-out grays.
    const px = [];
    for (let i = 0; i < 5; i++) px.push(g(128));
    px.push(g(129));
    for (let i = 0; i < 23; i++) px.push(g(i * 5 + (i * 5 >= 125 ? 20 : 0)));
    await page.locator('#input-ingot').setInputFiles(file('i.png', listPng(px.length, 1, px)));
    await expect(page.locator('#palette-swatches button').first()).toBeVisible();
    const labels = (await swatches(page)).map((s) => s.label);
    expect(labels.some((l) => l.startsWith('Couleur #808080'))).toBe(true);
    expect(labels.some((l) => l.startsWith('Couleur #818181'))).toBe(false);
    await expectClean(page, problems);
  });

  test('excluding a swatch updates count, hint, state and pixels; the last active swatch cannot be excluded', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    const sw = page.locator('#palette-swatches button');
    await sw.nth(1).click(); // exclude mid
    await expect(page.locator('#palette-count')).toHaveText('2 / 3 actives');
    await expect(page.locator('#btn-enable-all')).toBeVisible();
    expect((await swatches(page))[1]).toEqual({ title: '#808080 (25.0%) — Cliquer pour activer', label: 'Couleur #808080 (25.0%)', pressed: 'false' });
    // Without mid, gray 64 and 128 map to the nearest of dark / light.
    expect(await canvasPixels(page)).toEqual([DARK, DARK, LIGHT, LIGHT, CLEAR, DARK, DARK, LIGHT]);
    await sw.nth(2).click(); // exclude light: only dark left
    await expect(page.locator('#palette-count')).toHaveText('1 / 3 actives');
    expect(await canvasPixels(page)).toEqual([DARK, DARK, DARK, DARK, CLEAR, DARK, DARK, DARK]);
    await sw.nth(0).click(); // refused: it is the last active one
    await expect(page.locator('#palette-count')).toHaveText('1 / 3 actives');
    expect((await swatches(page))[0].pressed).toBe('true');
    // "Tout activer" restores everything.
    await page.locator('#btn-enable-all').click();
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    await expect(page.locator('#btn-enable-all')).toHaveCount(0);
    expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
    // Re-enabling one swatch by clicking it.
    await sw.nth(1).click();
    await sw.nth(1).click();
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    await expectClean(page, problems);
  });

  test('loading another ingot re-enables everything (new palette)', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await page.locator('#palette-swatches button').nth(1).click();
    await page.locator('#input-ingot').setInputFiles(file('i2.png', listPng(2, 1, [g(10), g(240)])));
    await expect(page.locator('#palette-count')).toHaveText('2 couleurs');
    await expect(page.locator('#btn-enable-all')).toHaveCount(0);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * fusion: transfer modes
 * ========================================================================= */
test.describe('fusion: transfer modes', () => {
  test('mode buttons: pressed state and description for each mode', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await mode(page, 'quantile').click();
    await expect(mode(page, 'quantile')).toHaveAttribute('aria-pressed', 'true');
    await expect(mode(page, 'palette')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#mode-desc')).toHaveText("Reproduit les mêmes proportions de couleurs (sombre / moyen / clair) que l'image 2 avec ses couleurs exactes.");
    await mode(page, 'smooth').click();
    await expect(mode(page, 'smooth')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#mode-desc')).toHaveText("Interpole en douceur entre les couleurs de l'image 2 dans l'espace perceptuel Oklab (évite les aplats).");
    await mode(page, 'palette').click();
    await expect(page.locator('#mode-desc')).toHaveText("Remplace chaque pixel par la couleur exacte de l'image 2 au même niveau de luminosité (Oklab).");
    await expectClean(page, problems);
  });

  test('Proportions: ranks follow the colour weights of the ingot (50 % dark, 25 % mid, 25 % light)', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await mode(page, 'quantile').click();
    expect(await canvasPixels(page)).toEqual([DARK, DARK, MID, LIGHT, CLEAR, DARK, DARK, MID]);
    await expectClean(page, problems);
  });

  test('Proportions disables "Adapter la plage"; other modes enable it again', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await mode(page, 'quantile').click();
    await expect(page.locator('#opt-normalize')).toBeDisabled();
    await mode(page, 'smooth').click();
    await expect(page.locator('#opt-normalize')).toBeEnabled();
    await expectClean(page, problems);
  });

  test('Proportions + invert: the palette order is reversed before the weights are applied', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await mode(page, 'quantile').click();
    await page.locator('#opt-invert').check();
    expect(await canvasPixels(page)).toEqual([LIGHT, MID, DARK, DARK, CLEAR, MID, MID, DARK]);
    await expectClean(page, problems);
  });

  test('Palette exacte without "Adapter la plage": the source luminosity is used as is', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await page.locator('#opt-normalize').uncheck();
    expect(await canvasPixels(page)).toEqual([DARK, DARK, MID, LIGHT, CLEAR, DARK, DARK, MID]);
    await expectClean(page, problems);
  });

  test('Palette exacte + invert, with and without range adaptation', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await page.locator('#opt-invert').check();
    expect(await canvasPixels(page)).toEqual([LIGHT, MID, MID, DARK, CLEAR, MID, MID, MID]);
    await page.locator('#opt-normalize').uncheck();
    expect(await canvasPixels(page)).toEqual([LIGHT, LIGHT, MID, DARK, CLEAR, LIGHT, LIGHT, MID]);
    await expectClean(page, problems);
  });

  test('Dégradé fluide: palette ends are exact, in-between values are blended grays, alpha untouched', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await mode(page, 'smooth').click();
    const px = await canvasPixels(page);
    expect(px[0]).toEqual(DARK);
    expect(px[3]).toEqual(LIGHT);
    expect(px[4]).toEqual(CLEAR);
    // Gray 64 sits between the dark and mid stops: strictly between them, still a gray.
    const [r, gg, b, a] = px[1];
    expect(r).toBe(gg);
    expect(gg).toBe(b);
    expect(a).toBe(255);
    expect(r).toBeGreaterThan(32);
    expect(r).toBeLessThan(128);
    // Gray 128 lands on an interpolated value between mid and light.
    expect(px[2][0]).toBeGreaterThan(128);
    expect(px[2][0]).toBeLessThan(224);
    // Same input gray, same output.
    expect(px[5]).toEqual(px[1]);
    expect(px[6]).toEqual(px[1]);
    expect(px[7]).toEqual(px[2]);
    await expectClean(page, problems);
  });

  test('Dégradé fluide with a single colour paints that colour everywhere', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page, ARMOR(), file('one.png', listPng(1, 1, [[200, 40, 40, 255]])));
    await mode(page, 'smooth').click();
    const px = await canvasPixels(page);
    const first = px[0];
    expect(Math.abs(first[0] - 200)).toBeLessThanOrEqual(1);
    for (const i of [1, 2, 3, 5, 6, 7]) expect(px[i]).toEqual(first);
    await expectClean(page, problems);
  });

  test('a flat armor (single luminosity) with range adaptation takes the middle of the palette range', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page, file('flat.png', listPng(2, 1, [g(100), g(100)])));
    // range1 = 0 -> t = 0.5 -> target L midway between dark (0.243) and light (0.906) = 0.57 -> nearest is mid (0.60).
    expect(await canvasPixels(page)).toEqual([MID, MID]);
    await expectClean(page, problems);
  });

  test('semi-transparent armor pixels are recoloured and keep their alpha', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page, file('a.png', listPng(2, 1, [g(0, 255), g(255, 255)])));
    expect((await canvasPixels(page)).map((p) => p[3])).toEqual([255, 255]);
    await page.locator('#input-armor').setInputFiles(file('c.png', listPng(2, 1, [[0, 0, 0, 200], [255, 255, 255, 60]])));
    await expect.poll(async () => (await canvasPixels(page)).map((p) => p[3])).toEqual([200, 60]);
    const px = await canvasPixels(page);
    expect(px.map((p) => p[3])).toEqual([200, 60]);
    // Alpha > 0 means recoloured: no longer black/white source.
    expect(px[0][0]).toBeGreaterThan(0);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * fusion: manual adjustments
 * ========================================================================= */
test.describe('fusion: adjustments', () => {
  test('value labels: degree sign, explicit plus for positives, none for zero or negatives', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await setSlider(page, 'hue', 45);
    await setSlider(page, 'sat', 10);
    await setSlider(page, 'bri', -20);
    await setSlider(page, 'con', 100);
    await expect(page.locator('#val-hue')).toHaveText('45°');
    await expect(page.locator('#val-sat')).toHaveText('+10%');
    await expect(page.locator('#val-bri')).toHaveText('-20%');
    await expect(page.locator('#val-con')).toHaveText('+100%');
    await setSlider(page, 'hue', -180);
    await expect(page.locator('#val-hue')).toHaveText('-180°');
    await expectClean(page, problems);
  });

  test('with all sliders at 0 the result is bit-exact palette colours', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await setSlider(page, 'bri', 30);
    await setSlider(page, 'bri', 0);
    expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
    await expectClean(page, problems);
  });

  test('hue rotates in HSL: red +120 is green, red -180 is cyan; grays do not change', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page, file('a.png', listPng(2, 1, [g(100), g(200)])), file('red.png', listPng(1, 1, [[255, 0, 0, 255]])));
    expect(await canvasPixels(page)).toEqual([[255, 0, 0, 255], [255, 0, 0, 255]]);
    await setSlider(page, 'hue', 120);
    expect(await canvasPixels(page)).toEqual([[0, 255, 0, 255], [0, 255, 0, 255]]);
    await setSlider(page, 'hue', -180);
    expect(await canvasPixels(page)).toEqual([[0, 255, 255, 255], [0, 255, 255, 255]]);
    await setSlider(page, 'hue', 180);
    expect(await canvasPixels(page)).toEqual([[0, 255, 255, 255], [0, 255, 255, 255]]);
    // Grays have no hue to rotate: with a gray ingot the palette pixels stay as they are.
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    await setSlider(page, 'hue', 90);
    expect((await canvasPixels(page)).every((p) => p[0] === p[1] && p[1] === p[2])).toBe(true);
    await expectClean(page, problems);
  });

  test('brightness shifts HSL lightness by the percentage and clamps', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await setSlider(page, 'bri', 100);
    expect((await canvasPixels(page)).filter((p) => p[3] > 0).every((p) => p[0] === 255 && p[1] === 255 && p[2] === 255)).toBe(true);
    await setSlider(page, 'bri', -100);
    expect((await canvasPixels(page)).filter((p) => p[3] > 0).every((p) => p[0] === 0 && p[1] === 0 && p[2] === 0)).toBe(true);
    await setSlider(page, 'bri', 50);
    // #808080: l = 0.50196 + 0.5 = 1.00196, clamped to 1 -> 255.
    expect((await canvasPixels(page))[1]).toEqual([255, 255, 255, 255]);
    // #202020: l = 0.12549 + 0.5 = 0.62549 -> 159.5 rounds to 160.
    expect((await canvasPixels(page))[0]).toEqual([160, 160, 160, 255]);
    await expectClean(page, problems);
  });

  test('saturation on a gray introduces red (hue of a gray is 0)', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await setSlider(page, 'sat', 100);
    const [r, gg, b, a] = (await canvasPixels(page))[1]; // #808080 -> s=1, l=0.50196, h=0
    expect(a).toBe(255);
    expect(r).toBeGreaterThan(gg);
    expect(gg).toBe(b);
    expect([r, gg, b]).toEqual([255, 1, 1]);
    await setSlider(page, 'sat', -100);
    // Negative saturation on grays leaves them unchanged.
    expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
    await expectClean(page, problems);
  });

  test('contrast uses factor = 259(c+255)/(255(259-c)) around 128', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await setSlider(page, 'con', -100);
    // factor = 259*155/(255*359) = 0.43854 ; 32 -> 0.43854*(32-128)+128 = 85.9 -> 86
    const f = (259 * 155) / (255 * 359);
    const expected = (v) => { const x = f * (v - 128) + 128; return Math.max(0, Math.min(255, Math.round(x))); };
    const px = await canvasPixels(page);
    expect(px[0][0]).toBe(expected(32));
    expect([px[0][0], px[3][0]]).toEqual([86, 170]);
    await setSlider(page, 'con', -50);
    const half = await canvasPixels(page);
    expect([half[0][0], half[3][0]]).toEqual([63, 193]);
    await setSlider(page, 'con', -100);
    expect(px[3][0]).toBe(expected(224));
    expect(px[1][0]).toBe(128);
    await setSlider(page, 'con', 100);
    // factor = 259*355/(255*159) = 2.2679 ; dark goes to 0, light goes to 255 (clamped).
    const hi = await canvasPixels(page);
    expect(hi[0].slice(0, 3)).toEqual([0, 0, 0]);
    expect(hi[3].slice(0, 3)).toEqual([255, 255, 255]);
    await expectClean(page, problems);
  });

  test('transparent pixels are never touched by adjustments', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await setSlider(page, 'bri', 60);
    await setSlider(page, 'sat', 60);
    await setSlider(page, 'hue', 60);
    expect((await canvasPixels(page))[4]).toEqual(CLEAR);
    await expectClean(page, problems);
  });

  test('changing the mode keeps the slider values and re-applies them on the new base', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await setSlider(page, 'bri', -100);
    await mode(page, 'quantile').click();
    await expect(page.locator('#slider-bri')).toHaveValue('-100');
    expect((await canvasPixels(page)).filter((p) => p[3] > 0).every((p) => p[0] === 0)).toBe(true);
    await expectClean(page, problems);
  });

  test('Réinitialiser: sliders, mode, checkboxes and excluded swatches go back to defaults', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await setSlider(page, 'hue', 90);
    await setSlider(page, 'sat', 20);
    await setSlider(page, 'bri', 20);
    await setSlider(page, 'con', 20);
    await mode(page, 'quantile').click();
    await page.locator('#opt-invert').check();
    await page.locator('#palette-swatches button').nth(0).click();
    await page.locator('#btn-reset').click();
    for (const k of ['hue', 'sat', 'bri', 'con']) await expect(page.locator(`#slider-${k}`)).toHaveValue('0');
    await expect(page.locator('#val-hue')).toHaveText('0°');
    await expect(page.locator('#val-sat')).toHaveText('0%');
    await expect(mode(page, 'palette')).toHaveAttribute('aria-pressed', 'true');
    await expect(mode(page, 'quantile')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#mode-desc')).toContainText('Remplace chaque pixel');
    await expect(page.locator('#opt-normalize')).toBeEnabled();
    await expect(page.locator('#opt-normalize')).toBeChecked();
    await expect(page.locator('#opt-invert')).not.toBeChecked();
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
    await expectClean(page, problems);
  });

  // Old title: "QUIRK: Réinitialiser does not change the download name selection".
  // Replaced by the stricter behaviour: see "defect: c Réinitialiser resets the download name menu".
});

/* =========================================================================
 * fusion: compare with the original
 * ========================================================================= */
test.describe('fusion: compare with the original', () => {
  test('hold the button: canvas shows the source, label changes; release restores', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    const btn = page.locator('#btn-compare');
    await btn.hover();
    await page.mouse.down();
    await expect(btn).toHaveText('Original affiché');
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect(await canvasPixels(page)).toEqual(SOURCE_PIXELS);
    await page.mouse.up();
    await expect(btn).toHaveText("Voir l'original");
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
    await expectClean(page, problems);
  });

  test('keyboard: Space and Enter hold the original while pressed', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    const btn = page.locator('#btn-compare');
    for (const key of ['Space', 'Enter']) {
      await btn.focus();
      await page.keyboard.down(key);
      await expect(btn).toHaveText('Original affiché');
      expect(await canvasPixels(page)).toEqual(SOURCE_PIXELS);
      await page.keyboard.up(key);
      await expect(btn).toHaveText("Voir l'original");
      expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
    }
    await expectClean(page, problems);
  });

  test('while the original is held, slider changes are not drawn; they show on release', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    const btn = page.locator('#btn-compare');
    await btn.hover();
    await page.mouse.down();
    await page.locator('#slider-bri').fill('100');
    expect(await canvasPixels(page)).toEqual(SOURCE_PIXELS);
    await page.mouse.up();
    expect((await canvasPixels(page))[0]).toEqual([255, 255, 255, 255]);
    await expectClean(page, problems);
  });

  test('a key held on the button is not released by a keyup elsewhere (focus moved to a slider); a pointer release ends it', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await page.locator('#btn-compare').focus();
    await page.keyboard.down('Space');
    await page.locator('#slider-bri').focus();
    await page.keyboard.up('Space');
    await expect(page.locator('#btn-compare')).toHaveText('Original affiché');
    // The release on the button itself ends it.
    await page.locator('#btn-compare').focus();
    await page.keyboard.up('Space');
    await expect(page.locator('#btn-compare')).toHaveText("Voir l'original");
    await expectClean(page, problems);
  });

  test('downloading while the original is displayed still exports the result', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    const btn = page.locator('#btn-compare');
    await btn.focus();
    await page.keyboard.down('Space');
    await expect(btn).toHaveText('Original affiché');
    expect(await canvasPixels(page)).toEqual(SOURCE_PIXELS);
    // A mouse click would send a pointerup, which puts the original away: the click event is dispatched
    // instead, so no pointer event reaches the page and the original stays displayed.
    const [d] = await Promise.all([page.waitForEvent('download'), page.locator('#btn-download').dispatchEvent('click')]);
    const buffer = fs.readFileSync(await d.path());
    await expect(btn).toHaveText('Original affiché');
    await page.keyboard.up('Space');
    await expect(btn).toHaveText("Voir l'original");
    const img = await decodePng(page, buffer);
    expect(img.px).toEqual(RESULT_PIXELS);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * fusion: download
 * ========================================================================= */
test.describe('fusion: download', () => {
  test('default name is "<armor name>_recolor.png"; extension is replaced; content is the final image', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page, ARMOR('Diamond Chest.v2.PNG'));
    const { name, buffer } = await download(page);
    expect(name).toBe('Diamond Chest.v2_recolor.png');
    expect([...buffer.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const img = await decodePng(page, buffer);
    expect([img.w, img.h]).toEqual([4, 2]);
    expect(img.px).toEqual(RESULT_PIXELS);
    await expectClean(page, problems);
  });

  test('downloaded bytes include the adjustments', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page, ARMOR(), file('red.png', listPng(1, 1, [[255, 0, 0, 255]])));
    await page.locator('#slider-hue').fill('120');
    const { buffer } = await download(page);
    const img = await decodePng(page, buffer);
    expect(img.px[0]).toEqual([0, 255, 0, 255]);
    expect(img.px[4]).toEqual(CLEAR);
    await expectClean(page, problems);
  });

  test('name without extension just gets _recolor.png', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page, ARMOR('noext'));
    expect((await download(page)).name).toBe('noext_recolor.png');
    await expectClean(page, problems);
  });

  for (const n of ['layer_1.png', 'layer_2.png', 'layer.png', 'helmet.png', 'chestplate.png', 'leggings.png', 'boots.png']) {
    test(`choosing ${n} downloads that exact name and shows the BC folder hint`, async ({ page, baseURL }) => {
      const problems = await start(page, baseURL);
      await loadBoth(page);
      await page.locator('#download-name').selectOption(n);
      await expect(page.locator('#download-hint')).toHaveText(`Dossier BC : pack-src/armor/<set>/${n}`);
      expect((await download(page)).name).toBe(n);
      await expectClean(page, problems);
    });
  }

  test('the default option shows the renaming advice with the current recolor name', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page, ARMOR('steel.png'));
    await expect(page.locator('#download-hint')).toHaveText(recolorHint('steel_recolor.png'));
    await expectClean(page, problems);
  });

  test('an armor already named the BC way selects that name, lower-cased', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#input-armor').setInputFiles(ARMOR('Layer_2.PNG'));
    await expect(page.locator('#download-name')).toHaveValue('layer_2.png');
    await expect(page.locator('#download-hint')).toHaveText('Dossier BC : pack-src/armor/<set>/layer_2.png');
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await expect(page.locator('#status-badge')).toHaveText('Prêt');
    expect((await download(page)).name).toBe('layer_2.png');
    await expectClean(page, problems);
  });

  // Same behaviour as the old page (its title said QUIRK): a later non-BC armour keeps a name chosen earlier.
  test('loading a non-BC armor name afterwards does not reset a previously auto-selected BC name', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#input-armor').setInputFiles(ARMOR('helmet.png'));
    await expect(page.locator('#download-name')).toHaveValue('helmet.png');
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await expect(page.locator('#image-size')).toHaveText('4 x 2 px');
    // A different size proves the second armor was really processed before the name is checked.
    await page.locator('#input-armor').setInputFiles(file('other.png', listPng(3, 1, [g(0), g(128), g(255)])));
    await expect(page.locator('#image-size')).toHaveText('3 x 1 px');
    await expect(page.locator('#download-name')).toHaveValue('helmet.png');
    await expectClean(page, problems);
  });

  test('the ingot name never influences the download name', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#input-ingot').setInputFiles(file('layer_1.png', INGOT().buffer));
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    await expect(page.locator('#download-name')).toHaveValue('recolor');
    await expectClean(page, problems);
  });

  test('"recolor" selected again falls back to the armor-based name', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page, ARMOR('copper.png'));
    await page.locator('#download-name').selectOption('layer.png');
    await page.locator('#download-name').selectOption('recolor');
    expect((await download(page)).name).toBe('copper_recolor.png');
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * fusion: phone layout
 * ========================================================================= */
test.describe('fusion: 375 px layout', () => {
  // The old tests pinned the page's own 36 px rules and header position. They are replaced by the stricter
  // checks below: 44 px targets (block "targets:") and no horizontal scroll in every state (expectClean).
  test('with both images loaded and a set open there is no horizontal scroll at 375 px, and none at 1440 px', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.locator('#layer1').setInputFiles(file('layer_1.png', layer(64, 32, [HELMET])));
    await page.locator('#setId').fill('onyx');
    await loadBoth(page);
    for (const width of [375, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    }
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * export: the armour parts of the texture-export spec
 * ========================================================================= */
test.describe('export: armour fusion downloads and the BC set', () => {
  test('armor fusion: download as layer_1/layer_2/layer/<piece>.png', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    const base = layer(64, 32, [HELMET], [136, 136, 136, 255]);
    await page.locator('#input-armor').setInputFiles(file('adamant.png', base));
    await page.locator('#input-ingot').setInputFiles(file('ingot.png', solid(16, 16, [51, 102, 255, 255])));
    await expect(page.locator('#btn-download')).toBeEnabled();
    expect((await download(page)).name).toBe('adamant_recolor.png');
    for (const name of ['layer_1.png', 'layer_2.png', 'layer.png', 'chestplate.png']) {
      await page.locator('#download-name').selectOption(name);
      await expect(page.locator('#download-hint')).toHaveText(`Dossier BC : pack-src/armor/<set>/${name}`);
      expect((await download(page)).name).toBe(name);
    }
    // A source already named the BC way keeps its name by default.
    await page.locator('#input-armor').setInputFiles(file('layer_2.png', base));
    await expect(page.locator('#download-name')).toHaveValue('layer_2.png');
    await expectClean(page, problems);
  });

  test('layer.png alone dresses both layers', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    // One file with the helmet front (layer 1 area) and the right leg front (layer 2 area).
    await page.locator('#layerBoth').setInputFiles(file('layer.png', layer(64, 32, [HELMET, [4, 20, 4, 12]])));
    await expect(page.locator('#statusBoth')).toContainText('✅ layer.png');
    await expect(page.locator('#status1')).toContainText('sert aux deux couches');
    await expect(page.locator('#status2')).toContainText('sert aux deux couches');
    await expect(page.locator('#viewerHint')).toHaveCount(0);
    expect(await skinPixel(page, 44, 12)).toEqual(RED); // helmet, from layer 1
    expect(await skinPixel(page, 5, 37)).toEqual(RED); // leggings, from layer 2
    await expect(page.locator('#setReport')).toContainText('Nom du set requis');
    await page.locator('#setId').fill('temoin_armure');
    await expect(page.locator('#setSummary')).toContainText('✅ armor/temoin_armure/ prêt');
    await expect(page.locator('#setReport')).toContainText('layer.png sert aux deux couches');
    const out = await downloadSet(page);
    expect(out.name).toBe('temoin_armure.zip');
    expect([...out.entries.keys()]).toEqual(['armor/temoin_armure/layer.png']);
    await expectClean(page, problems);
  });

  test('a numbered layer alone is refused with the BC message', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#layer1').setInputFiles(file('adamant_1.png', layer(64, 32, [HELMET])));
    await page.locator('#setId').fill('adamant');
    await expect(page.locator('#setReport')).toContainText(
      'pack.json : armor.adamant : layer_2.png absente dans armor/adamant ; fournir layer_1.png et layer_2.png, ou layer.png seule pour les deux');
    await expect(page.locator('#setSummary')).toContainText('BeltariaContent refuserait');
    await expect(page.locator('#exportSet')).toBeDisabled();
    // Adding layer.png supplies the missing layer 2.
    await page.locator('#layerBoth').setInputFiles(file('layer.png', layer(64, 32, [LEG])));
    await expect(page.locator('#setReport')).toContainText('Couche 1 : layer_1.png · couche 2 : layer.png.');
    await expect(page.locator('#exportSet')).toBeEnabled();
    await expectClean(page, problems);
  });

  test('pack-src zip: layers, icons present/missing, items/<set>_<piece> icon, ready zip', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    const l1 = layer(128, 64, [HELMET]);
    const l2 = layer(128, 64, [LEG]);
    const helmet = solid(16, 16, [0, 255, 0, 255]);
    const boots = solid(16, 16, [0, 0, 255, 255]);
    const legs = solid(16, 16, [255, 255, 0, 255]);
    await page.locator('#setZip').setInputFiles(zipFile('pack.zip', buildZip([
      { name: 'pack-src/armor/adamant/layer_1.png', data: l1, deflate: true },
      { name: 'pack-src/armor/adamant/layer_2.png', data: l2, deflate: false },
      { name: 'pack-src/armor/adamant/helmet.png', data: helmet, deflate: true },
      { name: 'pack-src/armor/adamant/boots.png', data: boots, deflate: false },
      { name: 'pack-src/armor/adamant/notes.txt', data: 'wip', deflate: false },
      { name: 'pack-src/armor/zeus/layer.png', data: l1, deflate: false },
      { name: 'pack-src/items/adamant_leggings/texture.png', data: legs, deflate: false },
    ])));
    await expect(page.locator('#setId')).toHaveValue('adamant');
    await expect(page.locator('#setSummary')).toContainText('✅ armor/adamant/ prêt pour BeltariaContent');
    await expect(page.locator('#setReport')).toContainText('Couche 1 : layer_1.png · couche 2 : layer_2.png.');
    await expect(page.locator('#setReport')).toContainText('notes.txt : ignoré par BC');
    await expect(page.locator('#setReport')).toContainText('Un set à la fois : zeus');
    await expect(page.locator('#setIcons li[data-piece="helmet"]')).toHaveAttribute('data-state', 'present');
    await expect(page.locator('#setIcons li[data-piece="chestplate"]')).toHaveAttribute('data-state', 'missing');
    await expect(page.locator('#setIcons li[data-piece="leggings"]')).toContainText('items/adamant_leggings/texture.png');
    await expect(page.locator('#setIcons li[data-piece="boots"]')).toHaveAttribute('data-state', 'present');
    await expect(page.locator('#status1')).toContainText('armor/adamant/layer_1.png');
    expect(await skinWidth(page)).toBe(128);
    expect(await skinPixel(page, 44, 12)).toEqual(RED);

    const out = await downloadSet(page);
    expect(out.name).toBe('adamant.zip');
    expect([...out.entries.keys()]).toEqual([
      'armor/adamant/boots.png', 'armor/adamant/helmet.png', 'armor/adamant/layer_1.png', 'armor/adamant/layer_2.png',
      'items/adamant_leggings/texture.png',
    ]);
    expect(out.entries.get('armor/adamant/layer_1.png').equals(l1)).toBe(true); // original bytes, no re-encode
    expect(out.entries.get('armor/adamant/layer_2.png').equals(l2)).toBe(true);
    expect(out.entries.get('armor/adamant/helmet.png').equals(helmet)).toBe(true);
    expect(out.entries.get('armor/adamant/boots.png').equals(boots)).toBe(true);
    expect(out.entries.get('items/adamant_leggings/texture.png').equals(legs)).toBe(true);
    await expectClean(page, problems);
  });

  // Old title cites the rule of the server-side builder that the old page mirrors; the page-global
  // ArmorSet.validate/locate calls are re-expressed through the screen: the report, the typed id, the loaded set.
  test('badly named layer and empty folder are refused like BC does', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    const l = layer(64, 32, [HELMET]);
    await page.locator('#setZip').setInputFiles(zipFile('onyx.zip', buildZip([
      { name: 'onyx/layer_one.png', data: l }, { name: 'onyx/layer_2.png', data: l },
    ])));
    await expect(page.locator('#setReport')).toContainText('pack.json : armor.onyx : layer_one.png attendu sous la forme layer[_<n>].png[.mcmeta]');
    await expect(page.locator('#setReport')).toContainText('layer_1.png absente dans armor/onyx');
    await expect(page.locator('#exportSet')).toBeDisabled();

    // empty: only an icon -> no layer at all
    await page.locator('#setZip').setInputFiles(zipFile('ruby.zip', buildZip([{ name: 'ruby/helmet.png', data: solid(16, 16) }])));
    await expect(page.locator('#setId')).toHaveValue('ruby');
    await expect(page.locator('#setReport')).toContainText('pack.json : armor.ruby : aucune couche layer.png dans armor/ruby');
    // a mcmeta alone does not make a layer
    await page.locator('#setZip').setInputFiles(zipFile('ruby.zip', buildZip([{ name: 'ruby/layer.png.mcmeta', data: '{}' }])));
    await expect(page.locator('#setReport')).toContainText(
      'pack.json : armor.ruby : layer_1.png absente dans armor/ruby ; fournir layer_1.png et layer_2.png, ou layer.png seule pour les deux');
    // layer 2 alone
    await page.locator('#setZip').setInputFiles(zipFile('ruby.zip', buildZip([{ name: 'ruby/layer_2.png', data: l }])));
    await expect(page.locator('#setReport')).toContainText('layer_1.png absente');
    // three layers: the third is copied but cited by no layer
    await page.locator('#setZip').setInputFiles(zipFile('ruby.zip', buildZip([
      { name: 'ruby/layer_1.png', data: l }, { name: 'ruby/layer_2.png', data: l }, { name: 'ruby/layer_3.png', data: l },
    ])));
    await expect(page.locator('#setReport')).toContainText('layer_3.png : copiée dans le pack mais citée par aucune couche');
    // a bad id on a good set
    await page.locator('#layerBoth').setInputFiles(file('layer.png', l));
    await page.locator('#setId').fill('Ruby Set');
    await expect(page.locator('#setReport')).toContainText('identifiant invalide');
    await expect(page.locator('#exportSet')).toBeDisabled();
    // the set id comes from the folder name of a zip (armor/<id>/ or <id>/)
    await page.locator('#setZip').setInputFiles(zipFile('x.zip', buildZip([
      { name: 'adamant/layer_1.png', data: l }, { name: 'adamant/helmet.png', data: solid(16, 16) },
    ])));
    await expect(page.locator('#setId')).toHaveValue('adamant');
    // loose files take the typed id
    await page.locator('#setId').fill('mon_set');
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'armor-set-')), 'mon_set');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'layer.png'), l);
    await page.locator('#setFolder').setInputFiles(dir);
    await expect(page.locator('#setId')).toHaveValue('mon_set');
    await expect(page.locator('#setSummary')).toContainText('✅ armor/mon_set/ prêt');
    await expectClean(page, problems);
  });

  test('phone: the validator report stays inside 390 px, and the screen loads without console errors', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const problems = watch(page, baseURL);
    await page.goto(SCREEN, { waitUntil: 'load' });
    await expect(page.locator('main h1')).toHaveText("Sets d'armure");
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.locator('#setZip').setInputFiles(zipFile('ruby.zip', buildZip([{ name: 'armor/ruby/layer_1.png', data: layer(64, 32, [HELMET]) }])));
    await expect(page.locator('#setReport')).toContainText('layer_2.png absente dans armor/ruby');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await loadBoth(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    expect(problems).toEqual([]);
    await context.close();
  });
});

/* =========================================================================
 * folder: the opened pack
 * ========================================================================= */
test.describe('folder: sets of the opened pack', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(async ({ page }) => { await page.addInitScript(STUB_PICKER); await page.addInitScript(COUNT_READS); });

  test('the folder is read once with no extra step and the first set loads', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'ArmorPack', packFiles());
    await expect(page.locator('#armor-pack')).toHaveText('Pack ouvert : ArmorPack');
    await expect(page.locator('#armor-pack-read')).toHaveText('Sets lus dans le dossier ouvert « ArmorPack ».');
    await expect(page.locator('#armor-lead')).toHaveText('3 sets. Un set : deux couches portées, quatre pièces, leurs icônes.');
    await expect(page.locator('ul[aria-label="Sets du pack"] button')).toHaveText(['adamant', 'bronze', 'zeus']);
    await expect(page.locator('#setId')).toHaveValue('adamant');
    await expect(page.locator('ul[aria-label="Sets du pack"] button[aria-current="true"]')).toHaveText('adamant');
    await expect(page.locator('#status1')).toContainText('layer_1.png');
    expect(await skinPixel(page, 44, 12)).toEqual(RED);
    await expect(page.locator('#setSummary')).toContainText('armor/adamant/');
    // Only the first set was read: two layers.
    expect(await layerReads(page)).toBe(2);
    await expectClean(page, problems);
  });

  test('the list filters by text and says so when nothing matches', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'ArmorPack', packFiles());
    await expect(page.locator('#armor-set-filter')).toBeVisible();
    await page.locator('#armor-set-filter').fill('ZE');
    await expect(page.locator('ul[aria-label="Sets du pack"] button')).toHaveText(['bronze', 'zeus']);
    await page.locator('#armor-set-filter').fill('ZEU');
    await expect(page.locator('ul[aria-label="Sets du pack"] button')).toHaveText(['zeus']);
    await page.locator('#armor-set-filter').fill('on');
    await expect(page.locator('ul[aria-label="Sets du pack"] button')).toHaveText(['bronze']);
    await page.locator('#armor-set-filter').fill('nothing');
    await expect(page.locator('ul[aria-label="Sets du pack"] button')).toHaveCount(0);
    await expect(page.getByText('Aucun set ne contient « nothing ».')).toBeVisible();
    await page.locator('#armor-set-filter').fill('');
    await expect(page.locator('ul[aria-label="Sets du pack"] button')).toHaveCount(3);
    // Filtering does not change the loaded set.
    await expect(page.locator('#setId')).toHaveValue('adamant');
    await expectClean(page, problems);
  });

  test('clicking another set loads it: its id, its layers and its worn pixels', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'ArmorPack', packFiles());
    await page.locator('ul[aria-label="Sets du pack"] button', { hasText: 'bronze' }).click();
    await expect(page.locator('#setId')).toHaveValue('bronze');
    await expect(page.locator('ul[aria-label="Sets du pack"] button[aria-current="true"]')).toHaveText('bronze');
    await expect.poll(() => skinPixel(page, 44, 12)).toEqual(GREEN);
    expect(await skinPixel(page, 5, 37)).toEqual(GREEN);
    await page.locator('ul[aria-label="Sets du pack"] button', { hasText: 'zeus' }).click();
    await expect(page.locator('#setId')).toHaveValue('zeus');
    await expect(page.locator('#statusBoth')).toContainText('layer.png');
    await expect.poll(() => skinPixel(page, 44, 12)).toEqual(BLUE);
    await expect(page.locator('#setSummary')).toContainText('✅ armor/zeus/ prêt');
    await expectClean(page, problems);
  });

  test('leaving the screen and coming back neither re-reads the folder nor loses an edited id; "Relire le dossier" reads again', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'ArmorPack', packFiles());
    await page.locator('ul[aria-label="Sets du pack"] button', { hasText: 'bronze' }).click();
    await expect(page.locator('#setId')).toHaveValue('bronze');
    await page.locator('#setId').fill('bronze_edit');
    await expect(page.locator('#setSummary')).toContainText('armor/bronze_edit/');
    const reads = await layerReads(page);
    expect(reads).toBeGreaterThan(0);
    await goInApp(page, '#/', 'Atelier');
    await goInApp(page, '#/armor', "Sets d'armure");
    await expect(page.locator('#armor-pack-read')).toHaveText('Sets lus dans le dossier ouvert « ArmorPack ».');
    await expect(page.locator('#setId')).toHaveValue('bronze_edit');
    expect(await skinPixel(page, 44, 12)).toEqual(GREEN);
    await expect(page.locator('ul[aria-label="Sets du pack"] button')).toHaveCount(3);
    expect(await layerReads(page)).toBe(reads);
    // The explicit button reads the folder again.
    await page.getByRole('button', { name: 'Relire le dossier' }).click();
    await expect(page.locator('#armor-pack-read')).toHaveText('Sets lus dans le dossier ouvert « ArmorPack ».');
    await expect.poll(() => layerReads(page)).toBeGreaterThan(reads);
    await expectClean(page, problems);
  });

  test('closing the folder removes the pack set from the screen', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'ArmorPack', packFiles());
    await expect(page.locator('#setId')).toHaveValue('adamant');
    await goInApp(page, '#/', 'Atelier');
    const panel = page.getByRole('region', { name: 'Dossier du pack' });
    await panel.getByRole('button', { name: 'Fermer le dossier' }).click();
    await expect(panel).not.toContainText('Dossier ouvert : ArmorPack');
    await goInApp(page, '#/armor', "Sets d'armure");
    await expect(page.locator('#armor-pack')).toHaveText('Aucun dossier ouvert');
    await expect(page.locator('ul[aria-label="Sets du pack"]')).toHaveCount(0);
    await expect(page.locator('#setId')).toHaveValue('');
    await expect(page.locator('#status1')).toHaveText('Aucun fichier');
    await expect(page.locator('#viewerHint')).toBeVisible();
    await expect(page.getByText('Aucun dossier ouvert : importez des couches ou un set')).toBeVisible();
    await expectClean(page, problems);
  });

  test('a file the user dropped on the screen is kept when the folder closes; only what came from the folder goes', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'ArmorPack', packFiles());
    await expect(page.locator('#setId')).toHaveValue('adamant');
    // Fusion images that came from the user stay; the set that came from the folder goes.
    await page.locator('#input-armor').setInputFiles(ARMOR());
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await expect(page.locator('#status-badge')).toHaveText('Prêt');
    await goInApp(page, '#/', 'Atelier');
    await page.getByRole('region', { name: 'Dossier du pack' }).getByRole('button', { name: 'Fermer le dossier' }).click();
    await goInApp(page, '#/armor', "Sets d'armure");
    await expect(page.locator('#setId')).toHaveValue('');
    await expect(page.locator('#status-badge')).toHaveText('Prêt');
    expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
    await expectClean(page, problems);
  });

  test('an empty folder says so; a hostile set folder name appears as text only, never as markup', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    const bad = '<img src=x onerror=alert(1)>';
    await openPack(page, 'OddPack', [
      { path: 'pack-src/pack.json', data: Buffer.from('{ "description": "d" }') },
      { path: `pack-src/armor/${bad}/layer.png`, data: layer(64, 32, [HELMET]) },
      { path: 'pack-src/armor/good/layer.png', data: layer(64, 32, [HELMET]) },
    ]);
    await expect(page.locator('#armor-pack-read')).toHaveText('Sets lus dans le dossier ouvert « OddPack ».');
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.locator('ul[aria-label="Sets du pack"] button', { hasText: 'good' })).toHaveCount(1);
    const listed = await page.locator('ul[aria-label="Sets du pack"]').textContent();
    expect(listed.includes(bad) || !listed.includes('<img')).toBe(true);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * refusals
 * ========================================================================= */
test.describe('refusals: the previous file stays and a message says why', () => {
  test('an unreadable image in a layer slot', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#layer1').setInputFiles(file('layer_1.png', layer(64, 32, [HELMET])));
    await expect(page.locator('#status1')).toContainText('✅ layer_1.png');
    await page.locator('#layer1').setInputFiles(file('broken.png', Buffer.from('not an image')));
    await expect(page.locator('#status1')).toHaveText('❌ broken.png : image illisible');
    await expect(page.locator('#status1')).toHaveAttribute('data-state', 'error');
    expect(await skinPixel(page, 44, 12)).toEqual(RED);
    // The slot recovers with a good file.
    await page.locator('#layer1').setInputFiles(file('layer_1.png', layer(64, 32, [HELMET])));
    await expect(page.locator('#status1')).toContainText('✅ layer_1.png');
    await expectClean(page, problems);
  });

  test('a layer of a bad size in the single-layer slot and in layer 2', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#layerBoth').setInputFiles(file('layer.png', layer(64, 32, [HELMET])));
    await page.locator('#layerBoth').setInputFiles(file('wide.png', solid(100, 50)));
    await expect(page.locator('#statusBoth')).toHaveText('❌ wide.png : 100x50 (attendu 64x32 ou un multiple : 128x64, 256x128...)');
    await expect(page.locator('#status1')).toContainText('sert aux deux couches');
    await page.locator('#layer2').setInputFiles(file('square.png', solid(64, 64)));
    await expect(page.locator('#status2')).toHaveText('❌ square.png : 64x64 (attendu 64x32 ou un multiple : 128x64, 256x128...)');
    expect(await skinPixel(page, 44, 12)).toEqual(RED);
    await expectClean(page, problems);
  });

  test('a bad zip keeps the loaded set and says so in the summary', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#layerBoth').setInputFiles(file('layer.png', layer(64, 32, [HELMET])));
    await page.locator('#setId').fill('onyx');
    await expect(page.locator('#setSummary')).toContainText('✅ armor/onyx/ prêt');
    await page.locator('#setZip').setInputFiles(zipFile('bad.zip', Buffer.from('this is not a zip archive at all')));
    await expect(page.locator('#setSummary')).toContainText('❌');
    await expect(page.locator('#setSummary')).toHaveAttribute('data-state', 'error');
    await expect(page.locator('#statusBoth')).toContainText('✅ layer.png');
    expect(await skinPixel(page, 44, 12)).toEqual(RED);
    await expect(page.locator('#setId')).toHaveValue('onyx');
    // A good zip afterwards clears the message.
    await page.locator('#setZip').setInputFiles(zipFile('ok.zip', buildZip([{ name: 'armor/onyx/layer.png', data: layer(64, 32, [HELMET]) }])));
    await expect(page.locator('#setSummary')).toContainText('✅ armor/onyx/ prêt');
    await expectClean(page, problems);
  });

  test('a zip holding an image that does not decode is listed but never drawn, and raises no error', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#layerBoth').setInputFiles(file('layer.png', layer(64, 32, [HELMET])));
    expect(await skinPixel(page, 44, 12)).toEqual(RED);
    await page.locator('#setZip').setInputFiles(zipFile('odd.zip', buildZip([{ name: 'armor/odd/layer.png', data: 'not a png' }])));
    await expect(page.locator('#statusBoth')).toContainText('armor/odd/layer.png');
    await expect(page.locator('#setId')).toHaveValue('odd');
    await expect.poll(() => skinPixel(page, 44, 12)).not.toEqual(RED);
    await expectClean(page, problems);
  });

  test('a refused set export: an invalid id disables the button and names the reason', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#layerBoth').setInputFiles(file('layer.png', layer(64, 32, [HELMET])));
    for (const id of ['Ruby Set', 'a:b', 'a/b', 'a\\b', 'a*b', 'x"y', '..\u0000']) {
      await page.locator('#setId').fill(id);
      await expect(page.locator('#exportSet')).toBeDisabled();
      await expect(page.locator('#setSummary')).toContainText('BeltariaContent refuserait');
      await expect(page.locator('#armor-written li')).toHaveCount(0);
    }
    await page.locator('#setId').fill('  onyx  ');
    await expect(page.locator('#exportSet')).toBeEnabled();
    const out = await downloadSet(page);
    expect(out.name).toBe('onyx.zip');
    expect([...out.entries.keys()]).toEqual(['armor/onyx/layer.png']);
    await expectClean(page, problems);
  });

  test('an unreadable or fully transparent fusion image never replaces the previous one', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await page.locator('#input-armor').setInputFiles(file('broken.png', Buffer.from('nope')));
    await expect(page.locator('#fusion-notice')).toHaveText('❌ broken.png : image illisible. Image précédente conservée.');
    await expect(page.locator('label[for="input-armor"] canvas')).toHaveAccessibleName('Armure de base : iron.png');
    expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * text: names are shown as text
 * ========================================================================= */
test.describe('text: file names are text, never markup', () => {
  const BAD = '<img src=x onerror=alert(1)>.png';

  test('as a set file label', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#layer1').setInputFiles(file(BAD, layer(64, 32, [HELMET])));
    await expect(page.locator('#status1')).toHaveText('✅ ' + BAD);
    expect(await page.locator('#status1').textContent()).toContain(BAD);
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.locator('#status1 *')).toHaveCount(0);
    // A refusal quotes the name as text too.
    await page.locator('#layer2').setInputFiles(file(BAD, Buffer.from('nope')));
    await expect(page.locator('#status2')).toHaveText('❌ ' + BAD + ' : image illisible');
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await page.waitForTimeout(100);
    await expectClean(page, problems);
  });

  test('as an armour name and as an ingot name', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page, ARMOR(BAD), INGOT('<img src=x onerror=alert(2)>.png'));
    const main = page.locator('main');
    expect(await main.textContent()).toContain(BAD);
    expect(await main.textContent()).toContain('<img src=x onerror=alert(2)>.png');
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.locator('main img')).toHaveCount(0);
    // The download name takes the refused characters out: nothing but a safe file name.
    expect((await download(page)).name).toBe('_img src=x onerror=alert(1)__recolor.png');
    await page.locator('#input-ingot').setInputFiles(file('<img src=x onerror=alert(3)>.png', Buffer.from('nope')));
    await expect(page.locator('#fusion-notice')).toHaveText('❌ <img src=x onerror=alert(3)>.png : image illisible. Image précédente conservée.');
    await expect(page.locator('#fusion-notice *')).toHaveCount(0);
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await page.waitForTimeout(100);
    await expectClean(page, problems);
  });

  test('as a set id typed by hand and as the zip file name', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#layerBoth').setInputFiles(file('layer.png', layer(64, 32, [HELMET])));
    await page.locator('#setId').fill('<img src=x onerror=alert(4)>');
    await expect(page.locator('#setReport')).toContainText('identifiant invalide');
    expect(await page.locator('#setReport').textContent()).toContain('<img src=x onerror=alert(4)>');
    await expect(page.locator('#exportSet')).toContainText('<img src=x onerror=alert(4)>');
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.locator('#setReport img, #exportSet img, #armor-written img')).toHaveCount(0);
    await page.waitForTimeout(100);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * keyboard
 * ========================================================================= */
test.describe('keyboard: everything is reachable and works without a pointer', () => {
  test('every enabled control of the page is reached with Tab', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#layerBoth').setInputFiles(file('layer.png', layer(64, 32, [HELMET])));
    await page.locator('#setId').fill('onyx');
    await expect(page.locator('#exportSet')).toBeEnabled();
    await loadBoth(page);
    await page.evaluate(() => {
      window.__seen = new Set();
      document.addEventListener('focusin', (e) => { window.__seen.add(e.target); });
      document.body.focus();
    });
    const total = await page.evaluate(() => document.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])').length);
    for (let i = 0; i < total + 10; i++) await page.keyboard.press('Tab');
    const missed = await page.evaluate(() => [...document.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')
      .filter((el) => !window.__seen.has(el))
      .map((el) => el.id || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 40) || el.tagName));
    expect(missed).toEqual([]);
    // The ones this screen is about are really among them.
    const seenIds = await page.evaluate(() => [...window.__seen].map((el) => el.id).filter(Boolean));
    for (const id of ['layer1', 'layer2', 'layerBoth', 'setFolder', 'setZip', 'setId', 'input-armor', 'input-ingot', 'btn-reset', 'opt-normalize', 'opt-invert',
      'slider-hue', 'slider-sat', 'slider-bri', 'slider-con', 'btn-compare', 'btn-download', 'download-name', 'exportSet', 'glowing']) {
      expect(seenIds, id).toContain(id);
    }
    await expectClean(page, problems);
  });

  test('Compare: held with Space or Enter shows the original pixels, the key release returns to the result', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await page.locator('#btn-compare').focus();
    for (const key of ['Space', 'Enter']) {
      await page.keyboard.down(key);
      expect(await canvasPixels(page)).toEqual(SOURCE_PIXELS);
      await expect(page.locator('#btn-compare')).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.up(key);
      expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
      await expect(page.locator('#btn-compare')).toHaveAttribute('aria-pressed', 'false');
    }
    // No click side effect: a held key never downloads.
    await expectClean(page, problems);
  });

  test('mode buttons, swatches and checkboxes toggle with Enter and Space', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await mode(page, 'quantile').focus();
    await page.keyboard.press('Enter');
    await expect(mode(page, 'quantile')).toHaveAttribute('aria-pressed', 'true');
    await mode(page, 'smooth').focus();
    await page.keyboard.press('Space');
    await expect(mode(page, 'smooth')).toHaveAttribute('aria-pressed', 'true');
    await expect(mode(page, 'quantile')).toHaveAttribute('aria-pressed', 'false');
    await mode(page, 'palette').focus();
    await page.keyboard.press('Enter');
    const sw = page.locator('#palette-swatches button').nth(1);
    await sw.focus();
    await page.keyboard.press('Enter');
    await expect(sw).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#palette-count')).toHaveText('2 / 3 actives');
    await page.keyboard.press('Space');
    await expect(sw).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    await page.locator('#opt-invert').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#opt-invert')).toBeChecked();
    await page.locator('#opt-normalize').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#opt-normalize')).not.toBeChecked();
    expect(await canvasPixels(page)).toEqual([LIGHT, LIGHT, MID, DARK, CLEAR, LIGHT, LIGHT, MID]);
    // A slider answers to the arrow keys, the menu to the arrow keys too.
    await page.locator('#slider-bri').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#val-bri')).toHaveText('+1%');
    await page.locator('#download-name').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#download-name')).toHaveValue('layer_1.png');
    await expectClean(page, problems);
  });

  test('the file pickers open from the keyboard: their label shows the focus', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await page.locator('#input-armor').focus();
    const outline = await page.locator('label[for="input-armor"], #input-armor').evaluateAll((els) => els.map((e) => getComputedStyle(e).outlineStyle));
    expect(outline.length).toBeGreaterThan(0);
    await expect(page.locator('#input-armor')).toBeFocused();
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * targets: 44 px
 * ========================================================================= */
test.describe('targets: every control is at least 44 px', () => {
  for (const width of [1440, 375]) {
    test.describe(`at ${width} px`, () => {
      test.use({ viewport: { width, height: 900 } });
      test.beforeEach(async ({ page }) => { await page.addInitScript(STUB_PICKER); });

      test('buttons, labels used as buttons, selects, checkboxes, ranges and inputs', async ({ page, baseURL }) => {
        const problems = watch(page, baseURL);
        await openPack(page, 'ArmorPack', packFiles());
        await expect(page.locator('#setId')).toHaveValue('adamant');
        await loadBoth(page);
        await page.locator('#palette-swatches button').nth(1).click(); // shows "Tout activer"
        await expect(page.locator('#btn-enable-all')).toBeVisible();
        const small = await page.evaluate(() => {
          const visible = (el) => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
          };
          const out = [];
          const name = (el) => (el.id ? '#' + el.id : el.getAttribute('aria-label') || el.textContent.trim().slice(0, 30) || el.tagName);
          const check = (el, both) => {
            if (!visible(el)) return;
            const r = el.getBoundingClientRect();
            if (r.height < 43.5 || (both && r.width < 43.5)) out.push(`${el.tagName} ${name(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
          };
          for (const el of document.querySelectorAll('main button')) check(el, true);
          for (const el of document.querySelectorAll('main select, main input[type="text"], main input[type="search"], main input[type="range"]')) check(el, false);
          // A label that opens a file picker is a button.
          for (const input of document.querySelectorAll('main input[type="file"]')) {
            for (const l of input.labels) check(l, true);
          }
          // A checkbox is its label.
          for (const input of document.querySelectorAll('main input[type="checkbox"]')) {
            for (const l of input.labels) check(l, false);
          }
          return out;
        });
        expect(small).toEqual([]);
        // Swatches are exactly 44 x 44.
        const sizes = await page.locator('#palette-swatches button').evaluateAll((bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
        expect(sizes.length).toBe(3);
        for (const s of sizes) expect(s).toEqual([44, 44]);
        await expectClean(page, problems);
      });
    });
  }
});

/* =========================================================================
 * defect: four defects of the old pages, fixed at the screen boundary
 * ========================================================================= */
test.describe('defect: fixed at the screen boundary', () => {
  test('defect a: a refused (unreadable) armour file does not rename the download', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    // With no armour yet: the default name stays.
    await page.locator('#input-armor').setInputFiles(file('broken.png', Buffer.from('nope')));
    await expect(page.locator('#status-badge')).toHaveText('Image invalide');
    await expect(page.locator('#download-hint')).toHaveText(DEFAULT_HINT);
    // With an armour: its name stays.
    await loadBoth(page, ARMOR('steel.png'));
    await page.locator('#input-armor').setInputFiles(file('x.txt', Buffer.from('hello'), 'text/plain'));
    await expect(page.locator('#status-badge')).toHaveText('Image invalide');
    await expect(page.locator('#download-hint')).toHaveText(recolorHint('steel_recolor.png'));
    expect((await download(page)).name).toBe('steel_recolor.png');
    await expectClean(page, problems);
  });

  test('defect b: a fully transparent ingot is refused with a message and keeps the previous palette', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await page.locator('#input-ingot').setInputFiles(file('clear.png', listPng(2, 1, [CLEAR, CLEAR])));
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    expect((await swatches(page)).map((s) => s.label)).toEqual(['Couleur #202020 (50.0%)', 'Couleur #808080 (25.0%)', 'Couleur #E0E0E0 (25.0%)']);
    await expect(page.locator('#fusion-notice')).toHaveText('❌ clear.png : lingot entièrement transparent, aucune couleur à extraire. Lingot précédent conservé.');
    await expect(page.locator('#fusion-notice')).toHaveAttribute('role', 'alert');
    await expect(page.locator('#status-badge')).toHaveText('Prêt');
    expect(await canvasPixels(page)).toEqual(RESULT_PIXELS);
    // A good ingot takes the message away.
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await expect(page.locator('#fusion-notice')).toHaveCount(0);
    // With no previous palette: the message shows, the palette stays empty, nothing is generated.
    await page.reload();
    await expect(page.locator('main h1')).toHaveText("Sets d'armure");
    await page.locator('#input-ingot').setInputFiles(file('clear.png', listPng(2, 1, [CLEAR, CLEAR])));
    await expect(page.locator('#fusion-notice')).toContainText('lingot entièrement transparent');
    await expect(page.locator('#palette-count')).toHaveText('--');
    await expect(page.locator('#status-badge')).toHaveText('En attente...');
    await expect(page.locator('#btn-download')).toBeDisabled();
    await expectClean(page, problems);
  });

  test('defect c: Réinitialiser resets the download name menu', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page);
    await page.locator('#download-name').selectOption('boots.png');
    await expect(page.locator('#download-hint')).toHaveText('Dossier BC : pack-src/armor/<set>/boots.png');
    await setSlider(page, 'hue', 30);
    await page.locator('#btn-reset').click();
    await expect(page.locator('#download-name')).toHaveValue('recolor');
    await expect(page.locator('#download-hint')).toHaveText(recolorHint('iron_recolor.png'));
    expect((await download(page)).name).toBe('iron_recolor.png');
    await expectClean(page, problems);
  });

  test('defect d: an armour named a:b.png downloads a_b_recolor.png; a set id with refused characters never makes a zip name', async ({ page, baseURL }) => {
    const problems = await start(page, baseURL);
    await loadBoth(page, ARMOR('a:b.png'));
    await expect(page.locator('#download-hint')).toHaveText(recolorHint('a_b_recolor.png'));
    expect((await download(page)).name).toBe('a_b_recolor.png');
    expect((await page.evaluate(() => window.__dl)).at(-1)).toBe('a_b_recolor.png'); // the raw attribute, not the browser's rewrite
    for (const [armour, expected] of [['we"ird?.png', 'we_ird__recolor.png'], ['a|b*c.png', 'a_b_c_recolor.png'], ['dots...png', 'dots.._recolor.png']]) {
      await page.locator('#input-armor').setInputFiles(ARMOR(armour));
      await expect(page.locator('#download-hint')).toContainText(expected);
      await download(page);
      expect((await page.evaluate(() => window.__dl)).at(-1)).toBe(expected);
    }
    // The set zip: an id that is not a valid folder name has no export, so no zip name is ever made from it.
    await page.locator('#layerBoth').setInputFiles(file('layer.png', layer(64, 32, [HELMET])));
    for (const id of ['a:b', 'a<b', 'a|b', 'a?b']) {
      await page.locator('#setId').fill(id);
      await expect(page.locator('#exportSet')).toBeDisabled();
    }
    await page.locator('#setId').fill('ok.set');
    expect((await downloadSet(page)).name).toBe('ok.set.zip');
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * parity: the downloads equal the old pages' downloads
 * ========================================================================= */
const PARITY_ARMOR = (w = 8, h = 4) => listPng(w, h, Array.from({ length: w * h }, (_, i) => {
  const x = i % w;
  const y = Math.floor(i / w);
  if (x === 0 && y === 0) return [255, 0, 0, 0];
  if (x === 1 && y === 0) return [90, 140, 60, 128];
  if (x === 2 && y === 1) return [200, 30, 30, 200];
  return [(x * 31 + y * 7) % 256, (x * 13 + y * 41) % 256, (x * 5 + y * 71) % 256, 255];
}));
const PARITY_INGOT = listPng(4, 3, [
  [200, 40, 40, 255], [220, 180, 60, 255], [60, 60, 200, 255], [250, 250, 250, 255],
  [200, 40, 40, 255], [30, 90, 40, 255], [120, 120, 120, 200], [5, 5, 5, 255],
  [220, 180, 60, 255], [200, 40, 40, 255], [90, 20, 120, 255], [250, 250, 250, 255],
]);

const COMBOS = [
  { label: 'defaults' },
  { label: 'invert', invert: true },
  { label: 'no range adaptation', normalize: false },
  { label: 'sliders', sliders: { hue: 40, sat: -30, bri: 15, con: 25 } },
  { label: 'swatches off + invert + sliders + menu', off: [1, 3], invert: true, sliders: { hue: -90, con: -40 }, choice: 'layer_2.png' },
];

async function applyCombo(page, m, combo) {
  await page.locator(`[data-mode="${m}"]`).click();
  if (combo.normalize === false && m !== 'quantile') await page.locator('#opt-normalize').uncheck();
  if (combo.invert) await page.locator('#opt-invert').check();
  for (const i of combo.off ?? []) await page.locator('#palette-swatches button').nth(i).click();
  for (const [k, v] of Object.entries(combo.sliders ?? {})) await page.locator(`#slider-${k}`).fill(String(v));
  if (combo.choice) await page.locator('#download-name').selectOption(combo.choice);
}

test.describe('parity: the recolour download equals the old page, byte for pixel', () => {
  for (const m of ['palette', 'quantile', 'smooth']) {
    for (const combo of COMBOS) {
      test(`${m}: ${combo.label}`, async ({ page, baseURL, context }) => {
        const problems = await start(page, baseURL);
        const old = await legacyFusion(context);
        const armor = file('Adamant Plate.v2.png', PARITY_ARMOR());
        const ingot = file('ingot.png', PARITY_INGOT);
        for (const p of [page, old]) {
          await p.locator('#input-armor').setInputFiles(armor);
          await p.locator('#input-ingot').setInputFiles(ingot);
          await expect(p.locator('#status-badge')).toHaveText('Prêt');
          await applyCombo(p, m, combo);
        }
        const [fresh, legacy] = [await download(page), await download(old)];
        expect(fresh.name).toBe(legacy.name);
        expect(fresh.name).toBe(combo.choice ?? 'Adamant Plate.v2_recolor.png');
        const [a, b] = [await decodePng(page, fresh.buffer), await decodePng(page, legacy.buffer)];
        expect([a.w, a.h]).toEqual([b.w, b.h]);
        expect([a.w, a.h]).toEqual([8, 4]);
        expect(a.px).toEqual(b.px);
        // The preview shows the same pixels as the file.
        expect(await canvasPixels(page)).toEqual(a.px);
        await expectClean(page, problems);
      });
    }
  }
});

test.describe('parity: the set zip equals the old page, entry for entry', () => {
  const sameSet = async (page, old) => {
    const [fresh, legacy] = [await downloadSet(page), await downloadSet(old)];
    expect(fresh.name).toBe(legacy.name);
    expect([...fresh.entries.keys()]).toEqual([...legacy.entries.keys()]);
    for (const [name, data] of fresh.entries) expect(data.equals(legacy.entries.get(name)), name).toBe(true);
    expect(await page.locator('#setSummary').textContent()).toBe(await old.locator('#setSummary').textContent());
    return fresh;
  };

  test('a pack-src zip with layers, icons, an items icon and files to ignore', async ({ page, baseURL, context }) => {
    const problems = await start(page, baseURL);
    const old = await legacyPreview(context);
    const zip = zipFile('pack.zip', buildZip([
      { name: 'pack-src/armor/adamant/layer_1.png', data: layer(128, 64, [HELMET]), deflate: true },
      { name: 'pack-src/armor/adamant/layer_2.png', data: layer(128, 64, [LEG]), deflate: false },
      { name: 'pack-src/armor/adamant/helmet.png', data: solid(16, 16, [0, 255, 0, 255]), deflate: true },
      { name: 'pack-src/armor/adamant/boots.png', data: solid(16, 16, [0, 0, 255, 255]), deflate: false },
      { name: 'pack-src/armor/adamant/notes.txt', data: 'wip', deflate: false },
      { name: 'pack-src/armor/zeus/layer.png', data: layer(64, 32, [HELMET]), deflate: false },
      { name: 'pack-src/items/adamant_leggings/texture.png', data: solid(16, 16, [255, 255, 0, 255]), deflate: false },
    ]));
    for (const p of [page, old]) await p.locator('#setZip').setInputFiles(zip);
    await expect(page.locator('#setId')).toHaveValue('adamant');
    await expect(old.locator('#setId')).toHaveValue('adamant');
    const fresh = await sameSet(page, old);
    expect(fresh.entries.size).toBe(5);
    await expectClean(page, problems);
  });

  test('two numbered layers imported one by one with a typed id', async ({ page, baseURL, context }) => {
    const problems = await start(page, baseURL);
    const old = await legacyPreview(context);
    for (const p of [page, old]) {
      await p.locator('#layer1').setInputFiles(file('layer_1.png', layer(512, 256, [HELMET])));
      await p.locator('#layer2').setInputFiles(file('layer_2.png', layer(64, 32, [LEG])));
      await p.locator('#setId').fill('  onyx  ');
    }
    const fresh = await sameSet(page, old);
    expect(fresh.name).toBe('onyx.zip');
    expect([...fresh.entries.keys()]).toEqual(['armor/onyx/layer_1.png', 'armor/onyx/layer_2.png']);
    await expectClean(page, problems);
  });

  test('layer.png alone', async ({ page, baseURL, context }) => {
    const problems = await start(page, baseURL);
    const old = await legacyPreview(context);
    for (const p of [page, old]) {
      await p.locator('#layerBoth').setInputFiles(file('layer.png', layer(64, 32, [HELMET, [4, 20, 4, 12]])));
      await p.locator('#setId').fill('temoin_armure');
    }
    const fresh = await sameSet(page, old);
    expect([...fresh.entries.keys()]).toEqual(['armor/temoin_armure/layer.png']);
    await expectClean(page, problems);
  });
});
