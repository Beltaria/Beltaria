// The "Palette" tab of the "Sprites et animations" screen (next/#/sprites): the PixelPalette Studio page
// rebuilt on the shared rules (src/rules/palette). The first blocks port the old page's interface flows;
// then parity against the old page (driven in its own browser context, where its outside requests are
// answered empty), the refusals at the screen boundary, shared state, keyboard and phone width. Every
// test on the new screen ends with no error, no request outside the origin and no horizontal scroll at
// 390 px. Every PNG here is invented and built by the test.
const { test, expect } = require('@playwright/test');
const zlib = require('zlib');

const SCREEN = '/next/#/sprites';
const OLD = '/pixelpalette_studio.html';

/* ---------- node-side builders (independent of either page) ---------- */

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** RGBA PNG, 8 bits, filter 0; px is a list of [r, g, b, a] in reading order. */
function png(w, h, px) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = y * (w * 4 + 1) + 1 + x * 4;
      const [r, g, b, a] = px(x, y);
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A PNG whose header announces w x h with no pixel data: only a header check can refuse it cheaply. */
function headerOnlyPng(w, h) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IEND', Buffer.alloc(0))]);
}

const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const fromList = (w, list) => (x, y) => list[y * w + x];

// The old spec's fixtures. A (image 1), 5x2: dark red, red, light red, transparent, blue / blue, blue,
// red at alpha 15 (ignored), red at alpha 16 (kept), blue. B (image 2), 3x1: three purples.
const A = [
  [...rgb('#3C0000'), 255], [...rgb('#960000'), 255], [...rgb('#FF6464'), 255], [0, 0, 0, 0], [...rgb('#0000FF'), 255],
  [...rgb('#0000FF'), 255], [...rgb('#0000FF'), 255], [255, 0, 0, 15], [255, 0, 0, 16], [...rgb('#0000FF'), 255],
];
const B = [[...rgb('#400080'), 255], [...rgb('#8000FF'), 255], [...rgb('#D0A0FF'), 255]];
const RED3 = ['#960000', '#FF6464', '#FF0000'];
const pngA = () => png(5, 2, fromList(5, A));
const pngB = () => png(3, 1, fromList(3, B));
const file = (name, buffer, mimeType = 'image/png') => ({ name, mimeType, buffer });

function fnv(arr) { let h = 2166136261; for (const b of arr) { h ^= b; h = Math.imul(h, 16777619) >>> 0; } return h; }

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

/** No error so far, no outside request, and no horizontal scroll at 390 px. */
async function expectClean(page, problems) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 800 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.setViewportSize(size);
  expect(problems).toEqual([]);
}

async function open(page) {
  await page.goto(SCREEN, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText('Sprites et animations');
  await page.locator('#sprites-tab-palette').click();
  await expect(page.locator('#sprites-panel-palette')).toBeVisible();
}

const status = (page) => page.locator('#palette-status');

async function load(page, slot, f) {
  await page.locator(`#palette-file-${String(slot)}`).setInputFiles(f);
}

async function loadAB(page, name1 = 'blade.PNG') {
  await load(page, 1, file(name1, pngA()));
  await expect(status(page)).toHaveText('Image 1 importée (5×2 px — 5 couleurs)');
  await load(page, 2, file('ramp.png', pngB()));
  await expect(status(page)).toHaveText('Image 2 importée (3×1 px — 3 couleurs)');
}

/** Selects exactly these image 1 colours through the swatches, as a user would. */
async function select1(page, hexes) {
  await page.locator('#palette-deselect-all').click();
  for (const hex of hexes) await page.locator(`#palette-swatches-1 [data-hex="${hex}"]`).click();
  await expect(page.locator('#palette-count-1')).toHaveText(String(hexes.length));
}

async function downloadBuffer(dl) {
  const chunks = [];
  for await (const c of await dl.createReadStream()) chunks.push(c);
  return Buffer.concat(chunks);
}

async function save(page, selector) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), page.locator(selector).click()]);
  return { name: dl.suggestedFilename(), bytes: await downloadBuffer(dl) };
}

async function canvasData(page, id) {
  return page.locator(`#${id}`).evaluate((c) => Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data));
}

/** Decodes PNG bytes on a page: { w, h, data } with exact RGBA bytes. */
async function decodePng(page, buf) {
  return page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bin], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    return { w: bmp.width, h: bmp.height, data: Array.from(g.getImageData(0, 0, bmp.width, bmp.height).data) };
  }, buf.toString('base64'));
}

/** The old page in its own context; its framework script and font stylesheet are answered empty. */
async function oldPage(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route((url) => !/^http:\/\/127\.0\.0\.1[:/]/.test(url.href), (route) => route.fulfill({ status: 200, body: '' }));
  await page.goto(OLD);
  await page.waitForFunction(() => typeof state !== 'undefined' && state.img1Data && state.img2Data);
  return { context, page };
}

async function oldLoad(page, slot, f, w, h) {
  await page.setInputFiles(`#fileInput${String(slot)}`, f);
  await expect.poll(() => page.evaluate(([s, w2, h2]) => {
    const d = s === 1 ? state.img1Data : state.img2Data;
    return d.width === w2 && d.height === h2;
  }, [slot, w, h])).toBe(true);
}

/* =========================================================================
 * Flows of the old page
 * ========================================================================= */
test.describe('palette: flows of the old page', () => {
  test('starts on the demo: 32x32 sprites, 12 and 17 colours, default controls, demo download', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await expect(page.locator('#palette-total-1')).toHaveText('12 couleurs uniques');
    await expect(page.locator('#palette-swatches-1 > button')).toHaveCount(12);
    await expect(page.locator('#palette-swatches-2 > button')).toHaveCount(17);
    expect(await page.locator('#palette-canvas-1').evaluate((c) => [c.width, c.height])).toEqual([32, 32]);
    await expect(page.locator('#palette-tolerance-value')).toHaveText('Exact (0)');
    await expect(page.locator('#palette-hueShiftDeg-value')).toHaveText('6°');
    await expect(page.locator('#palette-undo')).toBeDisabled();
    await expect(page.locator('#palette-name')).toHaveValue('dims');
    const { name, bytes } = await save(page, '#palette-download');
    expect(name).toBe('pixelpalette_32x32.png');
    const img = await decodePng(page, bytes);
    expect([img.w, img.h]).toEqual([32, 32]);
    // The old page's recorded hash of its demo download (tests/pixelpalette.spec.js).
    expect(fnv(img.data)).toBe(1814421290);
    await expect(status(page)).toHaveText('PNG exporté en 32×32 px : pixelpalette_32x32.png');
    await expectClean(page, problems);
  });

  test('imports, selection, original name, recoloured pixels; transparent pixel kept', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadAB(page, 'blade.jpeg');
    await expect(page.locator('#palette-name')).toHaveValue('original');
    await expect(page.locator('#palette-name option[value="original"]')).toHaveText("Nom d'origine (blade.png)");
    await select1(page, RED3);
    const { name, bytes } = await save(page, '#palette-download');
    expect(name).toBe('blade.png');
    const img = await decodePng(page, bytes);
    expect([img.w, img.h]).toEqual([5, 2]);
    expect(img.data).toEqual(await canvasData(page, 'palette-canvas-result'));
    expect(img.data.slice(4, 8)).toEqual([54, 14, 114, 255]);
    expect(img.data.slice(12, 16)).toEqual([0, 0, 0, 0]);
    await page.locator('#palette-name').selectOption('dims');
    expect((await save(page, '#palette-download')).name).toBe('pixelpalette_5x2.png');
    await expectClean(page, problems);
  });

  test('apply needs a selection; apply bakes, undo and reset restore; Ctrl+Z does nothing', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadAB(page);
    await page.locator('#palette-deselect-all').click();
    await page.locator('#palette-apply').click();
    await expect(status(page)).toHaveText("Sélectionnez d'abord des couleurs à remplacer sur l'Image 1.");
    await expect(page.locator('#palette-undo')).toBeDisabled();

    await select1(page, RED3);
    const recoloured = await canvasData(page, 'palette-canvas-result');
    await page.locator('#palette-apply').click();
    await expect(status(page)).toHaveText("Modifications appliquées ! Sélectionnez d'autres couleurs sur l'Image 1 pour continuer.");
    await expect(page.locator('#palette-undo')).toBeEnabled();
    await expect(page.locator('#palette-count-1')).toHaveText('0');
    expect(await canvasData(page, 'palette-canvas-1')).toEqual(recoloured);

    // No keyboard shortcut, as on the old page: Ctrl+Z leaves the baked image and the history alone.
    await page.keyboard.press('Control+z');
    await page.locator('main h1').focus();
    await page.keyboard.press('Control+z');
    expect(await canvasData(page, 'palette-canvas-1')).toEqual(recoloured);
    await expect(page.locator('#palette-undo')).toBeEnabled();

    await page.locator('#palette-undo').click();
    await expect(status(page)).toHaveText('Étape précédente restaurée.');
    expect(await canvasData(page, 'palette-canvas-1')).toEqual(A.flat());
    await expect(page.locator('#palette-undo')).toBeDisabled();

    await select1(page, RED3);
    await page.locator('#palette-apply').click();
    await page.locator('#palette-reset-1').click();
    await expect(status(page)).toHaveText("Image 1 réinitialisée à l'original.");
    expect(await canvasData(page, 'palette-canvas-1')).toEqual(A.flat());
    await expectClean(page, problems);
  });

  test('canvas pick, tolerance, chips, invert and select all follow the old page', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadAB(page);
    await page.locator('#palette-deselect-all').click();
    // Pixel (1, 0) is #960000: one click selects it.
    const box = await page.locator('#palette-canvas-1').boundingBox();
    await page.locator('#palette-canvas-1').click({ position: { x: 1.5 * box.width / 5, y: 0.5 * box.height / 2 } });
    await expect(page.locator('#palette-count-1')).toHaveText('1');
    await expect(page.locator('#palette-swatches-1 [data-hex="#960000"]')).toHaveAttribute('aria-pressed', 'true');
    // The transparent pixel (3, 0) does nothing.
    await page.locator('#palette-canvas-1').click({ position: { x: 3.5 * box.width / 5, y: 0.5 * box.height / 2 } });
    await expect(page.locator('#palette-count-1')).toHaveText('1');
    await page.locator('#palette-select-all').click();
    await expect(page.locator('#palette-count-1')).toHaveText('5');
    await page.locator('#palette-invert').click();
    await expect(page.locator('#palette-count-1')).toHaveText('0');
    await page.locator('#palette-tolerance').fill('45');
    await expect(page.locator('#palette-tolerance-value')).toHaveText('ΔE ≤ 45');
    await page.locator('#palette-chips-1 > button').first().click();
    await expect(page.locator('#palette-chips-1 > button').first()).toHaveAttribute('aria-pressed', 'true');
    await expectClean(page, problems);
  });

  test('values outside a slider range are clamped by the control; reset restores the defaults', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.locator('#palette-lightnessOffset').fill('999');
    await expect(page.locator('#palette-lightnessOffset-value')).toHaveText('+40');
    await page.locator('#palette-contrastScale').fill('-5');
    await expect(page.locator('#palette-contrastScale-value')).toHaveText('40%');
    await page.locator('#palette-invert-gradient').click();
    await expect(page.locator('#palette-invert-gradient')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#palette-reset-sliders').click();
    await expect(page.locator('#palette-lightnessOffset-value')).toHaveText('0');
    await expect(page.locator('#palette-contrastScale-value')).toHaveText('100%');
    await expect(page.locator('#palette-invert-gradient')).toHaveAttribute('aria-pressed', 'false');
    await expectClean(page, problems);
  });

  test('hold to compare: mouse and keyboard show image 1 while held, the result on release', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadAB(page);
    await select1(page, RED3);
    const btn = page.locator('#palette-compare');
    await btn.hover();
    await page.mouse.down();
    await expect.poll(() => canvasData(page, 'palette-canvas-result')).toEqual(A.flat());
    await page.mouse.up();
    await expect.poll(async () => (await canvasData(page, 'palette-canvas-result')).slice(4, 8)).toEqual([54, 14, 114, 255]);
    await btn.focus();
    await page.keyboard.down('Space');
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => canvasData(page, 'palette-canvas-result')).toEqual(A.flat());
    await page.keyboard.up('Space');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await canvasData(page, 'palette-canvas-result')).slice(4, 8)).toEqual([54, 14, 114, 255]);
    await expectClean(page, problems);
  });

  test('image 2: mode buttons, "+ Couleur", clear; mapping override', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadAB(page);
    await page.locator('#palette-mode-manual').click();
    await expect(status(page)).toHaveText("Mode Pipette Manuelle : cliquez sur les couleurs souhaitées sur l'Image 2.");
    await expect(page.locator('#palette-mode-manual')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#palette-custom-colour').fill('#123456');
    await page.locator('#palette-add-colour').click();
    await page.locator('#palette-add-colour').click();
    await expect(page.locator('#palette-swatches-2 [data-hex="#123456"]')).toHaveCount(1);
    await expect(page.locator('#palette-swatches-2 [data-hex="#123456"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#palette-clear-2').click();
    await expect(page.locator('#palette-count-2')).toHaveText('0');
    await page.locator('#palette-mode-auto').click();
    await expect(page.locator('#palette-count-2')).not.toHaveText('0');

    await select1(page, ['#960000']);
    await page.locator('#palette-mapping li[data-src="#960000"] input[type="color"]').fill('#00ff00');
    await expect.poll(async () => (await canvasData(page, 'palette-canvas-result')).slice(4, 8)).toEqual([0, 255, 0, 255]);
    await expectClean(page, problems);
  });

  test('pasting an image while the tab is shown loads image 1; on another tab it does nothing here', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const paste = (b64) => page.evaluate((data) => {
      const bin = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bin], 'paste.png', { type: 'image/png' }));
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt }));
    }, b64);
    await paste(pngA().toString('base64'));
    await expect(status(page)).toHaveText('Image 1 importée (5×2 px — 5 couleurs)');
    await page.locator('#sprites-tab-verify').click();
    await paste(png(2, 2, () => [1, 2, 3, 255]).toString('base64'));
    await page.locator('#sprites-tab-palette').click();
    expect(await page.locator('#palette-canvas-1').evaluate((c) => [c.width, c.height])).toEqual([5, 2]);
    await expectClean(page, problems);
  });

  test('drop on each preview loads that slot', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const drop = async (id, buf, name) => {
      const dt = await page.evaluateHandle(([data, n]) => {
        const bin = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
        const t = new DataTransfer();
        t.items.add(new File([bin], n, { type: 'image/png' }));
        return t;
      }, [buf.toString('base64'), name]);
      await page.locator(`#${id}`).dispatchEvent('drop', { dataTransfer: dt });
    };
    await drop('palette-canvas-2', pngB(), 'ramp.png');
    await expect(status(page)).toHaveText('Image 2 importée (3×1 px — 3 couleurs)');
    await drop('palette-canvas-1', pngA(), 'blade.png');
    await expect(status(page)).toHaveText('Image 1 importée (5×2 px — 5 couleurs)');
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Parity with the old page: same input and actions, same downloaded bytes
 * ========================================================================= */
test.describe('palette: parity with the old page', () => {
  test.describe.configure({ timeout: 120_000 });

  test('demo, three-pass demo, fixtures with every mode and slider: same name and bytes', async ({ page, baseURL, browser }) => {
    const problems = watch(page, baseURL);
    const old = await oldPage(browser);
    await open(page);

    const compare = async (label) => {
      const want = await save(old.page, '#btnDownloadPng');
      const got = await save(page, '#palette-download');
      expect(got.name, label).toBe(want.name);
      expect((await decodePng(page, got.bytes)).data, label).toEqual((await decodePng(page, want.bytes)).data);
      expect(got.bytes.equals(want.bytes), `${label}: PNG bytes`).toBe(true);
    };

    await compare('demo');

    await old.page.click('#btnAutoThreePasses');
    await page.locator('#palette-three-passes').click();
    await expect(status(page)).toHaveText('Démo 3 passes appliquée : Lame Violette + Garde Or + Manche Rouge !');
    await compare('three passes');
    const three = await decodePng(page, (await save(page, '#palette-download')).bytes);
    expect(fnv(three.data)).toBe(1811408210);

    await oldLoad(old.page, 1, file('blade.PNG', pngA()), 5, 2);
    await oldLoad(old.page, 2, file('ramp.png', pngB()), 3, 1);
    await loadAB(page);
    await compare('fixtures, auto selection');

    await old.page.evaluate((h) => { state.selectedHex1 = new Set(h); renderPalette1UI(); updateResultAndUI(); }, RED3);
    await select1(page, RED3);
    const settings = [
      ['source_range', '12', '-20', '150', '20'],
      ['uniform', '-40', '50', '40', '0'],
      ['preserve_contrast', '7', '9', '180', '30'],
    ];
    for (const [mode, l, s, c, hue] of settings) {
      await old.page.selectOption('#selMappingMode', mode);
      await old.page.locator('#rngLightness').fill(l);
      await old.page.locator('#rngSaturation').fill(s);
      await old.page.locator('#rngContrast').fill(c);
      await old.page.locator('#rngHueShift').fill(hue);
      await page.locator('#palette-mode').selectOption(mode);
      await page.locator('#palette-lightnessOffset').fill(l);
      await page.locator('#palette-saturationOffset').fill(s);
      await page.locator('#palette-contrastScale').fill(c);
      await page.locator('#palette-hueShiftDeg').fill(hue);
      await compare(`${mode} ${l} ${s} ${c} ${hue}`);
    }
    await old.page.click('#btnInvertGradient');
    await page.locator('#palette-invert-gradient').click();
    await compare('inverted gradient');

    await old.page.click('#btnApplyStep');
    await page.locator('#palette-apply').click();
    await old.page.selectOption('#selDownloadName', 'dims');
    await page.locator('#palette-name').selectOption('dims');
    await compare('after apply, name by size');

    await old.context.close();
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Refusals at the screen boundary
 * ========================================================================= */
test.describe('palette: refusals', () => {
  test('not an image, undecodable, too large by header; nothing changes', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadAB(page);
    await load(page, 1, file('notes.txt', Buffer.from('hello'), 'text/plain'));
    await expect(status(page)).toHaveText('Veuillez sélectionner un fichier image valide (PNG, JPG, WebP, GIF).');
    await load(page, 2, file('broken.png', Buffer.from('not a png at all')));
    await expect(status(page)).toHaveText('Impossible de décoder cette image.');
    await load(page, 1, file('huge.png', headerOnlyPng(5000, 4000)));
    await expect(status(page)).toHaveText('Image trop grande ou sans dimensions (5000×4000 px, max 4096×4096 px).');
    expect(await page.locator('#palette-canvas-1').evaluate((c) => [c.width, c.height])).toEqual([5, 2]);
    expect(await page.locator('#palette-canvas-2').evaluate((c) => [c.width, c.height])).toEqual([3, 1]);
    await expectClean(page, problems);
  });

  test('image 2 with more than 65536 colours is refused (the old page froze or threw); 65536 is accepted', async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    const problems = watch(page, baseURL);
    await open(page);
    await loadAB(page);
    const distinct = (w, h) => png(w, h, (x, y) => { const i = y * w + x; return [i & 255, (i >> 8) & 255, (i >> 16) & 255, 255]; });
    await load(page, 2, file('many.png', distinct(257, 256)));
    await expect(status(page)).toHaveText('Image 2 refusée : 65792 couleurs uniques, au plus 65536 pour la rampe.', { timeout: 30_000 });
    expect(await page.locator('#palette-canvas-2').evaluate((c) => [c.width, c.height])).toEqual([3, 1]);
    await load(page, 2, file('limit.png', distinct(256, 256)));
    await expect(status(page)).toHaveText('Image 2 importée (256×256 px — 65536 couleurs)', { timeout: 30_000 });
    // The swatch list is capped; the rest is counted.
    await expect(page.locator('#palette-swatches-2 > button')).toHaveCount(512);
    await expect(page.locator('#sprites-panel-palette')).toContainText('… et 65024 autres');
    // The image is full: a new colour is refused, a known one is selected.
    await page.locator('#palette-custom-colour').fill('#fffffe');
    await page.locator('#palette-add-colour').click();
    await expect(status(page)).toHaveText('Image 2 refusée : 65537 couleurs uniques, au plus 65536 pour la rampe.');
    await expectClean(page, problems);
  });

  test('file names are shown as text, never as markup', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    page.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); void d.dismiss(); });
    await open(page);
    const evil = '<img src=x onerror=alert(1)>';
    await load(page, 1, file(`${evil}.png`, pngA()));
    await expect(page.locator('#palette-name option[value="original"]')).toHaveText(`Nom d'origine (${evil}.png)`);
    expect(await page.locator('#sprites-panel-palette img').count()).toBe(0);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Shared state, keyboard, phone
 * ========================================================================= */
test.describe('palette: state, keyboard and phone', () => {
  test('leaving the screen and coming back keeps the work', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadAB(page);
    await select1(page, RED3);
    await page.locator('#palette-hueShiftDeg').fill('20');
    await page.goto('/next/#/armor');
    await page.goto(SCREEN);
    await page.locator('#sprites-tab-palette').click();
    await expect(page.locator('#palette-count-1')).toHaveText('3');
    await expect(page.locator('#palette-hueShiftDeg-value')).toHaveText('20°');
    expect(await page.locator('#palette-canvas-1').evaluate((c) => [c.width, c.height])).toEqual([5, 2]);
    await expectClean(page, problems);
  });

  test('every control is reachable by Tab and works from the keyboard', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.locator('#palette-demo').focus();
    const reached = new Set();
    for (let i = 0; i < 200; i++) {
      await page.keyboard.press('Tab');
      const id = await page.evaluate(() => document.activeElement?.id || '');
      if (id) reached.add(id);
    }
    for (const id of ['palette-three-passes', 'palette-blink', 'palette-file-1', 'palette-tolerance', 'palette-select-all', 'palette-file-2',
      'palette-mode-auto', 'palette-custom-colour', 'palette-add-colour', 'palette-compare', 'palette-apply', 'palette-download', 'palette-name',
      'palette-mode', 'palette-hueShiftDeg', 'palette-reset-sliders']) {
      expect(reached.has(id), id).toBe(true);
    }
    await page.locator('#palette-select-all').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#palette-count-1')).toHaveText('12');
    await page.locator('#palette-hueShiftDeg').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#palette-hueShiftDeg-value')).toHaveText('7°');
    const [dl] = await Promise.all([page.waitForEvent('download'), (async () => { await page.locator('#palette-download').focus(); await page.keyboard.press('Enter'); })()]);
    expect(dl.suggestedFilename()).toBe('pixelpalette_32x32.png');
    await expectClean(page, problems);
  });

  test('at 390 px wide nothing overflows and every control keeps 44 px', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await context.newPage();
    const problems = watch(page, baseURL);
    await open(page);
    await loadAB(page);
    await select1(page, RED3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const small = await page.locator('#sprites-panel-palette').evaluate((panel) => {
      const out = [];
      for (const el of panel.querySelectorAll('button, select, input:not([type="checkbox"]):not([type="file"]):not(.sr-only), label:has(> input[type="checkbox"]), input[type="file"] + label')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (r.width < 44 || r.height < 44) out.push(`${el.tagName.toLowerCase()}#${el.id || el.textContent.trim().slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      return out;
    });
    expect(small).toEqual([]);
    await expectClean(page, problems);
    await context.close();
  });
});
