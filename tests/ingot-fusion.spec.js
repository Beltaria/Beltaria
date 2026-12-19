// Characterization of armor_and_ingot_fusion.html ("Fusion & Texturing"): the page recolours an
// armor texture (image 1) with the exact palette of an ingot texture (image 2) in Oklab, then
// optionally applies hue / saturation / brightness / contrast, and downloads the PNG.
// These tests pin what the page does today, including behaviour that looks wrong (marked QUIRK).
const { test, expect } = require('@playwright/test');
const zlib = require('zlib');

const PAGE = '/armor_and_ingot_fusion.html';
const TAILWIND_HOST = 'cdn.tailwindcss.com';
// The framework script is stubbed, so the utility class `hidden` has no effect: assert the class itself.
const HIDDEN = /(^|\s)hidden(\s|$)/;

// ---------------------------------------------------------------- PNG building (no canvas, no binary)
const CRC_TABLE = (() => {
  const t = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** RGBA PNG from a row-major list of [r, g, b, a] pixels. */
function png(w, h, pixels) {
  if (pixels.length !== w * h) throw new Error('pixel count mismatch');
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0; // filter none
    for (let x = 0; x < w; x++) {
      const p = pixels[y * w + x];
      for (let k = 0; k < 4; k++) raw[y * (1 + w * 4) + 1 + x * 4 + k] = p[k];
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const file = (name, buffer, mimeType = 'image/png') => ({ name, mimeType, buffer });
const g = (v, a = 255) => [v, v, v, a];

// Ingot: dark #202020 x2, mid #808080, light #E0E0E0 (Oklab L about 0.243 / 0.600 / 0.906).
const DARK = [32, 32, 32, 255];
const MID = [128, 128, 128, 255];
const LIGHT = [224, 224, 224, 255];
const INGOT = () => file('ingot.png', png(2, 2, [DARK, DARK, MID, LIGHT]));
// Armor 4x2: opaque grays 0 / 64 x3 / 128 x2 / 255 and one transparent pixel (red RGB, alpha 0).
const ARMOR_PIXELS = [
  g(0), g(64), g(128), g(255),
  [255, 0, 0, 0], g(64), g(64), g(128),
];
const ARMOR = (name = 'iron.png') => file(name, png(4, 2, ARMOR_PIXELS));
const CLEAR = [0, 0, 0, 0];

// ---------------------------------------------------------------- page helpers
/** Opens the page. The only external script (the CSS framework CDN) is answered with an empty script. */
async function open(page) {
  const state = { errors: [], external: [] };
  page.on('pageerror', (e) => state.errors.push(e.message));
  // Every request leaving the site is recorded and answered with an empty body (no network needed).
  await page.route((url) => url.hostname !== '127.0.0.1', (route) => {
    state.external.push(new URL(route.request().url()).hostname);
    const type = route.request().resourceType();
    return route.fulfill({
      contentType: type === 'script' ? 'text/javascript' : type === 'stylesheet' ? 'text/css' : 'application/octet-stream',
      body: '',
    });
  });
  await page.goto(PAGE);
  return state;
}
async function loadBoth(page, armor = ARMOR(), ingot = INGOT()) {
  await page.locator('#input-armor').setInputFiles(armor);
  await page.locator('#input-ingot').setInputFiles(ingot);
  await expect(page.locator('#status-badge')).toHaveText('Prêt');
}
/** Pixels of the preview canvas, row-major [r, g, b, a]. */
function canvasPixels(page) {
  return page.evaluate(() => {
    const c = document.getElementById('preview-canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const out = [];
    for (let i = 0; i < d.length; i += 4) out.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
    return out;
  });
}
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
async function download(page) {
  const [d] = await Promise.all([page.waitForEvent('download'), page.locator('#btn-download').click()]);
  const path = await d.path();
  const buffer = require('fs').readFileSync(path);
  return { name: d.suggestedFilename(), buffer };
}
async function swatches(page) {
  return page.locator('#palette-swatches button').evaluateAll((bs) => bs.map((b) => ({
    title: b.title,
    label: b.getAttribute('aria-label'),
    pressed: b.getAttribute('aria-pressed'),
    disabled: b.classList.contains('is-disabled'),
  })));
}
const mode = (page, m) => page.locator(`.mode-btn[data-mode="${m}"]`);

// ================================================================= initial state
test.describe('initial state', () => {
  test('titles, badge, placeholders and disabled controls', async ({ page }) => {
    const s = await open(page);
    await expect(page).toHaveTitle('Fusion & Texturing — Palette Exacte');
    await expect(page.locator('h1')).toHaveText('Fusion & Texturing');
    await expect(page.locator('.st-subtitle')).toHaveText('Transfert exact de palette (Oklab) du lingot sur la texture de base');
    await expect(page.locator('#status-badge')).toHaveText('En attente...');
    await expect(page.locator('#image-size')).toHaveText('-- x -- px');
    await expect(page.locator('#palette-count')).toHaveText('--');
    await expect(page.locator('#palette-swatches')).toHaveText("Chargez l'image 2 pour extraire sa palette exacte.");
    await expect(page.locator('#btn-enable-all')).toHaveClass(HIDDEN);
    await expect(page.locator('#preview-placeholder')).toBeVisible();
    await expect(page.locator('#preview-placeholder')).toContainText("Aucun résultat pour l'instant");
    await expect(page.locator('#preview-canvas')).toHaveClass(/hidden/);
    await expect(page.locator('#btn-download')).toBeDisabled();
    await expect(page.locator('#btn-compare')).toBeDisabled();
    await expect(page.locator('#btn-compare')).toHaveText("Voir l'original");
    await expect(page.locator('#controls-panel')).toHaveClass(/opacity-50/);
    await expect(page.locator('#controls-panel')).toHaveClass(/pointer-events-none/);
    expect(s.errors).toEqual([]);
  });

  test('file inputs accept png, jpeg and webp; drop zones are labelled', async ({ page }) => {
    await open(page);
    for (const id of ['input-armor', 'input-ingot']) {
      await expect(page.locator(`#${id}`)).toHaveAttribute('accept', 'image/png, image/jpeg, image/webp');
    }
    await expect(page.locator('#input-armor').locator('xpath=..')).toHaveAttribute('title', 'Choisir la texture de base');
    await expect(page.locator('#input-ingot').locator('xpath=..')).toHaveAttribute('title', 'Choisir la texture de référence couleur');
    await expect(page.locator('#preview-armor')).toHaveClass(/hidden/);
    await expect(page.locator('#preview-ingot')).toHaveClass(/hidden/);
  });

  test('defaults: Palette exacte pressed, normalize on, invert off, sliders at 0 with their ranges', async ({ page }) => {
    await open(page);
    await expect(mode(page, 'palette')).toHaveAttribute('aria-pressed', 'true');
    await expect(mode(page, 'quantile')).toHaveAttribute('aria-pressed', 'false');
    await expect(mode(page, 'smooth')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.mode-btn')).toHaveText(['Palette exacte', 'Proportions', 'Dégradé fluide']);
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
  });

  test('download name menu: options, default and hint', async ({ page }) => {
    await open(page);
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
    // Before any armor is loaded the default stem is armure_coloree.png (not a BC name: advice shown).
    await expect(page.locator('#download-hint')).toHaveText(
      'armure_coloree.png — renommez-le layer_1.png, layer_2.png, layer.png ou <pièce>.png pour BeltariaContent.');
  });

  test('QUIRK: the page is not offline-clean: it asks a CSS framework CDN and the web-font hosts', async ({ page }) => {
    const s = await open(page);
    await page.waitForLoadState('networkidle');
    await loadBoth(page);
    // Pinned as is. Loading and processing images adds no request; the fonts come from the shared stylesheet.
    expect([...new Set(s.external)].sort()).toEqual([TAILWIND_HOST, 'fonts.googleapis.com'].sort());
  });
});

// ================================================================= loading images
test.describe('loading', () => {
  test('armor alone: preview shown, nothing generated, controls stay inactive', async ({ page }) => {
    const s = await open(page);
    await page.locator('#input-armor').setInputFiles(ARMOR());
    await expect(page.locator('#preview-armor')).not.toHaveClass(/hidden/);
    await expect(page.locator('#placeholder-armor')).toHaveClass(/hidden/);
    await expect(page.locator('#status-badge')).toHaveText('En attente...');
    await expect(page.locator('#image-size')).toHaveText('-- x -- px');
    await expect(page.locator('#btn-download')).toBeDisabled();
    await expect(page.locator('#controls-panel')).toHaveClass(/pointer-events-none/);
    expect(s.errors).toEqual([]);
  });

  test('ingot alone: palette extracted and listed, nothing generated', async ({ page }) => {
    await open(page);
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    expect(await swatches(page)).toEqual([
      { title: '#202020 (50.0%) — Cliquer pour exclure', label: 'Couleur #202020 (50.0%)', pressed: 'true', disabled: false },
      { title: '#808080 (25.0%) — Cliquer pour exclure', label: 'Couleur #808080 (25.0%)', pressed: 'true', disabled: false },
      { title: '#E0E0E0 (25.0%) — Cliquer pour exclure', label: 'Couleur #E0E0E0 (25.0%)', pressed: 'true', disabled: false },
    ]);
    await expect(page.locator('#status-badge')).toHaveText('En attente...');
    await expect(page.locator('#btn-download')).toBeDisabled();
    await expect(page.locator('#btn-enable-all')).toHaveClass(HIDDEN);
    await expect(page.locator('#preview-ingot')).not.toHaveClass(/hidden/);
  });

  test('both loaded, palette mode: exact palette pixels, transparent pixel untouched, UI revealed', async ({ page }) => {
    const s = await open(page);
    await loadBoth(page);
    await expect(page.locator('#image-size')).toHaveText('4 x 2 px');
    expect(await page.evaluate(() => [document.getElementById('preview-canvas').width, document.getElementById('preview-canvas').height])).toEqual([4, 2]);
    expect(await canvasPixels(page)).toEqual([
      DARK, MID, MID, LIGHT,
      CLEAR, MID, MID, MID,
    ]);
    await expect(page.locator('#preview-canvas')).not.toHaveClass(/hidden/);
    await expect(page.locator('#preview-placeholder')).toHaveClass(/hidden/);
    await expect(page.locator('#controls-panel')).not.toHaveClass(/pointer-events-none/);
    await expect(page.locator('#controls-panel')).not.toHaveClass(/opacity-50/);
    await expect(page.locator('#btn-download')).toBeEnabled();
    await expect(page.locator('#btn-compare')).toBeEnabled();
    expect(s.errors).toEqual([]);
  });

  test('order does not matter: ingot first then armor gives the same pixels', async ({ page }) => {
    await open(page);
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await page.locator('#input-armor').setInputFiles(ARMOR());
    await expect(page.locator('#status-badge')).toHaveText('Prêt');
    expect(await canvasPixels(page)).toEqual([DARK, MID, MID, LIGHT, CLEAR, MID, MID, MID]);
  });

  test('any size is accepted: the canvas takes the armor size, the badge shows it', async ({ page }) => {
    await open(page);
    const w = 3;
    const h = 5;
    const px = Array.from({ length: w * h }, (_, i) => g((i * 17) % 256));
    await loadBoth(page, file('odd.png', png(w, h, px)));
    await expect(page.locator('#image-size')).toHaveText('3 x 5 px');
    expect(await page.evaluate(() => [document.getElementById('preview-canvas').width, document.getElementById('preview-canvas').height])).toEqual([3, 5]);
    // Loading a second armor of another size resizes the canvas.
    await page.locator('#input-armor').setInputFiles(ARMOR());
    await expect(page.locator('#image-size')).toHaveText('4 x 2 px');
  });

  test('jpeg and webp sources are accepted', async ({ page }) => {
    await open(page);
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
  });

  test('wrong input: a non-image file gives "Image invalide" and keeps the previous result', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    const before = await canvasPixels(page);
    await page.locator('#input-ingot').setInputFiles(file('notes.png', Buffer.from('not an image'), 'image/png'));
    await expect(page.locator('#status-badge')).toHaveText('Image invalide');
    await expect(page.locator('#status-badge')).toHaveClass(/bg-red-600\/80/);
    expect(await canvasPixels(page)).toEqual(before);
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    await expect(page.locator('#btn-download')).toBeEnabled();
    // Same for the armor slot. Reload a valid ingot first so the badge has to change again.
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await expect(page.locator('#status-badge')).toHaveText('Prêt');
    await page.locator('#input-armor').setInputFiles(file('x.txt', Buffer.from('hello'), 'text/plain'));
    await expect(page.locator('#status-badge')).toHaveText('Image invalide');
    expect(await canvasPixels(page)).toEqual(before);
    await expect(page.locator('#btn-download')).toBeEnabled();
    // QUIRK (as below): the armor name is taken before decoding.
    await expect(page.locator('#download-hint')).toContainText('x_recolor.png');
  });

  test('QUIRK: a refused armor file still renames the download (the name is taken before decoding)', async ({ page }) => {
    await open(page);
    await page.locator('#input-armor').setInputFiles(file('broken.png', Buffer.from('nope'), 'image/png'));
    await expect(page.locator('#status-badge')).toHaveText('Image invalide');
    await expect(page.locator('#download-hint')).toHaveText(
      'broken_recolor.png — renommez-le layer_1.png, layer_2.png, layer.png ou <pièce>.png pour BeltariaContent.');
  });

  test('status badge colours: ready is green, waiting is slate', async ({ page }) => {
    await open(page);
    await expect(page.locator('#status-badge')).toHaveClass(/bg-slate-800/);
    await loadBoth(page);
    await expect(page.locator('#status-badge')).toHaveClass(/bg-emerald-600/);
  });

  test('drag and drop forwards the file to the zone input and marks the zone while dragging', async ({ page }) => {
    await open(page);
    const zone = page.locator('.drop-zone').first();
    await zone.dispatchEvent('dragenter');
    await expect(zone).toHaveClass(/is-dragover/);
    await zone.dispatchEvent('dragleave');
    await expect(zone).not.toHaveClass(/is-dragover/);
    const dt = await page.evaluateHandle((b64) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const d = new DataTransfer();
      d.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
      return d;
    }, ARMOR().buffer.toString('base64'));
    await zone.dispatchEvent('dragover');
    await expect(zone).toHaveClass(/is-dragover/);
    await zone.dispatchEvent('drop', { dataTransfer: dt });
    await expect(zone).not.toHaveClass(/is-dragover/);
    await expect(page.locator('#preview-armor')).not.toHaveClass(/hidden/);
    await expect(page.locator('#download-hint')).toContainText('dropped_recolor.png');
  });

  test('drop without files does nothing', async ({ page }) => {
    await open(page);
    const zone = page.locator('.drop-zone').first();
    const dt = await page.evaluateHandle(() => new DataTransfer());
    await zone.dispatchEvent('drop', { dataTransfer: dt });
    await expect(page.locator('#preview-armor')).toHaveClass(/hidden/);
  });
});

// ================================================================= palette extraction
test.describe('palette extraction', () => {
  test('colours sorted dark to light, with percentages and singular count text', async ({ page }) => {
    await open(page);
    // Pixels given light first: the list must still be dark -> light.
    await page.locator('#input-ingot').setInputFiles(file('i.png', png(2, 1, [LIGHT, DARK])));
    await expect(page.locator('#palette-count')).toHaveText('2 couleurs');
    expect((await swatches(page)).map((s) => s.label)).toEqual(['Couleur #202020 (50.0%)', 'Couleur #E0E0E0 (50.0%)']);
    await page.locator('#input-ingot').setInputFiles(file('i1.png', png(1, 1, [DARK])));
    await expect(page.locator('#palette-count')).toHaveText('1 couleur');
  });

  test('alpha threshold: alpha 128 counts, alpha 127 does not', async ({ page }) => {
    await open(page);
    const red = [200, 0, 0, 128];
    const blue = [0, 0, 200, 127];
    await page.locator('#input-ingot').setInputFiles(file('i.png', png(3, 1, [red, blue, [0, 200, 0, 255]])));
    await expect(page.locator('#palette-count')).toHaveText('2 couleurs');
    // Kept: the green and the red of alpha 128 (200 comes back as 199 after the canvas premultiplies it);
    // the blue of alpha 127 is not listed.
    const labels = (await swatches(page)).map((s) => s.label.split(' ')[1]);
    expect(labels.sort()).toEqual(['#00C800', '#C70000']);
  });

  test('fallback: an ingot with only semi-transparent pixels (alpha 1..127) still gives a palette', async ({ page }) => {
    await open(page);
    await page.locator('#input-ingot').setInputFiles(file('i.png', png(2, 1, [[255, 255, 255, 127], [255, 255, 255, 127]])));
    await expect(page.locator('#palette-count')).toHaveText('1 couleur');
  });

  test('QUIRK: a fully transparent ingot gives no palette and no message; the old palette is cleared', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await page.locator('#input-ingot').setInputFiles(file('i.png', png(2, 1, [CLEAR, CLEAR])));
    await expect(page.locator('#palette-count')).toHaveText('--');
    await expect(page.locator('#palette-swatches')).toHaveText("Chargez l'image 2 pour extraire sa palette exacte.");
    // The previous result stays on screen and the badge stays "Prêt".
    await expect(page.locator('#status-badge')).toHaveText('Prêt');
    expect(await canvasPixels(page)).toEqual([DARK, MID, MID, LIGHT, CLEAR, MID, MID, MID]);
  });

  test('up to 24 unique colours are all kept; 25 or more are merged by perceptual distance', async ({ page }) => {
    await open(page);
    const grays = (n, step) => Array.from({ length: n }, (_, i) => g(i * step));
    await page.locator('#input-ingot').setInputFiles(file('i24.png', png(24, 1, grays(24, 10))));
    await expect(page.locator('#palette-count')).toHaveText('24 couleurs');
    // 30 grays 8 apart: clustered (threshold from 0.035 up to 0.085 until <= 24 clusters remain).
    await page.locator('#input-ingot').setInputFiles(file('i30.png', png(30, 1, grays(30, 8))));
    // Measured on the current page: the loosest threshold reached merges 30 colours into 17.
    await expect(page.locator('#palette-count')).toHaveText('17 couleurs');
    expect(await page.locator('#palette-swatches button').count()).toBe(17);
  });

  test('clustering keeps the most frequent exact colour of a band', async ({ page }) => {
    await open(page);
    // 25 colours: #808080 five times plus a near duplicate #818181 once, and 23 spread-out grays.
    const px = [];
    for (let i = 0; i < 5; i++) px.push(g(128));
    px.push(g(129));
    for (let i = 0; i < 23; i++) px.push(g(i * 5 + (i * 5 >= 125 ? 20 : 0)));
    await page.locator('#input-ingot').setInputFiles(file('i.png', png(px.length, 1, px)));
    await expect(page.locator('#palette-swatches button').first()).toBeVisible();
    const labels = (await swatches(page)).map((s) => s.label);
    expect(labels.some((l) => l.startsWith('Couleur #808080'))).toBe(true);
    expect(labels.some((l) => l.startsWith('Couleur #818181'))).toBe(false);
  });

  test('excluding a swatch updates count, hint, class and pixels; the last active swatch cannot be excluded', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    const sw = page.locator('#palette-swatches button');
    await sw.nth(1).click(); // exclude mid
    await expect(page.locator('#palette-count')).toHaveText('2 / 3 actives');
    await expect(page.locator('#btn-enable-all')).not.toHaveClass(HIDDEN);
    expect((await swatches(page))[1]).toEqual({
      title: '#808080 (25.0%) — Cliquer pour activer', label: 'Couleur #808080 (25.0%)', pressed: 'false', disabled: true,
    });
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
    await expect(page.locator('#btn-enable-all')).toHaveClass(HIDDEN);
    expect(await canvasPixels(page)).toEqual([DARK, MID, MID, LIGHT, CLEAR, MID, MID, MID]);
    // Re-enabling one swatch by clicking it.
    await sw.nth(1).click();
    await sw.nth(1).click();
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
  });

  test('loading another ingot re-enables everything (new palette)', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await page.locator('#palette-swatches button').nth(1).click();
    await page.locator('#input-ingot').setInputFiles(file('i2.png', png(2, 1, [g(10), g(240)])));
    await expect(page.locator('#palette-count')).toHaveText('2 couleurs');
    await expect(page.locator('#btn-enable-all')).toHaveClass(HIDDEN);
  });
});

// ================================================================= transfer modes
test.describe('transfer modes', () => {
  test('mode buttons: pressed state and description for each mode', async ({ page }) => {
    await open(page);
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
  });

  test('Proportions: ranks follow the colour weights of the ingot (50 % dark, 25 % mid, 25 % light)', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await mode(page, 'quantile').click();
    expect(await canvasPixels(page)).toEqual([DARK, DARK, MID, LIGHT, CLEAR, DARK, DARK, MID]);
  });

  test('Proportions disables "Adapter la plage" and greys its label; other modes enable it again', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await mode(page, 'quantile').click();
    await expect(page.locator('#opt-normalize')).toBeDisabled();
    await expect(page.locator('#opt-normalize').locator('xpath=..')).toHaveClass(/opacity-40/);
    await mode(page, 'smooth').click();
    await expect(page.locator('#opt-normalize')).toBeEnabled();
    await expect(page.locator('#opt-normalize').locator('xpath=..')).not.toHaveClass(/opacity-40/);
  });

  test('Proportions + invert: the palette order is reversed before the weights are applied', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await mode(page, 'quantile').click();
    await page.locator('#opt-invert').check();
    expect(await canvasPixels(page)).toEqual([LIGHT, MID, DARK, DARK, CLEAR, MID, MID, DARK]);
  });

  test('Palette exacte without "Adapter la plage": the source luminosity is used as is', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await page.locator('#opt-normalize').uncheck();
    expect(await canvasPixels(page)).toEqual([DARK, DARK, MID, LIGHT, CLEAR, DARK, DARK, MID]);
  });

  test('Palette exacte + invert, with and without range adaptation', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await page.locator('#opt-invert').check();
    expect(await canvasPixels(page)).toEqual([LIGHT, MID, MID, DARK, CLEAR, MID, MID, MID]);
    await page.locator('#opt-normalize').uncheck();
    expect(await canvasPixels(page)).toEqual([LIGHT, LIGHT, MID, DARK, CLEAR, LIGHT, LIGHT, MID]);
  });

  test('Dégradé fluide: palette ends are exact, in-between values are blended grays, alpha untouched', async ({ page }) => {
    await open(page);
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
  });

  test('Dégradé fluide with a single colour paints that colour everywhere', async ({ page }) => {
    await open(page);
    await loadBoth(page, ARMOR(), file('one.png', png(1, 1, [[200, 40, 40, 255]])));
    await mode(page, 'smooth').click();
    const px = await canvasPixels(page);
    const first = px[0];
    expect(Math.abs(first[0] - 200)).toBeLessThanOrEqual(1);
    for (const i of [1, 2, 3, 5, 6, 7]) expect(px[i]).toEqual(first);
  });

  test('a flat armor (single luminosity) with range adaptation takes the middle of the palette range', async ({ page }) => {
    await open(page);
    await loadBoth(page, file('flat.png', png(2, 1, [g(100), g(100)])));
    // range1 = 0 -> t = 0.5 -> target L midway between dark (0.243) and light (0.906) = 0.57 -> nearest is mid (0.60).
    expect(await canvasPixels(page)).toEqual([MID, MID]);
  });

  test('semi-transparent armor pixels are recoloured and keep their alpha', async ({ page }) => {
    await open(page);
    await loadBoth(page, file('a.png', png(2, 1, [g(0, 255), g(255, 255)])));
    expect((await canvasPixels(page)).map((p) => p[3])).toEqual([255, 255]);
    await page.locator('#input-armor').setInputFiles(file('c.png', png(2, 1, [[0, 0, 0, 200], [255, 255, 255, 60]])));
    await expect.poll(async () => (await canvasPixels(page)).map((p) => p[3])).toEqual([200, 60]);
    const px = await canvasPixels(page);
    expect(px.map((p) => p[3])).toEqual([200, 60]);
    // Alpha > 0 means recoloured: no longer black/white source.
    expect(px[0][0]).toBeGreaterThan(0);
  });
});

// ================================================================= manual adjustments
test.describe('adjustments', () => {
  const setSlider = (page, k, v) => page.locator(`#slider-${k}`).fill(String(v));

  test('value labels: degree sign, explicit plus for positives, none for zero or negatives', async ({ page }) => {
    await open(page);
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
  });

  test('with all sliders at 0 the result is bit-exact palette colours', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await setSlider(page, 'bri', 30);
    await setSlider(page, 'bri', 0);
    expect(await canvasPixels(page)).toEqual([DARK, MID, MID, LIGHT, CLEAR, MID, MID, MID]);
  });

  test('hue rotates in HSL: red +120 is green, red -180 is cyan; grays do not change', async ({ page }) => {
    await open(page);
    await loadBoth(page, file('a.png', png(2, 1, [g(100), g(200)])), file('red.png', png(1, 1, [[255, 0, 0, 255]])));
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
  });

  test('brightness shifts HSL lightness by the percentage and clamps', async ({ page }) => {
    await open(page);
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
  });

  test('saturation on a gray introduces red (hue of a gray is 0)', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await setSlider(page, 'sat', 100);
    const [r, gg, b, a] = (await canvasPixels(page))[1]; // #808080 -> s=1, l=0.50196, h=0
    expect(a).toBe(255);
    expect(r).toBeGreaterThan(gg);
    expect(gg).toBe(b);
    expect([r, gg, b]).toEqual([255, 1, 1]);
    await setSlider(page, 'sat', -100);
    // Negative saturation on grays leaves them unchanged.
    expect(await canvasPixels(page)).toEqual([DARK, MID, MID, LIGHT, CLEAR, MID, MID, MID]);
  });

  test('contrast uses factor = 259(c+255)/(255(259-c)) around 128', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await setSlider(page, 'con', -100);
    // factor = 259*155/(255*359) = 0.43854 ; 32 -> 0.43854*(32-128)+128 = 85.9 -> 86 (the clamped array rounds on store)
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
  });

  test('transparent pixels are never touched by adjustments', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await setSlider(page, 'bri', 60);
    await setSlider(page, 'sat', 60);
    await setSlider(page, 'hue', 60);
    expect((await canvasPixels(page))[4]).toEqual(CLEAR);
  });

  test('changing the mode keeps the slider values and re-applies them on the new base', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await setSlider(page, 'bri', -100);
    await mode(page, 'quantile').click();
    await expect(page.locator('#slider-bri')).toHaveValue('-100');
    expect((await canvasPixels(page)).filter((p) => p[3] > 0).every((p) => p[0] === 0)).toBe(true);
  });

  test('Réinitialiser: sliders, mode, checkboxes and excluded swatches go back to defaults', async ({ page }) => {
    await open(page);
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
    expect(await canvasPixels(page)).toEqual([DARK, MID, MID, LIGHT, CLEAR, MID, MID, MID]);
  });

  test('QUIRK: Réinitialiser does not change the download name selection', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await page.locator('#download-name').selectOption('boots.png');
    await page.locator('#btn-reset').click();
    await expect(page.locator('#download-name')).toHaveValue('boots.png');
  });
});

// ================================================================= compare
test.describe('compare with the original', () => {
  test('hold the button: canvas shows the source, label changes; release restores', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    const btn = page.locator('#btn-compare');
    await btn.hover();
    await page.mouse.down();
    await expect(btn).toHaveText('Original affiché');
    await expect(btn).toHaveClass(/bg-purple-600/);
    expect(await canvasPixels(page)).toEqual([g(0), g(64), g(128), g(255), CLEAR, g(64), g(64), g(128)]);
    await page.mouse.up();
    await expect(btn).toHaveText("Voir l'original");
    await expect(btn).not.toHaveClass(/bg-purple-600/);
    expect(await canvasPixels(page)).toEqual([DARK, MID, MID, LIGHT, CLEAR, MID, MID, MID]);
  });

  test('keyboard: Space and Enter hold the original while pressed', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    const btn = page.locator('#btn-compare');
    for (const key of ['Space', 'Enter']) {
      await btn.focus();
      await page.keyboard.down(key);
      await expect(btn).toHaveText('Original affiché');
      await page.keyboard.up(key);
      await expect(btn).toHaveText("Voir l'original");
    }
  });

  test('QUIRK: while the original is held, slider changes are not drawn; they show on release', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    const btn = page.locator('#btn-compare');
    await btn.hover();
    await page.mouse.down();
    await page.locator('#slider-bri').fill('100');
    expect(await canvasPixels(page)).toEqual([g(0), g(64), g(128), g(255), CLEAR, g(64), g(64), g(128)]);
    await page.mouse.up();
    expect((await canvasPixels(page))[0]).toEqual([255, 255, 255, 255]);
  });

  test('QUIRK: a key held on the button is not released by a keyup elsewhere (focus moved to a slider)', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    await page.locator('#btn-compare').focus();
    await page.keyboard.down('Space');
    await page.locator('#slider-bri').focus();
    await page.keyboard.up('Space');
    await expect(page.locator('#btn-compare')).toHaveText('Original affiché');
    // Any pointer release anywhere ends it.
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.locator('#btn-compare')).toHaveText("Voir l'original");
  });

  test('downloading while the original is displayed still exports the result', async ({ page }) => {
    await open(page);
    await loadBoth(page);
    const btn = page.locator('#btn-compare');
    await btn.focus();
    await page.keyboard.down('Space');
    await expect(btn).toHaveText('Original affiché');
    expect(await canvasPixels(page)).toEqual([g(0), g(64), g(128), g(255), CLEAR, g(64), g(64), g(128)]);
    // A mouse click would send a pointerup, which puts the original away: the click event is dispatched
    // instead, so no pointer event reaches the page and the original stays displayed.
    const [d] = await Promise.all([page.waitForEvent('download'), page.locator('#btn-download').dispatchEvent('click')]);
    const buffer = require('fs').readFileSync(await d.path());
    await expect(btn).toHaveText('Original affiché');
    await page.keyboard.up('Space');
    await expect(btn).toHaveText("Voir l'original");
    const img = await decodePng(page, buffer);
    expect(img.px).toEqual([DARK, MID, MID, LIGHT, CLEAR, MID, MID, MID]);
  });
});

// ================================================================= download
test.describe('download', () => {
  test('default name is "<armor name>_recolor.png"; extension is replaced; content is the final image', async ({ page }) => {
    await open(page);
    await loadBoth(page, ARMOR('Diamond Chest.v2.PNG'));
    const { name, buffer } = await download(page);
    expect(name).toBe('Diamond Chest.v2_recolor.png');
    expect([...buffer.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const img = await decodePng(page, buffer);
    expect([img.w, img.h]).toEqual([4, 2]);
    expect(img.px).toEqual([DARK, MID, MID, LIGHT, CLEAR, MID, MID, MID]);
  });

  test('downloaded bytes include the adjustments', async ({ page }) => {
    await open(page);
    await loadBoth(page, ARMOR(), file('red.png', png(1, 1, [[255, 0, 0, 255]])));
    await page.locator('#slider-hue').fill('120');
    const { buffer } = await download(page);
    const img = await decodePng(page, buffer);
    expect(img.px[0]).toEqual([0, 255, 0, 255]);
    expect(img.px[4]).toEqual(CLEAR);
  });

  test('name without extension just gets _recolor.png', async ({ page }) => {
    await open(page);
    await loadBoth(page, ARMOR('noext'));
    expect((await download(page)).name).toBe('noext_recolor.png');
  });

  for (const n of ['layer_1.png', 'layer_2.png', 'layer.png', 'helmet.png', 'chestplate.png', 'leggings.png', 'boots.png']) {
    test(`choosing ${n} downloads that exact name and shows the BC folder hint`, async ({ page }) => {
      await open(page);
      await loadBoth(page);
      await page.locator('#download-name').selectOption(n);
      await expect(page.locator('#download-hint')).toHaveText(`Dossier BC : pack-src/armor/<set>/${n}`);
      expect((await download(page)).name).toBe(n);
    });
  }

  test('the default option shows the renaming advice with the current recolor name', async ({ page }) => {
    await open(page);
    await loadBoth(page, ARMOR('steel.png'));
    await expect(page.locator('#download-hint')).toHaveText(
      'steel_recolor.png — renommez-le layer_1.png, layer_2.png, layer.png ou <pièce>.png pour BeltariaContent.');
  });

  test('an armor already named the BC way selects that name, lower-cased', async ({ page }) => {
    await open(page);
    await page.locator('#input-armor').setInputFiles(ARMOR('Layer_2.PNG'));
    await expect(page.locator('#download-name')).toHaveValue('layer_2.png');
    await expect(page.locator('#download-hint')).toHaveText('Dossier BC : pack-src/armor/<set>/layer_2.png');
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await expect(page.locator('#status-badge')).toHaveText('Prêt');
    expect((await download(page)).name).toBe('layer_2.png');
  });

  test('QUIRK: loading a non-BC armor name afterwards does not reset a previously auto-selected BC name', async ({ page }) => {
    await open(page);
    await page.locator('#input-armor').setInputFiles(ARMOR('helmet.png'));
    await expect(page.locator('#download-name')).toHaveValue('helmet.png');
    await page.locator('#input-ingot').setInputFiles(INGOT());
    await expect(page.locator('#image-size')).toHaveText('4 x 2 px');
    // A different size proves the second armor was really processed before the name is checked.
    await page.locator('#input-armor').setInputFiles(file('other.png', png(3, 1, [g(0), g(128), g(255)])));
    await expect(page.locator('#image-size')).toHaveText('3 x 1 px');
    await expect(page.locator('#download-name')).toHaveValue('helmet.png');
  });

  test('the ingot name never influences the download name', async ({ page }) => {
    await open(page);
    await page.locator('#input-ingot').setInputFiles(file('layer_1.png', INGOT().buffer));
    await expect(page.locator('#palette-count')).toHaveText('3 couleurs');
    await expect(page.locator('#download-name')).toHaveValue('recolor');
  });

  test('"recolor" selected again falls back to the armor-based name', async ({ page }) => {
    await open(page);
    await loadBoth(page, ARMOR('copper.png'));
    await page.locator('#download-name').selectOption('layer.png');
    await page.locator('#download-name').selectOption('recolor');
    expect((await download(page)).name).toBe('copper_recolor.png');
  });
});

// ================================================================= phone layout
test.describe('375 px layout', () => {
  // The CSS framework script is stubbed, so only the page own CSS and studio.css apply here: this pins
  // those rules (header, logo, touch targets), not the framework grid.
  test('page rules for a phone: static header, no logo, 36 px touch targets, no horizontal scroll', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const s = await open(page);
    await loadBoth(page);
    const m = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      header: getComputedStyle(document.querySelector('.st-header')).position,
      logo: getComputedStyle(document.querySelector('.st-logo')).display,
      title: getComputedStyle(document.querySelector('.st-title')).whiteSpace,
      reset: parseFloat(getComputedStyle(document.getElementById('btn-reset')).minHeight),
      download: parseFloat(getComputedStyle(document.getElementById('btn-download')).minHeight),
      select: parseFloat(getComputedStyle(document.getElementById('download-name')).minHeight),
      mode: parseFloat(getComputedStyle(document.querySelector('.mode-btn')).minHeight),
      swatch: getComputedStyle(document.querySelector('.swatch-btn')).minHeight,
      swatchW: getComputedStyle(document.querySelector('.swatch-btn')).width,
    }));
    expect(m.overflow).toBeLessThanOrEqual(0);
    expect(m.header).toBe('static');
    expect(m.logo).toBe('none');
    expect(m.title).toBe('nowrap');
    expect([m.reset, m.download, m.select, m.mode]).toEqual([36, 36, 36, 36]);
    // QUIRK: the page excludes swatches from its own 36 px rule, but the shared stylesheet applies
    // `main button { min-height: 36px }` to them anyway: a swatch is 24 px wide and at least 36 px tall.
    expect(m.swatch).toBe('36px');
    expect(m.swatchW).toBe('24px');
    expect(s.errors).toEqual([]);
  });

  test('desktop: sticky header and visible logo are left to the shared CSS (no 36 px rule)', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    await open(page);
    const m = await page.evaluate(() => ({
      header: getComputedStyle(document.querySelector('.st-header')).position,
      logo: getComputedStyle(document.querySelector('.st-logo')).display,
      reset: getComputedStyle(document.getElementById('btn-reset')).minHeight,
    }));
    expect(m.header).toBe('sticky');
    expect(m.logo).not.toBe('none');
    expect(m.reset).not.toBe('36px');
  });
});
