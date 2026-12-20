// The "Sprites et animations" screen of the new Studio (next/#/sprites): the animation forge, GIF to
// strip and the animated-texture checker, rebuilt on the shared rules. The first blocks port the old
// pages' interface flows case for case; then parity against the old pages (driven in their own browser
// context, which may load outside resources), the refusals at the screen boundary, shared state
// (newest load wins, leaving and coming back, the player loop), text shown as text, keyboard and touch
// targets. Every test on the new screen ends with no error, no request outside the origin and no
// horizontal scroll at 375 px. Every GIF, PNG and .mcmeta here is invented and built by the test.
const { test, expect } = require('@playwright/test');
const zlib = require('zlib');

const SCREEN = '/next/#/sprites';

/* ---------- node-side builders and readers (independent of the page) ---------- */

/** RGBA PNG, 8 bits, filter 0, from pixel(x, y) -> [r, g, b, a]. */
function png(w, h, pixel) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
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

const STRIP_COLOURS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255], [255, 255, 255], [128, 128, 128]];
/** PNG strip: `frames` frames of w x fh, frame i filled with a distinct opaque colour (the old spec's stripPng). */
const stripPng = (w, fh, frames) => png(w, fh * frames, (x, y) => [...STRIP_COLOURS[Math.floor(y / fh) % STRIP_COLOURS.length], 255]);

/**
 * Minimal GIF89a encoder (the old spec's): global 4-colour palette, one full-frame image per frame,
 * LZW kept at 3-bit codes by a clear code before every pixel. frames: [{ pixels(x, y), delayCs, gce? }].
 */
function makeGif(w, h, palette, frames) {
  const bytes = [];
  const u16 = (v) => bytes.push(v & 255, (v >> 8) & 255);
  bytes.push(...Buffer.from('GIF89a'));
  u16(w); u16(h);
  bytes.push(0x81, 0, 0);
  for (let i = 0; i < 4; i++) bytes.push(...(palette[i] || [0, 0, 0]));
  for (const f of frames) {
    if (f.gce !== false) { bytes.push(0x21, 0xF9, 0x04, 0x04); u16(f.delayCs); bytes.push(0, 0); }
    bytes.push(0x2C); u16(0); u16(0); u16(w); u16(h); bytes.push(0);
    bytes.push(2);
    const codes = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) codes.push(4, f.pixels(x, y));
    codes.push(5);
    const packed = [];
    let acc = 0, nbits = 0;
    for (const c of codes) { acc |= c << nbits; nbits += 3; while (nbits >= 8) { packed.push(acc & 255); acc >>= 8; nbits -= 8; } }
    if (nbits) packed.push(acc & 255);
    for (let i = 0; i < packed.length; i += 255) { const blk = packed.slice(i, i + 255); bytes.push(blk.length, ...blk); }
    bytes.push(0);
  }
  bytes.push(0x3B);
  return Buffer.from(bytes);
}

const PALETTE = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];
const solidFrames = (delays) => delays.map((d, i) => ({ pixels: () => i % 4, delayCs: d }));

/** Reads a STORE zip -> Map(name -> Buffer), every CRC checked with node's zlib. */
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocd).toBeGreaterThan(-1);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    expect(method).toBe(0);
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.subarray(start, start + size);
    expect(zlib.crc32(data) >>> 0, `CRC of ${name}`).toBe(crc);
    out.set(name, Buffer.from(data));
    p += 46 + nlen + elen + clen;
  }
  return out;
}

async function downloadBuffer(download) {
  const chunks = [];
  for await (const c of await download.createReadStream()) chunks.push(c);
  return Buffer.concat(chunks);
}

async function save(page, selector) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), page.locator(selector).click({ timeout: 15_000 })]);
  return { name: dl.suggestedFilename(), bytes: await downloadBuffer(dl) };
}

const gifFile = (name, buffer) => ({ name, mimeType: 'image/gif', buffer });
const pngFile = (name, buffer) => ({ name, mimeType: 'image/png', buffer });
const jsonFile = (name, text) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });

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
  expect(overflow).toBeLessThanOrEqual(0);
  await page.setViewportSize(size);
  expect(problems).toEqual([]);
}

async function open(page) {
  await page.goto(SCREEN, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText('Sprites et animations');
}

async function openTab(page, tab) {
  await page.locator(`#sprites-tab-${tab}`).click();
  await expect(page.locator(`#sprites-panel-${tab}`)).toBeVisible();
}

async function loadGif(page, name, gif) {
  await openTab(page, 'gif');
  await page.locator('#sprites-gif-file').setInputFiles(gifFile(name, gif));
  await expect(page.locator('#sprites-gif-settings')).toBeVisible();
}

async function convert(page) {
  await page.locator('#sprites-gif-convert').click();
  await expect(page.locator('#sprites-gif-download')).toBeVisible();
}

/** Pixels of the strip preview <img>, read back through a canvas on the page. */
async function previewPixels(page, points) {
  return page.locator('#sprites-gif-preview').evaluate((img, pts) => {
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    return pts.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data]);
  }, points);
}

/** Decodes PNG bytes to { width, height, data[] } on a page (same decoder for both sides of a parity check). */
async function decodeOnPage(page, bytes) {
  return page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bin], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    return { width: bmp.width, height: bmp.height, data: Array.from(g.getImageData(0, 0, bmp.width, bmp.height).data) };
  }, bytes.toString('base64'));
}

/* =========================================================================
 * GIF vers bande: ported from the old page's "export BC" flows, case for case
 * ========================================================================= */
test.describe('GIF to strip: flows of the old page', () => {
  test('constant delays give frametime, BC names, folder hint and zip', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadGif(page, 'Fée Ailes.gif', makeGif(16, 16, PALETTE, solidFrames([10, 10, 10])));
    await expect(page.locator('#sprites-gif-file-name')).toHaveText('Fichier sélectionné : Fée Ailes.gif');
    await expect(page.locator('#sprites-gif-info')).toHaveText('3 frame(s) · 16×16 px → sortie 16×48 px');
    await expect(page.locator('#sprites-gif-square')).toHaveCount(0);
    await convert(page);

    await expect(page.locator('#sprites-gif-id')).toHaveValue('fee_ailes');
    await expect(page.locator('#sprites-gif-png-name')).toHaveText('texture.png');
    await expect(page.locator('#sprites-gif-mcmeta-name')).toHaveText('texture.png.mcmeta');
    await expect(page.locator('#sprites-gif-mcmeta')).toHaveText('{"animation":{"frametime":2}}');
    await expect(page.locator('#sprites-gif-folder')).toContainText('pack-src/items/fee_ailes/texture.png + texture.png.mcmeta');
    await expect(page.locator('#sprites-gif-delays')).toContainText('10 cs');

    const strip = await save(page, '#sprites-gif-download');
    expect(strip.name).toBe('texture.png');
    expect(strip.bytes.readUInt32BE(16)).toBe(16);
    expect(strip.bytes.readUInt32BE(20)).toBe(48);

    const meta = await save(page, '#sprites-gif-save-mcmeta');
    expect(meta.name).toBe('texture.png.mcmeta');
    expect(meta.bytes.toString('utf8')).toBe('{"animation":{"frametime":2}}');

    await page.locator('#sprites-gif-category').selectOption('wings');
    await expect(page.locator('#sprites-gif-zip')).toHaveText('⬇ Zip BC (wings/fee_ailes/)');
    const zip = await save(page, '#sprites-gif-zip');
    expect(zip.name).toBe('fee_ailes.zip');
    const entries = readZip(zip.bytes);
    expect([...entries.keys()]).toEqual(['wings/fee_ailes/texture.png', 'wings/fee_ailes/texture.png.mcmeta']);
    expect(entries.get('wings/fee_ailes/texture.png').equals(strip.bytes)).toBe(true);
    expect(entries.get('wings/fee_ailes/texture.png.mcmeta').toString('utf8')).toBe('{"animation":{"frametime":2}}');
    await expectClean(page, problems);
  });

  test('varying delays give frames [{index,time}] with ticks = max(1, round(cs/5))', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    // 10 cs -> 2, 20 cs -> 4, 3 cs -> 1 (never 0), 8 cs -> 2 ; 0 cs is read as 10 cs (as the old page did) -> 2
    await loadGif(page, 'flamme.gif', makeGif(8, 8, PALETTE, solidFrames([10, 20, 3, 8, 0])));
    await convert(page);
    const expected = '{"animation":{"frames":[{"index":0,"time":2},{"index":1,"time":4},{"index":2,"time":1},{"index":3,"time":2},{"index":4,"time":2}]}}';
    await expect(page.locator('#sprites-gif-mcmeta')).toHaveText(expected);
    await expect(page.locator('#sprites-gif-delays')).toHaveText('Délais variables (10, 20, 3, 8, 10 cs) → frames [{index, time}] en ticks : 2, 4, 1, 2, 2.');
    await page.locator('#sprites-gif-interpolate').check();
    await expect(page.locator('#sprites-gif-mcmeta')).toHaveText(expected.replace(/]}}$/, '],"interpolate":true}}'));
    // The generated pair passes the checker, which becomes the open tab
    await page.locator('#sprites-gif-verify').click();
    await expect(page.locator('#sprites-tab-verify')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#sprites-verify-summary')).toContainText('✅');
    await expect(page.locator('#sprites-verify-files')).toHaveText('texture.png + texture.png.mcmeta');
    await expect(page.locator('#sprites-verify-sequence')).toHaveText('Séquence : 0(2t) → 1(4t) → 2(1t) → 3(2t) → 4(2t)');
    await expectClean(page, problems);
  });

  test('numbered names, ore hosts and invalid ids', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadGif(page, 'anim.gif', makeGif(8, 8, PALETTE, solidFrames([10, 10])));
    await convert(page);
    await page.locator('#sprites-gif-name').selectOption('numbered');
    await page.locator('#sprites-gif-n').fill('3');
    await expect(page.locator('#sprites-gif-png-name')).toHaveText('texture_3.png');
    await expect(page.locator('#sprites-gif-mcmeta-name')).toHaveText('texture_3.png.mcmeta');
    expect((await save(page, '#sprites-gif-download')).name).toBe('texture_3.png');
    expect([...readZip((await save(page, '#sprites-gif-zip')).bytes).keys()]).toEqual(['items/anim/texture_3.png', 'items/anim/texture_3.png.mcmeta']);

    await page.locator('#sprites-gif-n').fill('0');
    await expect(page.locator('#sprites-gif-id-error')).toContainText('entier ≥ 1');
    await expect(page.locator('#sprites-gif-zip')).toBeDisabled();
    await page.locator('#sprites-gif-n').fill('2');

    // Same pattern as an entry id: [a-z0-9_.-]+
    await page.locator('#sprites-gif-id').fill('Fairy Wings');
    await expect(page.locator('#sprites-gif-id-error')).toContainText('identifiant invalide, attendu en minuscules sur [a-z0-9_.-]');
    await expect(page.locator('#sprites-gif-zip')).toBeDisabled();
    await page.locator('#sprites-gif-id').fill('fairy-wings.v2');
    await expect(page.locator('#sprites-gif-id-error')).toBeHidden();

    // ores/<host>/ only reads texture.png, and only for a known host
    await page.locator('#sprites-gif-category').selectOption('ores');
    await expect(page.locator('#sprites-gif-name option[value="numbered"]')).toHaveJSProperty('disabled', true);
    await expect(page.locator('#sprites-gif-png-name')).toHaveText('texture.png');
    await expect(page.locator('#sprites-gif-id-label')).toHaveText('Bloc hôte');
    await expect(page.locator('#sprites-gif-id-error')).toContainText('aucun bloc hôte de ce nom');
    await page.locator('#sprites-gif-id').fill('smooth_stone');
    await expect(page.locator('#sprites-gif-id-error')).toBeHidden();
    await expect(page.locator('#sprites-gif-folder')).toContainText('pack-src/ores/smooth_stone/texture.png');
    expect([...readZip((await save(page, '#sprites-gif-zip')).bytes).keys()]).toEqual(['ores/smooth_stone/texture.png', 'ores/smooth_stone/texture.png.mcmeta']);

    // The old name stays available
    await page.locator('#sprites-gif-name').selectOption('gif');
    await expect(page.locator('#sprites-gif-png-name')).toHaveText('anim_spritesheet.png');
    expect((await save(page, '#sprites-gif-download')).name).toBe('anim_spritesheet.png');
    await expectClean(page, problems);
  });

  test('non-square GIF: warning, then square frames by padding or stretching', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    // 8x4 frames, top row palette 0 (red), rest palette 1 (green)
    const frames = [0, 1].map(() => ({ pixels: (x, y) => (y === 0 ? 0 : 1), delayCs: 10 }));
    await loadGif(page, 'large.gif', makeGif(8, 4, PALETTE, frames));
    await expect(page.locator('#sprites-gif-square')).toBeVisible();
    await expect(page.locator('#sprites-gif-info')).toContainText('sortie 8×8 px');

    await page.locator('#sprites-gif-square-pad').click();
    await expect(page.locator('#sprites-gif-mode')).toHaveValue('pad');
    await expect(page.locator('#sprites-gif-square')).toHaveCount(0);
    await expect(page.locator('#sprites-gif-info')).toContainText('sortie 8×16 px');
    await convert(page);
    await page.waitForFunction(() => document.getElementById('sprites-gif-preview')?.naturalHeight === 16);
    const [top, firstRow, body, frame2Row] = await previewPixels(page, [[3, 0], [3, 2], [3, 3], [3, 10]]);
    expect(top[3]).toBe(0);                     // transparent margin above (dy = 2)
    expect(firstRow).toEqual([255, 0, 0, 255]);  // the GIF's first row lands at y = 2
    expect(body).toEqual([0, 255, 0, 255]);
    expect(frame2Row).toEqual([255, 0, 0, 255]); // second frame starts at y = 8 (+2)

    // Back to the free size: the warning offers the other square mode
    await page.locator('#sprites-gif-mode').selectOption('free');
    await expect(page.locator('#sprites-gif-square')).toBeVisible();
    await page.locator('#sprites-gif-square-stretch').click();
    await expect(page.locator('#sprites-gif-mode')).toHaveValue('stretch');
    await expect(page.locator('#sprites-gif-info')).toContainText('sortie 8×16 px');
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Vérifier: ported from the old page's checker flow
 * ========================================================================= */
test.describe('checker: flows of the old page', () => {
  test('drop zone: PNG + mcmeta, report and animated preview', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await openTab(page, 'verify');
    await expect(page.locator('#sprites-verify-files')).toHaveText('Aucun fichier.');
    await expect(page.locator('#sprites-verify-summary')).toHaveText('En attente d’une texture.');
    const strip = stripPng(16, 16, 4);
    await page.locator('#sprites-verify-file').setInputFiles([
      pngFile('texture.png', strip),
      jsonFile('texture.png.mcmeta', '{"animation":{"frametime":4,"interpolate":true}}'),
    ]);
    await expect(page.locator('#sprites-verify-summary')).toContainText('✅ Valide');
    await expect(page.locator('#sprites-verify-files')).toHaveText('texture.png + texture.png.mcmeta');
    await expect(page.locator('#sprites-verify-sequence')).toHaveText('Séquence : 0(4t) → 1(4t) → 2(4t) → 3(4t)');
    expect(await page.locator('#sprites-verify-canvas').evaluate((c) => [c.width, c.height, c.style.width])).toEqual([16, 16, '192px']);
    await expect(page.locator('#sprites-verify-frame')).toContainText('mélange', { timeout: 3000 });

    // A broken pair: index out of range, and the mcmeta named after another texture
    await page.locator('#sprites-verify-file').setInputFiles([
      pngFile('texture.png', strip),
      jsonFile('texture_2.png.mcmeta', '{"animation":{"frames":[0,7]}}'),
    ]);
    await expect(page.locator('#sprites-verify-summary')).toHaveText('❌ 2 erreur(s) : refusé par Minecraft 1.8.9 ou par BC.');
    await expect(page.locator('#sprites-verify-report li[data-level="error"]')).toHaveCount(2);
    await expect(page.locator('#sprites-verify-report')).toContainText('invalid frameindex 7');
    // The old report also cited a private source file next to this message; the public site does not.
    await expect(page.locator('#sprites-verify-report')).not.toContainText('.java');
    await expect(page.locator('#sprites-verify-report li[data-level="error"] span[aria-hidden="true"]').first()).toHaveText('❌');

    // The target folder changes the naming rules
    await page.locator('#sprites-verify-category').selectOption('ores');
    await page.locator('#sprites-verify-file').setInputFiles([
      pngFile('texture_1.png', strip),
      jsonFile('texture_1.png.mcmeta', '{"animation":{}}'),
    ]);
    await expect(page.locator('#sprites-verify-report')).toContainText('ne lit que texture.png');
    await expectClean(page, problems);
  });

  test('a category change checks the last files again; nothing to check says so', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await openTab(page, 'verify');
    await page.locator('#sprites-verify-file').setInputFiles([pngFile('texture_1.png', stripPng(16, 16, 2)), jsonFile('texture_1.png.mcmeta', '{"animation":{}}')]);
    await expect(page.locator('#sprites-verify-summary')).toContainText('✅');
    await page.locator('#sprites-verify-category').selectOption('ores');
    await expect(page.locator('#sprites-verify-report')).toContainText('ne lit que texture.png');
    await page.locator('#sprites-verify-file').setInputFiles([jsonFile('notes.txt', 'x')]);
    await expect(page.locator('#sprites-verify-summary')).toHaveText('❌ Déposez un .png et/ou un .png.mcmeta.');
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Animer un item: ported from the old forge's "noms et zip BC" flows
 * ========================================================================= */
test.describe('forge: flows of the old page', () => {
  async function openForge(page) {
    await open(page);
    await expect(page.locator('#sprites-forge-id')).toHaveValue('pioche_sanguinaire');
  }

  test('defaults to texture.png + texture.png.mcmeta with the BC folder hint', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openForge(page);
    await expect(page.locator('#sprites-forge-mcmeta-name')).toHaveText('texture.png.mcmeta');
    await expect(page.locator('#sprites-forge-folder')).toContainText('pack-src/items/pioche_sanguinaire/texture.png + texture.png.mcmeta');
    await expect(page.locator('#sprites-forge-square')).toBeHidden();
    expect((await save(page, '#sprites-forge-export-png')).name).toBe('texture.png');
    const meta = await save(page, '#sprites-forge-export-mcmeta');
    expect(meta.name).toBe('texture.png.mcmeta');
    expect(JSON.parse(meta.bytes.toString('utf8'))).toEqual({ animation: { frametime: 2, interpolate: false } });

    await page.locator('#sprites-forge-name').selectOption('numbered');
    await page.locator('#sprites-forge-n').fill('2');
    await expect(page.locator('#sprites-forge-mcmeta-name')).toHaveText('texture_2.png.mcmeta');
    expect((await save(page, '#sprites-forge-export-png')).name).toBe('texture_2.png');

    await page.locator('#sprites-forge-name').selectOption('item');
    expect((await save(page, '#sprites-forge-export-png')).name).toBe('pioche_sanguinaire.png');
    await expectClean(page, problems);
  });

  test('zip <category>/<id>/texture.png(+.mcmeta), id validated like an entry id', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openForge(page);
    await page.locator('#sprites-forge-id').fill('Pioche Rouge');
    await expect(page.locator('#sprites-forge-id-error')).toContainText('identifiant invalide');
    await expect(page.locator('#sprites-forge-zip')).toBeDisabled();
    await page.locator('#sprites-forge-id').fill('pioche_rouge');
    await page.locator('#sprites-forge-category').selectOption('wings');
    await expect(page.locator('#sprites-forge-folder')).toContainText('pack-src/wings/pioche_rouge/texture.png');
    const zip = await save(page, '#sprites-forge-zip');
    expect(zip.name).toBe('pioche_rouge.zip');
    const entries = readZip(zip.bytes);
    expect([...entries.keys()]).toEqual(['wings/pioche_rouge/texture.png', 'wings/pioche_rouge/texture.png.mcmeta']);
    const strip = entries.get('wings/pioche_rouge/texture.png');
    expect(strip.readUInt32BE(16)).toBe(32);
    expect(strip.readUInt32BE(20)).toBe(320); // 10 frames of 32x32
    expect(JSON.parse(entries.get('wings/pioche_rouge/texture.png.mcmeta').toString('utf8')).animation.frametime).toBe(2);

    await page.locator('#sprites-forge-category').selectOption('ores');
    await expect(page.locator('#sprites-forge-id')).toHaveValue('');
    await expect(page.locator('#sprites-forge-id-error')).toContainText('bloc hôte');
    await expect(page.locator('#sprites-forge-name option[value="numbered"]')).toHaveJSProperty('disabled', true);
    await page.locator('#sprites-forge-id').fill('oak_wood');
    expect([...readZip((await save(page, '#sprites-forge-zip')).bytes).keys()]).toEqual(['ores/oak_wood/texture.png', 'ores/oak_wood/texture.png.mcmeta']);
    await expectClean(page, problems);
  });

  test('a non-square image is flagged for 1.8 square frames', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openForge(page);
    await page.locator('#sprites-forge-file').setInputFiles(pngFile('Large Item.png', stripPng(16, 8, 1)));
    await expect(page.locator('#sprites-forge-square')).toBeVisible();
    await expect(page.locator('#sprites-forge-square')).toContainText('16×8 non carrée');
    await expect(page.locator('#sprites-forge-id')).toHaveValue('large_item');
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Phone width (ported from the old spec's 390 px checks, on the new screen)
 * ========================================================================= */
test('phone: GIF export panel and checker report stay inside 390px', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const problems = watch(page, baseURL);
  await open(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await loadGif(page, 'aile_animee.gif', makeGif(8, 4, PALETTE, solidFrames([10, 20])));
  await convert(page);
  await page.locator('#sprites-gif-verify').click();
  await expect(page.locator('#sprites-verify-summary')).toContainText('❌'); // 8x4 frames are not square
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  for (const tab of ['forge', 'gif', 'verify', 'palette']) {
    await openTab(page, tab);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), tab).toBeLessThanOrEqual(0);
  }
  await expectClean(page, problems);
  await context.close();
});

/* =========================================================================
 * Parity with the old pages: same input, same file names and bytes
 * ========================================================================= */
test.describe('parity with the old pages', () => {
  // Two pages per case, several cases each, and the old page fetches its libraries from outside.
  test.describe.configure({ timeout: 120_000 });

  /** The old page in its own context: it loads its GIF decoder from outside, which the new screen never does. */
  async function oldPage(browser, url, ready) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(url);
    await ready(page);
    return { context, page };
  }

  test('GIF: strip PNG bytes, .mcmeta bytes and zip entries match the old page', async ({ page, baseURL, browser }) => {
    const problems = watch(page, baseURL);
    const cases = [
      { name: 'Fée Ailes.gif', gif: makeGif(16, 16, PALETTE, solidFrames([10, 10, 10])), cat: 'wings', mode: 'free' },
      { name: 'flamme.gif', gif: makeGif(8, 8, PALETTE, solidFrames([10, 20, 3, 8, 0])), cat: 'items', mode: 'free', interpolate: true },
      { name: 'large.gif', gif: makeGif(8, 4, PALETTE, [0, 1, 2].map((i) => ({ pixels: (x, y) => (x + y + i) % 4, delayCs: 7 }))), cat: 'auras', mode: 'pad', size: ['5', '3'] },
      { name: 'stretch.gif', gif: makeGif(6, 3, PALETTE, solidFrames([4, 4])), cat: 'items', mode: 'stretch', size: ['12', '6'] },
      // Downscales whose pixel centres land on source edges (the canvas takes the lower pixel there).
      ...[[12, 12, '9', '9', 'free'], [10, 6, '4', '7', 'stretch'], [7, 5, '3', '3', 'pad'], [5, 5, '16', '16', 'free']].map(([w, h, ow, oh, mode], k) => ({
        name: `scale_${String(k)}.gif`,
        gif: makeGif(w, h, PALETTE, [0, 1].map((i) => ({ pixels: (x, y) => (x * 3 + y * 5 + i) % 4, delayCs: 6 }))),
        cat: 'items', mode, size: [ow, oh],
      })),
    ];
    const old = await oldPage(browser, '/gif_to_spritesheet.html', (p) => p.waitForFunction(() => typeof window.Mcmeta !== 'undefined'));
    await open(page);
    for (const c of cases) {
      const want = await test.step(`old page: ${c.name}`, async () => {
        await old.page.locator('#file-input').setInputFiles(gifFile(c.name, c.gif));
        await expect(old.page.locator('#settings-panel')).toBeVisible();
        if (c.size) { await old.page.locator('#width-input').fill(c.size[0]); await old.page.locator('#height-input').fill(c.size[1]); }
        await old.page.locator('#frame-mode').selectOption(c.mode);
        await old.page.locator('#convert-btn').click();
        await expect(old.page.locator('#result-section')).toBeVisible();
        // The old page shows its export settings only once the strip exists.
        await old.page.locator('#bc-category').selectOption(c.cat);
        await old.page.locator('#mcmeta-interpolate').setChecked(Boolean(c.interpolate));
        await expect(old.page.locator('#download-zip')).toBeEnabled();
        return { png: await save(old.page, '#download-btn'), meta: await save(old.page, '#download-mcmeta'), zip: await save(old.page, '#download-zip') };
      });

      const got = await test.step(`new screen: ${c.name}`, async () => {
        await loadGif(page, c.name, c.gif);
        if (c.size) { await page.locator('#sprites-gif-width').fill(c.size[0]); await page.locator('#sprites-gif-height').fill(c.size[1]); }
        await page.locator('#sprites-gif-mode').selectOption(c.mode);
        await page.locator('#sprites-gif-category').selectOption(c.cat);
        await page.locator('#sprites-gif-interpolate').setChecked(Boolean(c.interpolate));
        await convert(page);
        return { png: await save(page, '#sprites-gif-download'), meta: await save(page, '#sprites-gif-save-mcmeta'), zip: await save(page, '#sprites-gif-zip') };
      });

      expect(got.png.name, c.name).toBe(want.png.name);
      expect(got.png.bytes.equals(want.png.bytes), `${c.name}: PNG bytes`).toBe(true);
      expect(got.meta.name).toBe(want.meta.name);
      expect(got.meta.bytes.equals(want.meta.bytes), `${c.name}: .mcmeta bytes`).toBe(true);
      expect(got.zip.name).toBe(want.zip.name);
      // Same entries, names and data; only the stored date differs (the old page stamped the current time).
      const a = readZip(got.zip.bytes), b = readZip(want.zip.bytes);
      expect([...a.keys()]).toEqual([...b.keys()]);
      for (const [k, v] of b) expect(a.get(k).equals(v), `${c.name}: ${k}`).toBe(true);
    }
    await old.context.close();
    await expectClean(page, problems);
  });

  test('checker: same summary, report lines and sequence as the old page', async ({ page, baseURL, browser }) => {
    const problems = watch(page, baseURL);
    const strip = stripPng(16, 16, 4);
    const cases = [
      { cat: '', files: [pngFile('texture.png', strip), jsonFile('texture.png.mcmeta', '{"animation":{"frametime":4,"interpolate":true}}')] },
      { cat: '', files: [pngFile('texture.png', strip), jsonFile('texture_2.png.mcmeta', '{"animation":{"frames":[0,7]}}')] },
      { cat: 'ores', files: [pngFile('texture_1.png', strip), jsonFile('texture_1.png.mcmeta', '{"animation":{}}')] },
      { cat: 'items', files: [jsonFile('texture.png.mcmeta', '{"animation":{"frametime":0,"width":"x"}}')] },
      { cat: 'wings', files: [pngFile('texture_3.png', stripPng(16, 8, 3))] },
      { cat: '', files: [pngFile('texture.png', Buffer.from('not a png')), jsonFile('texture.png.mcmeta', '{oops')] },
    ];
    const old = await oldPage(browser, '/gif_to_spritesheet.html', (p) => p.waitForFunction(() => typeof window.Mcmeta !== 'undefined'));
    await open(page);
    await openTab(page, 'verify');
    const read = (p, prefix) => p.evaluate((pre) => ({
      summary: document.getElementById(pre + 'summary').textContent,
      files: document.getElementById(pre + 'files').textContent,
      sequence: document.getElementById(pre + 'sequence').textContent,
      report: [...document.querySelectorAll('#' + pre + 'report li')].map((li) => li.dataset.level + ' ' + li.children[0].textContent + ' ' + li.children[1].childNodes[0].textContent),
    }), prefix);
    for (const c of cases) {
      await old.page.locator('#verify-category').selectOption(c.cat);
      await old.page.locator('#verify-input').setInputFiles(c.files);
      await page.locator('#sprites-verify-category').selectOption(c.cat);
      await page.locator('#sprites-verify-file').setInputFiles(c.files);
      await expect(page.locator('#sprites-verify-summary')).not.toHaveText('En attente d’une texture.');
      await old.page.waitForFunction(() => document.getElementById('verify-summary').textContent !== "En attente d'une texture.");
      // Let both settle (the old page reads files asynchronously).
      await expect.poll(async () => JSON.stringify(await read(page, 'sprites-verify-'))).toBe(JSON.stringify(await read(old.page, 'verify-')));
    }
    await old.context.close();
    await expectClean(page, problems);
  });

  test('forge: strip pixels, .mcmeta bytes and zip match the old page for the demo items', async ({ page, baseURL, browser }) => {
    const problems = watch(page, baseURL);
    const old = await oldPage(browser, '/animforge.html', (p) => expect(p.locator('#txtBcId')).toHaveValue('pioche_sanguinaire'));
    await open(page);
    const steps = [
      { label: 'pickaxe defaults', old: async () => {}, now: async () => {} },
      {
        label: 'sword, embers, 16 frames, 3 ticks, interpolate',
        old: async (p) => {
          await p.locator('#btnDemoSword').click();
          await p.locator('[data-preset="rising_embers"]').click();
          await p.locator('#rngFrameCount').fill('16');
          await p.locator('#rngFrameTime').fill('3');
          await p.locator('#chkMcmetaInterpolate').check();
        },
        now: async (p) => {
          await p.locator('#sprites-forge-demo-sword').click();
          await p.locator('[data-preset="rising_embers"]').click();
          await p.locator('#sprites-forge-frames').fill('16');
          await p.locator('#sprites-forge-frametime').fill('3');
          await p.locator('#sprites-forge-interpolate').check();
        },
      },
    ];
    for (const s of steps) {
      await s.old(old.page);
      await s.now(page);
      const want = { png: await save(old.page, '#btnExportSpritesheet'), meta: await save(old.page, '#btnDownloadMcmeta'), zip: await save(old.page, '#btnBcZip') };
      const got = { png: await save(page, '#sprites-forge-export-png'), meta: await save(page, '#sprites-forge-export-mcmeta'), zip: await save(page, '#sprites-forge-zip') };
      expect(got.png.name, s.label).toBe(want.png.name);
      expect(await decodeOnPage(page, got.png.bytes), `${s.label}: strip pixels`).toEqual(await decodeOnPage(page, want.png.bytes));
      expect(got.meta.name).toBe(want.meta.name);
      expect(got.meta.bytes.equals(want.meta.bytes), `${s.label}: .mcmeta bytes`).toBe(true);
      expect(got.zip.name).toBe(want.zip.name);
      const a = readZip(got.zip.bytes), b = readZip(want.zip.bytes);
      expect([...a.keys()]).toEqual([...b.keys()]);
      for (const [k, v] of b) {
        if (k.endsWith('.png')) expect(await decodeOnPage(page, a.get(k)), `${s.label}: ${k}`).toEqual(await decodeOnPage(page, v));
        else expect(a.get(k).equals(v), `${s.label}: ${k}`).toBe(true);
      }
    }
    await old.context.close();
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Refusals at the screen boundary
 * ========================================================================= */
test.describe('refusals', () => {
  for (const id of ['.', '..']) {
    test(`an id "${id}" names a special folder: refused before any zip (forge and GIF)`, async ({ page, baseURL }) => {
      const problems = watch(page, baseURL);
      let downloads = 0;
      page.on('download', () => { downloads++; });
      await open(page);
      await page.locator('#sprites-forge-id').fill(id);
      await expect(page.locator('#sprites-forge-id-error')).toContainText('dossier spécial');
      await expect(page.locator('#sprites-forge-zip')).toBeDisabled();
      await expect(page.locator('#sprites-forge-folder')).not.toContainText(`items/${id}/`);

      await loadGif(page, 'anim.gif', makeGif(8, 8, PALETTE, solidFrames([10, 10])));
      await convert(page);
      await page.locator('#sprites-gif-id').fill(id);
      await expect(page.locator('#sprites-gif-id-error')).toContainText('dossier spécial');
      await expect(page.locator('#sprites-gif-zip')).toBeDisabled();
      expect(downloads).toBe(0);
      await expectClean(page, problems);
    });
  }

  test('a corrupt GIF, an oversized GIF and a GIF over the frame limit are refused with a message', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await openTab(page, 'gif');
    await page.locator('#sprites-gif-file').setInputFiles(gifFile('casse.gif', Buffer.from('not a GIF at all')));
    await expect(page.locator('#sprites-gif-error')).toHaveText('Erreur : Impossible de lire ce fichier GIF. Il est peut-être corrompu.');
    await expect(page.locator('#sprites-gif-settings')).toHaveCount(0);

    // Logical screen of 4096 x 1: over the 2048 px side, refused from the header before any frame is decoded.
    const wide = makeGif(1, 1, PALETTE, solidFrames([10]));
    wide.writeUInt16LE(4096, 6);
    await page.locator('#sprites-gif-file').setInputFiles(gifFile('large.gif', wide));
    await expect(page.locator('#sprites-gif-error')).toContainText('2048');
    await expect(page.locator('#sprites-gif-settings')).toHaveCount(0);

    const many = makeGif(1, 1, PALETTE, solidFrames(Array.from({ length: 513 }, () => 1)));
    await page.locator('#sprites-gif-file').setInputFiles(gifFile('long.gif', many));
    await expect(page.locator('#sprites-gif-error')).toContainText('512');
    await expect(page.locator('#sprites-gif-settings')).toHaveCount(0);
    await expectClean(page, problems);
  });

  test('a strip over the size limit gives the old page\'s message before drawing; the tab stays responsive', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadGif(page, 'anim.gif', makeGif(8, 8, PALETTE, solidFrames([10, 10])));
    await page.locator('#sprites-gif-width').fill('20000');
    await page.locator('#sprites-gif-height').fill('20000');
    await page.locator('#sprites-gif-convert').click();
    await expect(page.locator('#sprites-gif-error')).toHaveText('Erreur : SpriteSheet trop grand (20000x40000 px). Réduisez la taille.');
    await expect(page.locator('#sprites-gif-download')).toHaveCount(0);
    expect(await page.evaluate(() => 1 + 1)).toBe(2);
    await expectClean(page, problems);
  });

  test('an image over 512 px is refused by the forge, a huge texture by the checker, a big .mcmeta too', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.locator('#sprites-forge-file').setInputFiles(pngFile('grand.png', png(600, 16, () => [10, 20, 30, 255])));
    await expect(page.locator('#sprites-forge-notices')).toContainText('600×16 px, au plus 512 px de côté');
    await expect(page.locator('#sprites-forge-id')).toHaveValue('pioche_sanguinaire');

    await openTab(page, 'verify');
    // Only the header is read: a 20000 x 20000 PNG is refused before decoding.
    const huge = png(1, 1, () => [0, 0, 0, 255]);
    huge.writeUInt32BE(20000, 16); huge.writeUInt32BE(20000, 20);
    await page.locator('#sprites-verify-file').setInputFiles(pngFile('texture.png', huge));
    await expect(page.locator('#sprites-verify-summary')).toContainText('20000×20000 px, au plus 16384 px de côté');
    await page.locator('#sprites-verify-file').setInputFiles(jsonFile('texture.png.mcmeta', ' '.repeat(1024 * 1024 + 1)));
    await expect(page.locator('#sprites-verify-summary')).toHaveText('❌ « texture.png.mcmeta » : plus de 1 Mo, ce n\'est pas un .mcmeta.');
    await expectClean(page, problems);
  });

  test('the checker refuses a JPEG named .png that decodes over 16384 px, before drawing it', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await openTab(page, 'verify');
    // A 16400 x 1 JPEG made by the browser itself: no PNG header, so only its decoded size can tell.
    const jpeg = Buffer.from(await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(16400, 1);
      canvas.getContext('2d')?.fillRect(0, 0, 16400, 1);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg' });
      return [...new Uint8Array(await blob.arrayBuffer())];
    }));
    expect(jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    await page.locator('#sprites-verify-file').setInputFiles(pngFile('texture.png', jpeg));
    await expect(page.locator('#sprites-verify-summary')).toHaveText('❌ « texture.png » : 16400×1 px, au plus 16384 px de côté et 16777216 pixels.');
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Shared state: newest load wins, leaving and coming back, the player loop
 * ========================================================================= */
test.describe('shared state', () => {
  test('a newer GIF cancels the older one still decoding', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await openTab(page, 'gif');
    const slow = makeGif(64, 64, PALETTE, solidFrames(Array.from({ length: 400 }, () => 5)));
    await page.locator('#sprites-gif-file').setInputFiles(gifFile('lent.gif', slow));
    await page.locator('#sprites-gif-file').setInputFiles(gifFile('rapide.gif', makeGif(8, 8, PALETTE, solidFrames([10, 10]))));
    await expect(page.locator('#sprites-gif-info')).toHaveText('2 frame(s) · 8×8 px → sortie 8×16 px');
    await expect(page.locator('#sprites-gif-file-name')).toHaveText('Fichier sélectionné : rapide.gif');
    // The older decode never lands afterwards.
    await page.waitForTimeout(1500);
    await expect(page.locator('#sprites-gif-info')).toHaveText('2 frame(s) · 8×8 px → sortie 8×16 px');
    await expect(page.locator('#sprites-gif-id')).toHaveValue('rapide');
    await expectClean(page, problems);
  });

  test('leaving the screen and coming back keeps the work of every tab', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.locator('#sprites-forge-id').fill('ma_pioche');
    await page.locator('[data-preset="cryo_orbit"]').click();
    await loadGif(page, 'anim.gif', makeGif(8, 8, PALETTE, solidFrames([10, 20])));
    await convert(page);
    await page.locator('#sprites-gif-id').fill('mon_anim');
    await page.locator('#sprites-gif-verify').click();
    await expect(page.locator('#sprites-verify-summary')).toContainText('✅');

    await page.goto('/next/#/', { waitUntil: 'load' });
    await expect(page.locator('main h1')).toHaveText('Atelier');
    await page.goBack();
    await expect(page.locator('main h1')).toHaveText('Sprites et animations');
    await expect(page.locator('#sprites-tab-verify')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#sprites-verify-summary')).toContainText('✅');
    await expect(page.locator('#sprites-verify-sequence')).toHaveText('Séquence : 0(2t) → 1(4t)');
    await openTab(page, 'gif');
    await expect(page.locator('#sprites-gif-id')).toHaveValue('mon_anim');
    await expect(page.locator('#sprites-gif-download')).toBeVisible();
    await openTab(page, 'forge');
    await expect(page.locator('#sprites-forge-id')).toHaveValue('ma_pioche');
    await expect(page.locator('#sprites-forge-particle-mode')).toHaveValue('orbit');
    await expectClean(page, problems);
  });

  test('the players run on animation frames and stop when the screen is left', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      window.__rafCalls = 0;
      window.requestAnimationFrame = (cb) => { window.__rafCalls++; return raf(cb); };
    });
    await open(page);
    // The forge preview plays: its frame label moves.
    const first = await page.locator('#sprites-forge-frame').textContent();
    await expect(page.locator('#sprites-forge-frame')).not.toHaveText(first ?? '', { timeout: 3000 });
    await page.locator('#sprites-forge-play').click();
    await expect(page.locator('#sprites-forge-play')).toHaveText('▶ Lecture');
    const paused = await page.locator('#sprites-forge-frame').textContent();
    await page.waitForTimeout(400);
    await expect(page.locator('#sprites-forge-frame')).toHaveText(paused ?? '');
    await page.locator('#sprites-forge-next').click();
    await expect(page.locator('#sprites-forge-frame')).not.toHaveText(paused ?? '');

    await page.evaluate(() => { location.hash = '#/'; });
    await expect(page.locator('main h1')).toHaveText('Atelier');
    await page.waitForTimeout(200);
    const before = await page.evaluate(() => window.__rafCalls);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__rafCalls)).toBe(before);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Text shown as text, keyboard use, touch targets
 * ========================================================================= */
test.describe('text, keyboard and touch', () => {
  test('file names and ids are shown as text, never as markup', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    page.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); void d.dismiss(); });
    await open(page);
    const evil = '<img src=x onerror=alert(1)>';
    await loadGif(page, `${evil}.gif`, makeGif(8, 8, PALETTE, solidFrames([10])));
    await expect(page.locator('#sprites-gif-file-name')).toHaveText(`Fichier sélectionné : ${evil}.gif`);
    await convert(page);
    await page.locator('#sprites-gif-name').selectOption('gif');
    await expect(page.locator('#sprites-gif-png-name')).toHaveText(`${evil}_spritesheet.png`);
    await page.locator('#sprites-gif-id').fill('<b>gras</b>');
    await expect(page.locator('#sprites-gif-zip')).toHaveText('⬇ Zip BC (items/<b>gras</b>/)');
    await expect(page.locator('#sprites-gif-id-error')).toBeVisible();

    await openTab(page, 'verify');
    await page.locator('#sprites-verify-file').setInputFiles([pngFile(`${evil}.png`, stripPng(16, 16, 1)), jsonFile(`<i>x</i>.png.mcmeta`, '{"animation":{}}')]);
    await expect(page.locator('#sprites-verify-files')).toHaveText(`${evil}.png + <i>x</i>.png.mcmeta`);
    await expect(page.locator('#sprites-verify-report')).toContainText(evil);
    expect(await page.locator('main img:not(#sprites-gif-preview), main b, main i').count()).toBe(0);
    await expectClean(page, problems);
  });

  test('tabs follow the keyboard (arrows, Home, End) and file pickers open from the keyboard', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.locator('#sprites-tab-forge').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#sprites-tab-gif')).toBeFocused();
    await expect(page.locator('#sprites-panel-gif')).toBeVisible();
    await expect(page.locator('#sprites-panel-forge')).toBeHidden();
    await page.keyboard.press('End');
    await expect(page.locator('#sprites-tab-palette')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#sprites-tab-verify')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#sprites-tab-forge')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#sprites-tab-palette')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(page.locator('#sprites-tab-forge')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);

    for (const [tab, input] of [['forge', '#sprites-forge-file'], ['gif', '#sprites-gif-file'], ['verify', '#sprites-verify-file'], ['palette', '#palette-file-1'], ['palette', '#palette-file-2']]) {
      await openTab(page, tab);
      await page.locator(input).focus();
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Space')]);
      expect(chooser.isMultiple()).toBe(tab === 'verify');
    }

    // The forge player answers the keyboard too.
    await openTab(page, 'forge');
    await page.locator('#sprites-forge-play').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#sprites-forge-play')).toHaveText('▶ Lecture');
    await expectClean(page, problems);
  });

  test('every control of each tab is at least 44 px in both directions', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadGif(page, 'large.gif', makeGif(8, 4, PALETTE, solidFrames([10, 20])));
    await convert(page);
    await page.locator('#sprites-gif-name').selectOption('numbered');
    await page.locator('#sprites-gif-verify').click();
    await expect(page.locator('#sprites-verify-summary')).toContainText('❌');
    for (const tab of ['forge', 'gif', 'verify', 'palette']) {
      await openTab(page, tab);
      const small = await page.locator(`#sprites-panel-${tab}`).evaluate((panel) => {
        const out = [];
        const controls = panel.querySelectorAll('button, select, input:not([type="checkbox"]):not([type="file"]):not(.sr-only), label:has(> input[type="checkbox"]), input[type="file"] + label');
        for (const el of controls) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue; // not shown
          if (r.width < 44 || r.height < 44) out.push(`${el.tagName.toLowerCase()}#${el.id || el.getAttribute('for') || el.textContent.trim().slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        return out;
      });
      expect(small, tab).toEqual([]);
    }
    await expect(page.locator('#sprites-tab-forge')).toHaveCSS('min-height', '44px');
    await expectClean(page, problems);
  });
});
