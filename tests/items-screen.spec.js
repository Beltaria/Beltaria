// The Items screen of the new app (#/items). Every test checks: no console error, no request outside the
// site origin, no horizontal scroll at 375 px. The legacy page's interface tests (tests/item-model.spec.js)
// are ported here case for case, through the DOM only: same inputs, same expected values. Where the legacy
// test read a test hook (ItemModelUI.getState, gizmoDrag, samplePixel), the port reads what the screen
// shows (the pack.json extract, the summary table, the fields, the canvas' data-* attributes, its pixels).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { test, expect } = require('@playwright/test');

const SCREEN = '/next/#/items';
const APP = '/next/';

const PACK = `{
  "description": "Test",
  "folders": { "wings": "beltaria/cosmetiques", "items": "beltaria/gear" },
  "wings": {
    "test_wings": {
      "shift": [0, -4, 0],
      "head": { "translation": [0, -23, 0] },
      "gui": { "front": true, "fit": 20 }
    }
  },
  "items": { "flat_sword": { "material": "diamond_sword", "gui": { "fit": 12 } } }
}
`;

// ---- fixtures of the legacy suite (tests/item-model.spec.js), unchanged ---------------------------------
const face = (uv, extra) => Object.assign({ uv, texture: '#0' }, extra || {});
const WING_MODEL = {
  credit: 'Blockbench',
  textures: { 0: './texture', particle: './texture' },
  elements: [
    { from: [-8, 0, 8], to: [8, 16, 8], rotation: { origin: [8, 8, 8], axis: 'y', angle: 22.5 },
      faces: { north: face([0, 0, 8, 16]), south: face([8, 0, 0, 16]) } },
    { from: [8, 0, 8], to: [24, 16, 8], faces: { north: face([8, 0, 16, 16]), south: face([16, 0, 8, 16], { rotation: 90 }) } }
  ],
  display: {
    head: { rotation: [-7, 0, 0], translation: [0, -40, 2], scale: [2, 2, 2] },
    gui: { rotation: [30, -180, 0], translation: [0, -7, 0], scale: [0.5, 0.5, 0.5] }
  }
};
const FULL_PACK = `{
  "description": "§6Test - cosmetiques 1.8.8",
  "marker-key": "beltaria:id",
  "base-item": "stone",
  "folders": { "wings": "beltaria/cosmetiques", "items": "beltaria/gear", "blocks": "beltaria/blocs" },
  "wings": {
    "other_wings": {   "head" : {"scale":[1,1,1]} , "weird":  true },
    "test_wings": {
      "shift": [0, -4, 0],
      "head": { "translation": [0, -23, 0] },
      "gui": { "front": true, "fit": 20 },
      "source": "blockbench"
    }
  },
  "items": {
    "temoin": { "material": "dirt", "marker": false },
    "flat_sword": { "material": "diamond_sword", "gui": { "fit": 12 } }
  },
  "zzz_unknown": [1, 2, {"a": "b"}]
}
`;
const STONE_TP = { rotation: [10, -45, 170], translation: [0, 1.5, -2.75], scale: [0.375, 0.375, 0.375] };

/** A PNG of `frames` stacked w × h images: frame 0 red over blue, the others green over yellow. */
async function pngBuffer(page, w, h, frames) {
  const b64 = await page.evaluate(([w, h, frames]) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h * frames;
    const g = c.getContext('2d');
    for (let f = 0; f < frames; f++) {
      g.fillStyle = f === 0 ? '#ff0000' : '#00ff00'; g.fillRect(0, f * h, w, h / 2);
      g.fillStyle = f === 0 ? '#0000ff' : '#ffff00'; g.fillRect(0, f * h + h / 2, w, h / 2);
    }
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h, frames]);
  return Buffer.from(b64, 'base64');
}

/** Armor layers: rectangles [x, y, w, h, colour] in 64 × 32 units, scaled to the texture. */
async function rectPng(page, w, h, rects, unitW) {
  const b64 = await page.evaluate(([w, h, rects, unitW]) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const s = w / unitW;
    rects.forEach(([x, y, rw, rh, col]) => { g.fillStyle = col; g.fillRect(x * s, y * s, rw * s, rh * s); });
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h, rects, unitW || 64]);
  return Buffer.from(b64, 'base64');
}
// layer 1: helmet, chestplate and arms of the given colour, legs transparent; layer 2: leggings
const layer1 = (col) => [[0, 0, 32, 16, col], [16, 16, 24, 16, col], [40, 16, 16, 16, col]];
const layer2 = (col) => [[0, 16, 16, 16, col], [16, 16, 24, 16, col]];

function crc32(buf) {
  let crc = 0xffffffff;
  for (const b of buf) { crc ^= b; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}
function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const comp = f.store ? data : zlib.deflateRawSync(data);
    const method = f.store ? 0 : 8;
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, comp);
    centrals.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

async function packSrcFiles(page) {
  const tex = await pngBuffer(page, 16, 16, 2); // animated: 16 × 32, first frame red over blue
  return [
    { name: 'pack-src/pack.json', data: FULL_PACK },
    { name: 'pack-src/wings/test_wings/model.json', data: JSON.stringify(WING_MODEL, null, 2) },
    { name: 'pack-src/wings/test_wings/texture.png', data: tex, store: true },
    { name: 'pack-src/wings/test_wings/texture.png.mcmeta', data: '{"animation":{"frametime":2}}' },
    { name: 'pack-src/items/flat_sword/texture.png', data: await pngBuffer(page, 16, 16, 1) }
  ];
}
async function armorPackFiles(page) {
  return [...await packSrcFiles(page),
    { name: 'pack-src/armor/fer_test/layer_1.png', data: await rectPng(page, 64, 32, layer1('#ff00ff')) },
    { name: 'pack-src/armor/fer_test/layer_2.png', data: await rectPng(page, 64, 32, layer2('#00ffff')) },
    { name: 'pack-src/armor/hd_test/layer_1.png', data: await rectPng(page, 128, 64, layer1('#ffff00')) },
    { name: 'pack-src/armor/hd_test/layer_2.png', data: await rectPng(page, 128, 64, layer2('#0000ff')) },
    { name: 'pack-src/armor/seule/layer.png', data: await rectPng(page, 64, 32, layer1('#ff8000')) },
    { name: 'pack-src/armor/incomplete/layer_1.png', data: await rectPng(page, 64, 32, layer1('#ffffff')) }];
}
async function orePack(page, extraOres) {
  const pack = JSON.parse(FULL_PACK);
  pack.folders.ores = 'beltaria/minerais';
  pack.ores = Object.assign({ smooth_stone: { thirdperson: { scale: [0.3, 0.3, 0.3] } } }, extraOres || {});
  const text = JSON.stringify(pack, null, 2) + '\n';
  return { text, files: [...await packSrcFiles(page)].map((f) => (f.name === 'pack-src/pack.json' ? { name: f.name, data: text } : f)).concat([
    { name: 'pack-src/ores/smooth_stone/texture.png', data: await pngBuffer(page, 16, 16, 2), store: true },
    { name: 'pack-src/ores/smooth_stone/texture.png.mcmeta', data: '{"animation":{"frametime":2}}' },
    { name: 'pack-src/ores/oak_wood/texture.png', data: await pngBuffer(page, 16, 16, 1) }]) };
}

// ---- helpers ---------------------------------------------------------------------------------------------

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

async function noHorizontalScrollAt375(page) {
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
}

async function open(page) {
  await page.goto(SCREEN, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText('Items');
}
/** End of a load: the entry panel carries aria-busy="true" from the file event until it settled. */
async function settled(page) { await expect(page.locator('#items-panel-entry')).toHaveAttribute('aria-busy', 'false'); }
async function loadZip(page, files) {
  await page.setInputFiles('#bcFiles', { name: 'pack-src.zip', mimeType: 'application/zip', buffer: makeZip(files) });
  await settled(page);
  await expect(page.locator('#bcEntry')).toHaveValue('wings/test_wings');
}
/** The selected entry, read back from the pack.json extract the screen shows. */
async function entryOf(page) {
  const text = await page.locator('#bcOut').inputValue();
  return Object.values(JSON.parse(`{${text}}`))[0];
}
/** The final placement of a context, read from the summary table (rounded like a Java float, 1e-6). */
async function rowOf(page, ctx) {
  const text = await page.locator(`#bcTable tr[data-ctx="${ctx}"]`).innerText();
  const vec = (k) => {
    const m = new RegExp(`${k} \\[([^\\]]*)\\]`).exec(text);
    return m ? m[1].split(',').map((v) => Math.round(Number(v) * 1e6) / 1e6) : null;
  };
  return { rotation: vec('r'), translation: vec('t'), scale: vec('s') };
}
/** Types into a field and commits it (change event), as a person does. */
async function typeIn(page, selector, text) {
  await page.fill(selector, text);
  await page.locator(selector).dispatchEvent('change');
}
/** Drags a slider to a value: input events while dragging (`live`), then change on release. */
async function slide(page, id, value, release = true) {
  await page.evaluate(([id, v, release]) => {
    const s = document.getElementById(id);
    s.value = String(v);
    s.dispatchEvent(new Event('input', { bubbles: true }));
    if (release) s.dispatchEvent(new Event('change', { bubbles: true }));
  }, [id, value, release]);
}
async function undoCount(page) { return Number(await page.locator('#bcHistory').getAttribute('data-undo')); }
async function downloadPack(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#bcDlPack')]);
  expect(download.suggestedFilename()).toBe('pack.json');
  return fs.readFileSync(await download.path(), 'utf8');
}
async function slotPixels(page) {
  return page.evaluate(() => {
    const d = document.getElementById('bcSlot16').getContext('2d').getImageData(0, 0, 16, 16).data;
    let red = 0, blue = 0, green = 0, redY = 0, blueY = 0;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const i = (y * 16 + x) * 4;
      if (d[i] > 120 && d[i + 1] < 90 && d[i + 2] < 90) { red++; redY += y; }
      if (d[i + 2] > 120 && d[i] < 90 && d[i + 1] < 90) { blue++; blueY += y; }
      if (d[i + 1] > 150 && d[i] < 90) green++;
    }
    return { red, blue, green, redY: redY / Math.max(1, red), blueY: blueY / Math.max(1, blue) };
  });
}
/**
 * The colour drawn at a point of a mannequin part (px in the part's frame), read from the canvas: the part
 * matrix (data-parts) and the view-projection (data-vp, data-viewport) the view publishes after each draw.
 */
async function sampleAt(page, part, p) {
  return page.evaluate(([part, p]) => {
    const cv = document.querySelector('#bcView canvas[role="img"]');
    if (!cv.dataset.parts || !cv.dataset.vp || !cv.dataset.viewport) return null;
    const m = JSON.parse(cv.dataset.parts)[part];
    if (!m) return null;
    const w = [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
    const vp = JSON.parse(cv.dataset.vp);
    const [vx, vy, vw, vh] = JSON.parse(cv.dataset.viewport);
    const c = [0, 1, 2, 3].map((r) => vp[r] * w[0] + vp[4 + r] * w[1] + vp[8 + r] * w[2] + vp[12 + r]);
    if (c[3] <= 0) return null;
    const x = Math.floor(vx + ((c[0] / c[3]) + 1) / 2 * vw);
    const y = Math.floor(cv.height - (vy + ((c[1] / c[3]) + 1) / 2 * vh));
    if (x < 0 || y < 0 || x >= cv.width || y >= cv.height) return null;
    const k = document.createElement('canvas');
    k.width = k.height = 1;
    const g = k.getContext('2d');
    g.drawImage(cv, x, y, 1, 1, 0, 0, 1, 1);
    return Array.from(g.getImageData(0, 0, 1, 1).data.slice(0, 3));
  }, [part, p]);
}
/** Waits until the colour at a mannequin point satisfies `ok(r, g, b)`. */
async function playerColor(page, part, p, ok) {
  await expect.poll(async () => { const c = await sampleAt(page, part, p); return c !== null && ok(...c); }, { timeout: 5000, message: `${part} ${p}` }).toBe(true);
}
/** The handle's anchor on the page (CSS px), from data-anchor and the view-projection. */
async function anchorOnPage(page) {
  return page.evaluate(() => {
    const cv = document.querySelector('#bcView canvas[role="img"]');
    const a = JSON.parse(cv.dataset.anchor);
    const vp = JSON.parse(cv.dataset.vp);
    const [vx, vy, vw, vh] = JSON.parse(cv.dataset.viewport);
    const c = [0, 1, 2, 3].map((r) => vp[r] * a[0] + vp[4 + r] * a[1] + vp[8 + r] * a[2] + vp[12 + r]);
    const dpr = cv.width / cv.clientWidth;
    const rect = cv.getBoundingClientRect();
    return { x: rect.left + (vx + ((c[0] / c[3]) + 1) / 2 * vw) / dpr, y: rect.top + (cv.height - (vy + ((c[1] / c[3]) + 1) / 2 * vh)) / dpr };
  });
}
/** Lets the view draw what the store holds (it draws on animation frames) and waits for that context. */
async function nextFrames(page, ctx) {
  if (ctx) await expect(page.locator('#bcView canvas[role="img"]')).toHaveAttribute('data-ctx', ctx);
  await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve); }); }));
}
async function center(locator) {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

// Folder opening, as in tests/glyphs-screen.spec.js: the picker returns a directory of the private file system.
const STUB_PICKER = () => {
  window.showDirectoryPicker = async () => {
    let dir = await navigator.storage.getDirectory();
    for (const name of (localStorage.getItem('pick') ?? '').split('/')) dir = await dir.getDirectoryHandle(name);
    return dir;
  };
};
const YML = ['config.yml', 'items.yml', 'lang.yml', 'ores.yml'].map((f) => `src/main/resources/${f}`);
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
  await expect(panel).toContainText('Dossier ouvert : ' + root);
  await page.goto(SCREEN, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText('Items');
}

test.describe('Items screen', () => {
  test('opens with both tabs, the legacy link and a 3D view', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await page.goto(SCREEN, { waitUntil: 'load' });
    await expect(page.locator('main h1')).toHaveText('Items');
    await expect(page.locator('main a[data-legacy]')).toHaveAttribute('href', '../item-3d-maker.html');
    await expect(page.locator('#items-tab-entry')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#bcView canvas').first()).toBeVisible();
    await noHorizontalScrollAt375(page);
    expect(problems).toEqual([]);
  });

  test('pack.json loaded by picking a file: its entries are listed once the load settled', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await page.goto(SCREEN, { waitUntil: 'load' });
    await page.setInputFiles('#bcFiles', [{ name: 'pack.json', mimeType: 'application/json', buffer: Buffer.from(PACK) }]);
    await expect(page.locator('#items-panel-entry')).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('#bcEntry option')).toContainText(['wings/test_wings']);
    await noHorizontalScrollAt375(page);
    expect(problems).toEqual([]);
  });
});

// ==========================================================================================================
// Port of the legacy interface tests, case for case (old line of tests/item-model.spec.js in each title)
// ==========================================================================================================
test.describe('legacy port: entry settings', () => {
  test('487 intact screen: relief viewer, legacy link, no error message', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await expect(page.locator('main a[data-legacy]')).toHaveText('Item 3D');
    await page.click('#items-tab-relief');
    await page.setInputFiles('#itemUpload', { name: 'epee.png', mimeType: 'image/png', buffer: await pngBuffer(page, 16, 16, 1) });
    await expect(page.locator('#statusText')).toHaveText('Item simple : 16x16');
    await expect(page.locator('#items-panel-entry')).toBeHidden();
    await noHorizontalScrollAt375(page);
    expect(problems).toEqual([]);
  });

  test('497 pack-src .zip: entries listed, animated texture (first frame), table, overrides, 16 px render', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadZip(page, await packSrcFiles(page));
    await expect(page.locator('#bcEntry')).toHaveAttribute('data-pack-path', 'pack-src/pack.json');
    const keys = await page.locator('#bcEntry option').evaluateAll((os) => os.map((o) => o.value));
    expect(keys).toEqual(expect.arrayContaining(['wings/test_wings', 'wings/other_wings', 'items/flat_sword', 'items/temoin']));
    await expect(page.locator('#bcMsg')).toContainText('Accepté par BeltariaContent');
    await expect(page.locator('#bcMsg')).not.toContainText('Refusé');
    await expect(page.locator('#bcTable tbody tr')).toHaveCount(6);
    await expect(page.locator('#bcTable tr[data-ctx="ground"]')).toContainText('non écrit');
    await expect(page.locator('#bcTable tr[data-ctx="gui"]')).toContainText('r [-30, 135, 0]');
    await expect(page.locator('#bcOver')).toContainText('display.head.translation : model.json [0, -40, 2] → [0, -23, 0]');
    // inventory: the 16 px slot shows the red (top) and blue (bottom) face, never the green second frame
    await page.click('#bcTabs button[data-ctx="gui"]');
    await expect.poll(async () => (await slotPixels(page)).red, { timeout: 5000 }).toBeGreaterThan(3);
    const px = await slotPixels(page);
    expect(px.red).toBeGreaterThan(3);
    expect(px.blue).toBeGreaterThan(3);
    expect(px.green).toBe(0);
    expect(px.redY).toBeLessThan(px.blueY);
    await noHorizontalScrollAt375(page);
    expect(problems).toEqual([]);
  });

  test('545 exclusions in the screen, French refusals with the plugin limit, export updated', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadZip(page, await packSrcFiles(page));
    await page.click('#bcTabs button[data-ctx="gui"]');
    // front checked: rotation unavailable; fit checked: translation and scale unavailable
    await expect(page.locator('#bc-on-front')).toBeChecked();
    await expect(page.locator('#bc-on-rotation')).toBeDisabled();
    await expect(page.locator('#bc-on-fit')).toBeChecked();
    await expect(page.locator('#bc-on-translation')).toBeDisabled();
    await expect(page.locator('#bc-on-scale')).toBeDisabled();
    await expect(page.locator('#bcCtxEditor')).toContainText('« front » l’exclut');
    // unchecking front frees rotation
    await page.uncheck('#bc-on-front');
    await expect(page.locator('#bc-on-rotation')).toBeEnabled();
    await expect(page.locator('#bc-on-front')).toBeEnabled();
    await page.check('#bc-on-rotation');
    await expect(page.locator('#bc-on-front')).toBeDisabled();
    // unchecking fit frees translation / scale
    await page.uncheck('#bc-on-fit');
    await expect(page.locator('#bc-on-translation')).toBeEnabled();
    await page.check('#bc-on-scale');
    await expect(page.locator('#bc-on-fit')).toBeDisabled();
    // head: translation 30 refused by the plugin (never clamped), French message with the limit
    await page.click('#bcTabs button[data-ctx="head"]');
    await typeIn(page, '#bc-translation-1', '30');
    await expect(page.locator('#bcMsg')).toContainText('Refusé par BeltariaContent');
    await expect(page.locator('#bcMsg')).toContainText('display.head.translation[1] = 30 hors de [-24 ; 24]');
    await expect(page.locator('#bcOut')).toHaveValue(/"head": \{ "translation": \[0, 30, 0\] \}/);
    await expect(page.locator('#bcTable tr[data-ctx="head"]')).toHaveAttribute('data-bad', 'true');
    // 24 exactly: accepted
    await typeIn(page, '#bc-translation-1', '24');
    await expect(page.locator('#bcMsg')).toContainText('Accepté par BeltariaContent');
    // shift: the geometry moves, the pack writes it
    await page.check('#bc-on-shift');
    await typeIn(page, '#bc-shift-1', '-6');
    expect((await entryOf(page)).shift).toEqual([0, -6, 0]);
    await noHorizontalScrollAt375(page);
    expect(problems).toEqual([]);
  });

  test('597 full pack.json downloaded: only the edited entry changes', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadZip(page, await packSrcFiles(page));
    await expect(page.locator('#bcExportInfo')).toContainText('pack.json inchangé');
    await page.click('#bcTabs button[data-ctx="head"]');
    await typeIn(page, '#bc-translation-1', '-20');
    await expect(page.locator('#bcExportInfo')).toContainText('seule cette entrée change');
    expect(await downloadPack(page)).toBe(FULL_PACK.replace('"head": { "translation": [0, -23, 0] }', '"head": { "translation": [0, -20, 0] }'));
    expect(problems).toEqual([]);
  });

  test('611 pack-src folder (folder picker) and loose files of a flat entry', async ({ page, baseURL }, testInfo) => {
    const problems = watch(page, baseURL);
    await open(page);
    const root = testInfo.outputPath('pack-src');
    for (const f of await packSrcFiles(page)) {
      const p = path.join(testInfo.outputPath(), f.name);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, f.data);
    }
    await page.setInputFiles('#bcDir', root);
    await settled(page);
    await expect(page.locator('#bcEntry')).toHaveValue('wings/test_wings');
    await page.selectOption('#bcEntry', 'items/flat_sword');
    await settled(page);
    await expect(page.locator('#bcCtxEditor')).toContainText('Placements vanilla, rien à régler');
    await expect(page.locator('#bcMsg')).toContainText('jamais appliqués');
    // loose files: texture.png alone + pack.json, given to items/flat_sword
    await page.setInputFiles('#bcFiles', [
      { name: 'texture.png', mimeType: 'image/png', buffer: await pngBuffer(page, 16, 16, 1) },
      { name: 'pack.json', mimeType: 'application/json', buffer: Buffer.from(FULL_PACK) }
    ]);
    await expect(page.locator('#bcLoose')).toBeVisible();
    await page.selectOption('#bcCat', 'items');
    await typeIn(page, '#bcId', 'flat_sword');
    await settled(page);
    await expect(page.locator('#bcEntry')).toHaveValue('*loose');
    await expect(page.locator('#bcCat')).toHaveValue('items');
    await expect(page.locator('#bcId')).toHaveValue('flat_sword');
    await expect(page.locator('#bcMsg')).toContainText('Accepté par BeltariaContent : règle CIT texture=, placements vanilla.');
    await expect(page.locator('#bcMsg')).not.toContainText('Refusé');
    await expect(page.locator('#bcCtxEditor')).toContainText('Placements vanilla, rien à régler');
    await expect(page.locator('#bc-on-rotation')).toBeDisabled();
    expect(problems).toEqual([]);
  });

  test('647 REGRESSION load: ores/armor skipped, unloaded entries apart and never falsely refused, loose files explained', async ({ page, baseURL }, testInfo) => {
    const problems = watch(page, baseURL);
    await open(page);
    // the server's "pack" folder: same sub-folders as pack-src, plus ores/ and armor/ this setting does not handle
    const files = (await packSrcFiles(page)).map((f) => ({ ...f, name: f.name.replace(/^pack-src\//, 'pack/') }));
    files.push({ name: 'pack/ores/oak_wood/texture.png', data: await pngBuffer(page, 16, 16, 1) });
    files.push({ name: 'pack/armor/demo/layer_1.png', data: await pngBuffer(page, 64, 32, 1) });
    for (const f of files) {
      const p = path.join(testInfo.outputPath(), f.name);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, f.data);
    }
    await page.setInputFiles('#bcDir', testInfo.outputPath('pack'));
    await settled(page);
    // no false "loose files" entry from ores/oak_wood: the first real wing is chosen
    await expect(page.locator('#bcEntry')).toHaveValue('wings/test_wings');
    await expect(page.locator('#bcEntry option[value="*loose"]')).toHaveCount(0);
    // only a few files loaded: the other entries of pack.json are grouped apart…
    await page.setInputFiles('#bcFiles', [
      { name: 'pack.json', mimeType: 'application/json', buffer: Buffer.from(FULL_PACK) },
      { name: 'model.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(WING_MODEL)) }
    ]);
    await settled(page);
    const group = page.locator('#bcEntry optgroup[label="Dans pack.json — fichiers non chargés"]');
    await expect(group.locator('option[value="items/flat_sword"]')).toHaveCount(1);
    // … and files without their folder are explained (unknown id)
    await expect(page.locator('#bcMsg')).toContainText('Fichiers chargés sans leur dossier');
    // an unloaded entry: a warning, never "Refusé par BeltariaContent"
    await page.selectOption('#bcEntry', 'items/flat_sword');
    await settled(page);
    await expect(page.locator('#bcMsg')).toContainText('ne sont pas chargés');
    await expect(page.locator('#bcMsg')).not.toContainText('Refusé par BeltariaContent');
    await expect(page.locator('#bcMsg')).not.toContainText('dossier absent');
    expect(problems).toEqual([]);
  });

  test('684 phone 375 px: no horizontal scroll, every context', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page);
    await loadZip(page, await packSrcFiles(page));
    const widths = () => page.evaluate(() => ({
      doc: document.documentElement.scrollWidth, body: document.body.scrollWidth,
      side: document.getElementById('bcSide').scrollWidth, sideClient: document.getElementById('bcSide').clientWidth
    }));
    for (const ctx of ['thirdperson', 'firstperson', 'head', 'gui', 'ground', 'fixed']) {
      await page.click(`#bcTabs button[data-ctx="${ctx}"]`);
      const w = await widths();
      expect(w.doc, ctx).toBeLessThanOrEqual(375);
      expect(w.body, ctx).toBeLessThanOrEqual(375);
      expect(w.side, ctx).toBeLessThanOrEqual(w.sideClient);
    }
    await page.click('#bcTabs button[data-ctx="head"]');
    await typeIn(page, '#bc-translation-1', '99'); // long error messages
    await expect(page.locator('#bcMsg')).toContainText('display.head.translation[1] = 99 hors de [-24 ; 24]');
    const w = await widths();
    expect(w.side).toBeLessThanOrEqual(w.sideClient);
    expect(w.doc).toBeLessThanOrEqual(375);
    expect(problems).toEqual([]);
  });
});

test.describe('legacy port: sliders, 3D handle, undo / redo', () => {
  test('851 slider: merged display and exported pack.json follow the dragged value, uniform scale, live preview', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadZip(page, await packSrcFiles(page));
    await page.click('#bcTabs button[data-ctx="head"]');
    // the sliders span exactly the plugin's bounds
    await expect(page.locator('#bc-translation-1-r')).toHaveAttribute('min', '-24');
    await expect(page.locator('#bc-translation-1-r')).toHaveAttribute('max', '24');
    await expect(page.locator('#bc-scale-0-r')).toHaveAttribute('max', '4');
    await expect(page.locator('#bc-rotation-2-r')).toHaveAttribute('step', '0.5');
    await slide(page, 'bc-translation-1-r', -20.5);
    expect((await rowOf(page, 'head')).translation).toEqual([0, -20.5, 0]);
    await expect(page.locator('#bc-translation-1')).toHaveValue('-20.5');
    expect(await downloadPack(page)).toBe(FULL_PACK.replace('"head": { "translation": [0, -23, 0] }', '"head": { "translation": [0, -20.5, 0] }'));
    // scale: the component is checked first (model.json values), uniform lock
    await page.check('#bc-on-scale');
    await slide(page, 'bc-scale-0-r', 1.25);
    expect((await entryOf(page)).head.scale).toEqual([1.25, 1.25, 1.25]);
    expect((await rowOf(page, 'head')).scale).toEqual([1.25, 1.25, 1.25]);
    await page.uncheck('#bcUniform');
    await slide(page, 'bc-scale-2-r', 0.5);
    expect((await entryOf(page)).head.scale).toEqual([1.25, 1.25, 0.5]);
    // shift: slider bounds = elements within [-16 ; 32] (WING_MODEL: x from -8 to 24, y from 0 to 16, z at 8)
    await expect(page.locator('#bc-on-shift')).toBeChecked();
    await expect(page.locator('#bc-shift-0-r')).toHaveAttribute('min', '-8');
    await expect(page.locator('#bc-shift-0-r')).toHaveAttribute('max', '8');
    await expect(page.locator('#bc-shift-1-r')).toHaveAttribute('min', '-16');
    await slide(page, 'bc-shift-1-r', -6.5);
    expect((await entryOf(page)).shift).toEqual([0, -6.5, 0]);
    // live preview: while dragging (input only) the entry follows, history takes the gesture on release only
    const undoBefore = await undoCount(page);
    await slide(page, 'bc-translation-1-r', -10, false);
    await expect(page.locator('#bc-translation-1')).toHaveValue('-10');
    expect((await rowOf(page, 'head')).translation).toEqual([0, -10, 0]);
    const undoDuring = await undoCount(page);
    await page.locator('#bc-translation-1-r').dispatchEvent('change');
    await expect(page.locator('#bcHistory')).toHaveAttribute('data-undo', String(undoDuring + 1));
    expect(undoDuring).toBe(undoBefore);
    expect(problems).toEqual([]);
  });

  test('900 sliders: plugin exclusions (front / fit) and a typed value out of bounds shown refused, never clamped', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadZip(page, await packSrcFiles(page));
    await page.click('#bcTabs button[data-ctx="gui"]');
    // fit checked: translation and scale sliders disabled, with the reason; front: rotation disabled
    await expect(page.locator('#bc-translation-0-r')).toBeDisabled();
    await expect(page.locator('#bc-scale-0-r')).toBeDisabled();
    await expect(page.locator('#bc-rotation-0-r')).toBeDisabled();
    await expect(page.locator('#bcCtxEditor')).toContainText('Exclu : « fit » la calcule');
    await expect(page.locator('#bc-on-translation')).toBeDisabled();
    await expect(page.locator('#bc-on-rotation')).toBeDisabled();
    // the fit slider spans ]0 ; 32] and works
    await expect(page.locator('#bc-fit-r')).toHaveAttribute('max', '32');
    expect(Number(await page.locator('#bc-fit-r').getAttribute('min'))).toBeGreaterThan(0);
    await slide(page, 'bc-fit-r', 12);
    expect((await entryOf(page)).gui).toEqual({ front: true, fit: 12 });
    // head: 30 typed, refused by the plugin and not clamped; the field is marked, the slider stays at the bound
    await page.click('#bcTabs button[data-ctx="head"]');
    await typeIn(page, '#bc-translation-1', '30');
    await expect(page.locator('#bcMsg')).toContainText('display.head.translation[1] = 30 hors de [-24 ; 24]');
    await expect(page.locator('#bc-translation-1')).toHaveAttribute('data-bad', 'true');
    expect(await page.locator('#bc-translation-1-r').inputValue()).toBe('24');
    expect((await entryOf(page)).head.translation).toEqual([0, 30, 0]);
    expect((await rowOf(page, 'head')).translation).toEqual([0, 30, 0]);
    expect(problems).toEqual([]);
  });

  // The exact numbers of the legacy simulated gesture (0.15625 block -> [0, -21, 0], magnet, -0.128, 8°, ×1.5,
  // shift) are pinned in app/items/gesture.test.ts through gestureEdit; here the same targets are reached
  // with the handle's keys (one magnet step per press, one history step per press).
  test('934 handle (keys): exact translation in helmet units, magnet, rotation, exclusions, undo / redo', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadZip(page, await packSrcFiles(page));
    await page.click('#bcTabs button[data-ctx="head"]');
    await expect(page.locator('#bcTools button[data-mode="translate"]')).toHaveAttribute('aria-pressed', 'true');
    const Y = page.locator('[data-axis="Y"]');
    await expect(Y).toBeVisible();
    // armor stand: 1 unit = 1.25/16 block; 8 presses of 0.25 unit = 2 units up
    await Y.focus();
    for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowUp');
    expect((await entryOf(page)).head.translation).toEqual([0, -21, 0]);
    await expect(page.locator('#bcHistory')).toHaveAttribute('data-undo', '8');
    await expect(page.locator('#bcOut')).toHaveValue(/"head": \{ "translation": \[0, -21, 0\] \}/);
    // the handle follows the model (data-anchor is rounded to 4 decimals, hence precision 3)
    await nextFrames(page);
    const anchor1 = JSON.parse(await page.locator('#bcView canvas[role="img"]').getAttribute('data-anchor'));
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    expect((await entryOf(page)).head.translation).toEqual([0, -20.5, 0]);
    await expect.poll(async () => JSON.parse(await page.locator('#bcView canvas[role="img"]').getAttribute('data-anchor'))[1] - anchor1[1]).toBeCloseTo(0.5 * 1.25 / 16, 3);
    // rotation: R, one 15° step around the handle's X axis (model.json -7, +15)
    await page.keyboard.press('r');
    await expect(page.locator('#bcTools button[data-mode="rotate"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-axis="X"]').focus();
    await page.keyboard.press('ArrowUp');
    expect((await entryOf(page)).head.rotation).toEqual([8, 0, 0]);
    // scale: S, from model.json (2) to 3 in 0.05 steps, uniform lock
    await page.keyboard.press('s');
    await expect(page.locator('#bcTools button[data-mode="scale"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-axis="Y"]').focus();
    for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowUp');
    expect((await entryOf(page)).head.scale).toEqual([3, 3, 3]);
    // fields in step with the handle
    await expect(page.locator('#bc-scale-1')).toHaveValue('3');
    await expect(page.locator('#bc-rotation-0')).toHaveValue('8');
    await expect(page.locator('#bcHistory')).toHaveAttribute('data-undo', '31');
    // undo / redo: Ctrl+Z, the button, Ctrl+Y, Ctrl+Shift+Z
    await page.locator('#bcView canvas[role="img"]').first().focus();
    await page.keyboard.press('Control+z');
    expect((await entryOf(page)).head.scale).toEqual([2.95, 2.95, 2.95]);
    await page.click('#bcUndo');
    expect((await entryOf(page)).head.scale).toEqual([2.9, 2.9, 2.9]);
    await page.locator('#bcView canvas[role="img"]').first().focus();
    await page.keyboard.press('Control+y');
    expect((await entryOf(page)).head.scale).toEqual([2.95, 2.95, 2.95]);
    await expect(page.locator('#bcHistory')).toHaveAttribute('data-undo', '30');
    await expect(page.locator('#bcHistory')).toHaveAttribute('data-redo', '1');
    await page.keyboard.press('Control+Shift+z');
    expect((await entryOf(page)).head.scale).toEqual([3, 3, 3]);
    await expect(page.locator('#bc-scale-0')).toHaveValue('3');
    while (await page.locator('#bcUndo').isEnabled()) await page.click('#bcUndo');
    expect(await downloadPack(page)).toBe(FULL_PACK); // back to the byte
    // G / R / S keys
    await page.locator('#bcView canvas[role="img"]').first().focus();
    await page.keyboard.press('r');
    await expect(page.locator('#bcTools button[aria-pressed="true"]')).toHaveAttribute('data-mode', 'rotate');
    await page.keyboard.press('s');
    await expect(page.locator('#bcTools button[aria-pressed="true"]')).toHaveAttribute('data-mode', 'scale');
    await page.keyboard.press('g');
    await expect(page.locator('#bcTools button[aria-pressed="true"]')).toHaveAttribute('data-mode', 'translate');
    // exclusions: inventory (front + fit) -> move, rotate, scale and shift refused with the reason
    await page.click('#bcTools button[data-mode="shift"]');
    await page.click('#bcTabs button[data-ctx="gui"]');
    for (const mode of ['translate', 'rotate', 'scale', 'shift']) await expect(page.locator(`#bcTools button[data-mode="${mode}"]`), mode).toBeDisabled();
    await expect(page.locator('[data-axis]')).toHaveCount(0);
    await expect(page.locator('#bcGizmoWhy')).toContainText('« fit » recentre le modèle');
    await expect(page.locator('#bcTools button[data-mode="rotate"]')).toBeDisabled();
    await page.locator('#bcView canvas[role="img"]').first().focus();
    await page.keyboard.press('r');
    await expect(page.locator('#bcTools button[aria-pressed="true"]')).toHaveAttribute('data-mode', 'shift');
    expect((await entryOf(page)).gui).toEqual({ front: true, fit: 20 });
    expect(problems).toEqual([]);
  });

  test('1011 handle with the mouse: dragging the X arrow moves translation X only, orbit frozen during the gesture', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadZip(page, await packSrcFiles(page));
    await page.click('#bcTabs button[data-ctx="head"]');
    const X = page.locator('[data-axis="X"]');
    await expect(X).toBeVisible();
    const canvas = page.locator('#bcView canvas[role="img"]');
    await nextFrames(page, 'head');
    const vp0 = await canvas.getAttribute('data-vp');
    const before = (await entryOf(page)).head.translation;
    const start = await center(X);
    const origin = await anchorOnPage(page);
    // along the arrow, outwards
    const len = Math.hypot(start.x - origin.x, start.y - origin.y);
    const ux = (start.x - origin.x) / len, uy = (start.y - origin.y) / len;
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(start.x + 6 * i * ux, start.y + 6 * i * uy);
    await page.mouse.up();
    const after = (await entryOf(page)).head.translation;
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).toBe(-23);
    expect(after[2]).toBe(0);
    await expect(page.locator('#bcHistory')).toHaveAttribute('data-undo', '1');
    expect(await canvas.getAttribute('data-vp')).toBe(vp0);
    await expect(page.locator('#bc-translation-0')).toHaveValue(String(after[0]));
    expect(problems).toEqual([]);
  });
});

test.describe('legacy port: mannequin, skin and 1.8 armor', () => {
  test('1040 pack armors listed (64×32, 128×64, layer.png, incomplete refused) and drawn on the player', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadZip(page, await armorPackFiles(page));
    await expect(page.locator('#bcArmor option')).toHaveText(['aucune', 'fer_test', 'hd_test', 'incomplete — refusé : layer_2.png absente (ni layer.png)', 'seule']);
    await expect(page.locator('#bcArmor option[value="incomplete"]')).toHaveJSProperty('disabled', true);
    await page.click('#bcTabs button[data-ctx="thirdperson"]');
    await page.click('#bcTools button[data-mode="off"]');
    await page.uncheck('#bcShowItem');
    // no armor: the mannequin's shirt on the chest
    await playerColor(page, 'body', [0, 4, -3], (r, g, b) => g > 80 && b > 80 && r < 110 && Math.abs(g - b) < 40);
    // fer_test (64 × 32): magenta chestplate (layer 1, inflated by 1), cyan leggings (layer 2, 0.5)
    await page.selectOption('#bcArmor', 'fer_test');
    await expect(page.locator('#bcView canvas[role="img"]')).toHaveAttribute('data-armor', '64x32');
    await playerColor(page, 'body', [0, 4, -3], (r, g, b) => r > 120 && b > 120 && g < 60);
    await playerColor(page, 'rightLeg', [0, 5, -2.5], (r, g, b) => g > 120 && b > 120 && r < 60);
    await playerColor(page, 'rightArm', [-1, 4, -3], (r, g, b) => r > 120 && b > 120 && g < 60);
    const meshes = (await page.locator('#bcView canvas[role="img"]').getAttribute('data-meshes')).split(' ');
    expect(meshes).toEqual(expect.arrayContaining(['body:armor1', 'body:armor2', 'headwear:armor1', 'leftLeg:armor1']));
    // hd_test (128 × 64): same areas, HD texture
    await page.selectOption('#bcArmor', 'hd_test');
    await expect(page.locator('#bcView canvas[role="img"]')).toHaveAttribute('data-armor', '128x64');
    await expect(page.locator('#bcManInfo')).toContainText('Armure hd_test : couche 1 128 × 64');
    await expect(page.locator('#bcManInfo')).toContainText('couche 2 128 × 64');
    await playerColor(page, 'body', [0, 4, -3], (r, g, b) => r > 120 && g > 120 && b < 60);
    await playerColor(page, 'rightLeg', [0, 5, -2.5], (r, g, b) => b > 120 && r < 60 && g < 60);
    // layer.png alone: both layers
    await page.selectOption('#bcArmor', 'seule');
    await playerColor(page, 'body', [0, 4, -3], (r, g, b) => r > 150 && g > 50 && g < 140 && b < 50);
    // incomplete: refused as the plugin does, cannot be chosen (the reason is in the option)
    await expect(page.locator('#bcArmor option[value="incomplete"]')).toBeDisabled();
    // head view (wings worn by the armor stand): the armed player is there too; can be hidden
    await page.selectOption('#bcArmor', 'fer_test');
    await page.click('#bcTabs button[data-ctx="head"]');
    await expect(page.locator('#bcView canvas[role="img"]')).toHaveAttribute('data-player', '1');
    await page.uncheck('#bcShowPlayer');
    await expect(page.locator('#bcView canvas[role="img"]')).toHaveAttribute('data-player', '0');
    // "aucune"
    await page.check('#bcShowPlayer');
    await page.selectOption('#bcArmor', '');
    await expect(page.locator('#bcView canvas[role="img"]')).toHaveAttribute('data-armor', '');
    await expect(page.locator('#bcManInfo')).toContainText('Sans armure.');
    expect(problems).toEqual([]);
  });

  test('1087 armor layers loaded without a pack, 64×64 and 64×32 skins (left limbs mirrored), skin refused', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadZip(page, await packSrcFiles(page));
    await page.click('#bcTabs button[data-ctx="thirdperson"]');
    await page.click('#bcTools button[data-mode="off"]');
    await page.uncheck('#bcShowItem');
    // layers picked by hand
    await page.setInputFiles('#bcArmorFiles', [
      { name: 'layer_1.png', mimeType: 'image/png', buffer: await rectPng(page, 64, 32, layer1('#ff00ff')) },
      { name: 'layer_2.png', mimeType: 'image/png', buffer: await rectPng(page, 64, 32, layer2('#00ffff')) }]);
    await expect(page.locator('#bcView canvas[role="img"]')).toHaveAttribute('data-armor', '64x32');
    await expect(page.locator('#bcArmor')).toHaveValue('couches chargées');
    await playerColor(page, 'rightLeg', [0, 5, -2.5], (r, g, b) => g > 120 && b > 120 && r < 60);
    await page.selectOption('#bcArmor', '');
    // 64 × 64 skin: front of the chest green
    await page.setInputFiles('#bcSkinFile', { name: 'skin.png', mimeType: 'image/png', buffer: await rectPng(page, 64, 64, [[20, 20, 8, 12, '#00ff00']]) });
    await expect(page.locator('#bcSkin')).toHaveValue('custom');
    await playerColor(page, 'body', [0, 6, -2], (r, g, b) => g > 120 && r < 60 && b < 60);
    // 64 × 32 skin: the front of the right leg (red) is copied onto the left leg
    await page.setInputFiles('#bcSkinFile', { name: 'legacy.png', mimeType: 'image/png', buffer: await rectPng(page, 64, 32, [[4, 20, 4, 12, '#ff0000']]) });
    await playerColor(page, 'leftLeg', [0, 6, -2], (r, g, b) => r > 120 && g < 60 && b < 60);
    await playerColor(page, 'rightLeg', [0, 6, -2], (r, g, b) => r > 120 && g < 60 && b < 60);
    // a size the 1.8 client refuses: message, skin unchanged
    await page.setInputFiles('#bcSkinFile', { name: 'bad.png', mimeType: 'image/png', buffer: await rectPng(page, 32, 32, [[0, 0, 32, 32, '#123456']], 32) });
    await expect(page.locator('#bcMannequin [data-tone="err"]')).toContainText('64 × 64 ou 64 × 32');
    await playerColor(page, 'leftLeg', [0, 6, -2], (r, g, b) => r > 120 && g < 60 && b < 60);
    // back to the default mannequin
    await page.selectOption('#bcSkin', 'default');
    await playerColor(page, 'body', [0, 4, -2], (r, g, b) => g > 80 && b > 80 && r < 110 && Math.abs(g - b) < 40);
    expect(problems).toEqual([]);
  });

  test('1120 phone 375 px: sliders and handle bar without horizontal scroll, 3D view clear, handle by touch', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const problems = watch(page, baseURL);
    await open(page);
    await loadZip(page, await armorPackFiles(page));
    await page.selectOption('#bcArmor', 'hd_test');
    await expect(page.locator('#bcView canvas[role="img"]')).toHaveAttribute('data-armor', '128x64');
    for (const ctx of ['thirdperson', 'head', 'gui', 'ground', 'fixed', 'firstperson']) {
      await page.click(`#bcTabs button[data-ctx="${ctx}"]`);
      const w = await page.evaluate(() => {
        const v = document.getElementById('bcView').getBoundingClientRect();
        const t = document.getElementById('bcTools').getBoundingClientRect();
        const hud = document.getElementById('bcHud').getBoundingClientRect();
        const sl = document.getElementById('bc-translation-1-r').getBoundingClientRect();
        const side = document.getElementById('bcSide');
        return { doc: document.documentElement.scrollWidth, side: side.scrollWidth, sideClient: side.clientWidth,
          toolsRight: t.right, viewRight: v.right, hudH: hud.height, viewH: v.height, sliderW: sl.width };
      });
      expect(w.doc, ctx).toBeLessThanOrEqual(375);
      expect(w.side, ctx).toBeLessThanOrEqual(w.sideClient);
      expect(w.toolsRight, ctx).toBeLessThanOrEqual(w.viewRight);
      expect(w.hudH, ctx).toBeLessThan(w.viewH * 0.5);
      expect(w.sliderW, ctx).toBeGreaterThan(80); // usable with a finger
    }
    // a touch gesture on the X arrow, head view
    await page.click('#bcTabs button[data-ctx="head"]');
    await page.uncheck('#bcShowPlayer');
    const X = page.locator('[data-axis="X"]');
    await X.scrollIntoViewIfNeeded();
    await expect(X).toBeVisible();
    const before = (await entryOf(page)).head.translation;
    const p = await center(X);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
    for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x - 5 * i, y: p.y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(async () => (await entryOf(page)).head.translation[0]).not.toBe(before[0]);
    const after = (await entryOf(page)).head.translation;
    expect(after.slice(1)).toEqual(before.slice(1));
    expect(problems).toEqual([]);
    await context.close();
  });
});

test.describe('legacy port: ores section of pack.json', () => {
  test('1263 ores/<host> entries, six contexts, sliders, handle, textured cube and pack.json export', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const { text, files } = await orePack(page);
    await loadZip(page, files); // entries with a model first
    const ores = (await page.locator('#bcEntry option').evaluateAll((os) => os.map((o) => o.value))).filter((k) => k.startsWith('ores/'));
    expect(ores).toEqual(['ores/oak_wood', 'ores/smooth_stone']);
    await page.selectOption('#bcEntry', 'ores/smooth_stone');
    await settled(page);
    await expect(page.locator('#bcMsg')).not.toContainText('Refusé');
    expect(await rowOf(page, 'thirdperson')).toEqual({ rotation: [10, -45, 170], translation: [0, 1.5, -2.75], scale: [0.3, 0.3, 0.3] });
    await expect(page.locator('#bcTable tr[data-ctx="thirdperson"]')).toContainText('pack.json impose scale');
    await expect(page.locator('#bcTable tr[data-ctx="gui"]')).toContainText('non écrit');
    await expect(page.locator('#bcMsg')).toContainText('Accepté par BeltariaContent');
    await expect(page.locator('#bcMsg')).toContainText('SANS son .mcmeta');
    // six contexts: each tab draws the item
    for (const ctx of ['thirdperson', 'firstperson', 'head', 'gui', 'ground', 'fixed']) {
      await page.click(`#bcTabs button[data-ctx="${ctx}"]`);
      await expect(page.locator('#bcView canvas[role="img"]')).toHaveAttribute('data-ctx', ctx);
      await expect(page.locator('#bcViewNote'), ctx).not.toContainText('Aucun aperçu');
    }
    // inventory: the 16 px slot shows the texture (first frame: red on top, blue below), never the green
    await page.click('#bcTabs button[data-ctx="gui"]');
    await expect.poll(async () => page.evaluate(() => {
      const d = document.getElementById('bcSlot16').getContext('2d').getImageData(0, 0, 16, 16).data;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 120 && d[i + 1] < 90) return true;
      return false;
    }), { timeout: 5000 }).toBe(true);
    expect((await slotPixels(page)).green).toBe(0);
    // slider: head, translation Y -> the ores section is rewritten, nothing else
    await page.click('#bcTabs button[data-ctx="head"]');
    await page.check('#bc-on-translation');
    await slide(page, 'bc-translation-1-r', -4);
    expect(await entryOf(page)).toEqual({ thirdperson: { scale: [0.3, 0.3, 0.3] }, head: { translation: [0, -4, 0] } });
    const exported = await downloadPack(page);
    expect(JSON.parse(exported).ores.smooth_stone).toEqual({ thirdperson: { scale: [0.3, 0.3, 0.3] }, head: { translation: [0, -4, 0] } });
    expect(exported.slice(0, text.indexOf('"ores"'))).toBe(text.slice(0, text.indexOf('"ores"')));
    // handle: third person, a move (exact inverse of the render chain), undoable
    await page.click('#bcTabs button[data-ctx="thirdperson"]');
    await page.click('#bcTools button[data-mode="translate"]');
    await page.locator('[data-axis="Y"]').focus();
    await page.keyboard.press('ArrowUp');
    expect((await entryOf(page)).thirdperson.translation).toBeDefined();
    await page.locator('#bcView canvas[role="img"]').first().focus();
    await page.keyboard.press('Control+z');
    expect((await entryOf(page)).thirdperson.translation).toBeUndefined();
    // oak_wood: a folder without an entry in pack.json -> the stone's view, the export adds the key
    await page.selectOption('#bcEntry', 'ores/oak_wood');
    await settled(page);
    await expect(page.locator('#bcMsg')).not.toContainText('Refusé');
    expect(await rowOf(page, 'thirdperson')).toEqual(STONE_TP);
    await page.click('#bcTabs button[data-ctx="gui"]');
    await page.check('#bc-on-fit');
    await slide(page, 'bc-fit-r', 12);
    expect(JSON.parse(await downloadPack(page)).ores.oak_wood).toEqual({ gui: { fit: 12 } });
    expect(problems).toEqual([]);
  });

  test('1325 an unknown host in the ores section refuses the other entries too (the whole pack)', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const { files } = await orePack(page, { mithril_ore: { gui: { fit: 12 } } });
    await loadZip(page, files);
    await expect(page.locator('#bcMsg')).toContainText('Refusé par BeltariaContent');
    await expect(page.locator('#bcMsg')).toContainText('pack.json : ores.mithril_ore : aucun bloc hôte de ce nom');
    await page.selectOption('#bcEntry', 'ores/mithril_ore');
    await settled(page);
    await expect(page.locator('#bcMsg')).toContainText('refuse l\'assemblage du pack ENTIER');
    expect(problems).toEqual([]);
  });
});

// ==========================================================================================================
// The new screen's own browser checks
// ==========================================================================================================
test.describe('Items screen: folder, refusals, text, keyboard, layout', () => {
  test('the opened BeltariaContent folder is read from pack-src/ with no extra step, and can be read again', async ({ page, baseURL }) => {
    await page.addInitScript(STUB_PICKER);
    const problems = watch(page, baseURL);
    const files = (await (async () => { await page.goto(APP, { waitUntil: 'load' }); return packSrcFiles(page); })())
      .map((f) => ({ path: f.name, data: Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data) }));
    await openPack(page, 'ItemPack', files);
    await expect(page.locator('#itemsPackStatus')).toHaveText('Entrées lues dans le dossier ouvert « ItemPack » (pack-src/).');
    await settled(page);
    await expect(page.locator('#bcEntry')).toHaveValue('wings/test_wings');
    await expect(page.locator('#bcMsg')).toContainText('Accepté par BeltariaContent');
    await page.getByRole('button', { name: 'Relire le dossier' }).click();
    await settled(page);
    await expect(page.locator('#bcEntry')).toHaveValue('wings/test_wings');
    await noHorizontalScrollAt375(page);
    expect(problems).toEqual([]);
  });

  test('refused ids and unwritable numbers are explained in French, the entry unchanged', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#bcFiles', [
      { name: 'texture.png', mimeType: 'image/png', buffer: await pngBuffer(page, 16, 16, 1) },
      { name: 'pack.json', mimeType: 'application/json', buffer: Buffer.from(FULL_PACK) }
    ]);
    await settled(page);
    await typeIn(page, '#bcId', 'Mauvais ID');
    await expect(page.locator('#bcMsg li', { hasText: 'Mauvais ID' })).toHaveText('Identifiant « Mauvais ID » refusé : seulement a-z, 0-9, _, . et - (minuscules).');
    await loadZip(page, await packSrcFiles(page));
    await page.click('#bcTabs button[data-ctx="head"]');
    await typeIn(page, '#bc-translation-1', '1e39');
    await expect(page.locator('#bcMsg')).toContainText('refusé, un nombre de pack.json doit tenir dans un flottant (de -3,4 × 10³⁸ à 3,4 × 10³⁸)');
    await typeIn(page, '#bc-translation-1', 'abc');
    await expect(page.locator('#bcMsg')).toContainText('translation Y : nombre attendu');
    expect((await entryOf(page)).head.translation).toEqual([0, -23, 0]);
    await expect(page.locator('#bcHistory')).toHaveAttribute('data-undo', '0');
    expect(problems).toEqual([]);
  });

  test('file names and typed text are shown as text, never as HTML', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const evil = '<img src=x onerror="window.__xss=1">';
    await page.setInputFiles('#bcFiles', [
      { name: 'texture.png', mimeType: 'image/png', buffer: await pngBuffer(page, 16, 16, 1) },
      { name: 'pack.json', mimeType: 'application/json', buffer: Buffer.from(FULL_PACK) }
    ]);
    await settled(page);
    await typeIn(page, '#bcId', evil);
    await expect(page.locator('#bcMsg li', { hasText: evil })).toHaveText(`Identifiant « ${evil} » refusé : seulement a-z, 0-9, _, . et - (minuscules).`);
    await page.click('#items-tab-relief');
    await page.setInputFiles('#itemUpload', { name: `${evil}.png`, mimeType: 'image/png', buffer: Buffer.from('not a png') });
    await expect(page.locator('#items-panel-relief [data-tone="err"]')).toContainText(`Image illisible : ${evil}.png`);
    expect(await page.locator('main img').count()).toBe(0);
    expect(await page.evaluate(() => window.__xss)).toBeUndefined();
    expect(problems).toEqual([]);
  });

  test('keyboard: screen tabs, context tabs, view keys, handle arrows, Ctrl+Z / Ctrl+Y, G / R / S', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    // screen tabs (arrows, Home, End)
    await page.focus('#items-tab-entry');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#items-tab-relief')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#items-tab-relief')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(page.locator('#items-tab-entry')).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.locator('#items-tab-relief')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#items-tab-entry')).toHaveAttribute('aria-selected', 'true');
    await loadZip(page, await packSrcFiles(page));
    // context tabs
    await page.focus('#bc-tab-thirdperson');
    await page.keyboard.press('End');
    await expect(page.locator('#bc-tab-fixed')).toBeFocused();
    await expect(page.locator('#bc-tab-fixed')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(page.locator('#bc-tab-thirdperson')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#bc-tab-fixed')).toHaveAttribute('aria-selected', 'true');
    await page.click('#bcTabs button[data-ctx="head"]');
    // the view: arrows orbit, 0 recentres
    const canvas = page.locator('#bcView canvas[role="img"]');
    await nextFrames(page, 'head');
    const vp0 = await canvas.getAttribute('data-vp');
    await canvas.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(canvas).not.toHaveAttribute('data-vp', vp0);
    await page.keyboard.press('0');
    await expect(canvas).toHaveAttribute('data-vp', vp0);
    // handle arrows: one step per press, down undoes up
    await page.locator('[data-axis="Y"]').focus();
    await page.keyboard.press('ArrowUp');
    expect((await entryOf(page)).head.translation).toEqual([0, -22.75, 0]);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowLeft');
    expect((await entryOf(page)).head.translation).toEqual([0, -23.25, 0]);
    await page.keyboard.press('Control+z');
    expect((await entryOf(page)).head.translation).toEqual([0, -23, 0]);
    await page.keyboard.press('Control+y');
    expect((await entryOf(page)).head.translation).toEqual([0, -23.25, 0]);
    // G / R / S, and never while typing in a field
    await page.keyboard.press('r');
    await expect(page.locator('#bcTools button[aria-pressed="true"]')).toHaveAttribute('data-mode', 'rotate');
    await page.focus('#bc-translation-1');
    await page.keyboard.press('s');
    await expect(page.locator('#bcTools button[aria-pressed="true"]')).toHaveAttribute('data-mode', 'rotate');
    await canvas.focus();
    await page.keyboard.press('s');
    await expect(page.locator('#bcTools button[aria-pressed="true"]')).toHaveAttribute('data-mode', 'scale');
    await page.keyboard.press('g');
    await expect(page.locator('#bcTools button[aria-pressed="true"]')).toHaveAttribute('data-mode', 'translate');
    expect(problems).toEqual([]);
  });

  test('handle buttons and screen controls are at least 44 px; no horizontal scroll at 375 px on either tab', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await loadZip(page, await packSrcFiles(page));
    await page.click('#bcTabs button[data-ctx="head"]');
    await expect(page.locator('[data-axis]')).toHaveCount(3);
    for (const axis of ['X', 'Y', 'Z']) {
      const b = await page.locator(`[data-axis="${axis}"]`).boundingBox();
      expect(b.width, axis).toBeGreaterThanOrEqual(44);
      expect(b.height, axis).toBeGreaterThanOrEqual(44);
    }
    for (const sel of ['#bcTools button[data-mode="translate"]', '#bcUndo', '#bcDlPack', '#bc-tab-head', '#items-tab-relief']) {
      const b = await page.locator(sel).boundingBox();
      expect(b.height, sel).toBeGreaterThanOrEqual(44);
    }
    await noHorizontalScrollAt375(page);
    for (const ctx of ['thirdperson', 'firstperson', 'head', 'gui', 'ground', 'fixed']) {
      await page.click(`#bcTabs button[data-ctx="${ctx}"]`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), ctx).toBeLessThanOrEqual(375);
    }
    await page.click('#items-tab-relief');
    await page.setInputFiles('#itemUpload', { name: 'epee.png', mimeType: 'image/png', buffer: await pngBuffer(page, 16, 16, 1) });
    await expect(page.locator('#statusText')).toHaveText('Item simple : 16x16');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    expect(problems).toEqual([]);
  });
});
