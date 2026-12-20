// The "Minerais" screen of the new Studio (next/#/ores): the ore editor rebuilt on the shared rules.
// The first block ports the old page's interface tests case for case (its rule tests run on the pure
// modules, in Vitest). The next blocks cover what the new screen adds: the opened pack folder, newest
// load wins, the refusals at the screen boundary, text shown as text, the keyboard, touch targets.
// Every state checks: no error, no outside request, no horizontal scroll at 375 px. Every file, zip,
// PNG and folder here is synthetic, built by the test.
const fs = require('fs');
const zlib = require('zlib');
const { test, expect } = require('@playwright/test');

const SCREEN = '/next/#/ores';
const APP = '/next/';
const TITLE = 'Minerais';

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
/** `frames` stacked 16x16 images: red over blue, then green over yellow (as the old spec drew them). */
const framesPng = (frames) => png(16, 16 * frames, (x, y) => {
  const f = Math.floor(y / 16), top = y % 16 < 8;
  if (f === 0) return top ? [255, 0, 0, 255] : [0, 0, 255, 255];
  return top ? [0, 255, 0, 255] : [255, 255, 0, 255];
});

function buildZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const comp = zlib.deflateRawSync(bytes);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = zlib.crc32(bytes) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(bytes.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(bytes.length, 24); ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, comp); centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// A commented ores.yml in the plugin's style (synthetic), the same as the old spec's.
const COMMENTED = `# En-tete : tout ceci doit survivre aux modifications.
#   host : l'etat vanilla occupe

ruby_like:            # premier minerai
  host: smooth_stone
  name: "&cRubis factice"   # le nom
  tool: DIAMOND_PICKAXE
  drop:
    item: ruby_like_gem
    amount: 1
    experience: [3, 7]
  veins-per-chunk: 1
  vein-size: 4
  min-y: 0
  max-y: 12
  worlds: [world]

# Un bloc de rangement, sans generation.
block_like:
  host: oak_wood
  tool: IRON_PICKAXE

#exemple_commente:
#  host: jungle_wood
`;

const PACK_JSON = JSON.stringify({ description: 'x', 'marker-key': 'beltaria:id', 'base-item': 'stone', folders: { ores: 'beltaria/minerais' }, ores: { smooth_stone: { thirdperson: { scale: [0.3, 0.3, 0.3] } } } }, null, 2);

const pluginZip = () => buildZip([
  { name: 'BeltariaContent/ores.yml', data: COMMENTED },
  { name: 'BeltariaContent/pack/pack.json', data: PACK_JSON },
  { name: 'BeltariaContent/pack/ores/smooth_stone/texture.png', data: framesPng(2) },
  { name: 'BeltariaContent/pack/ores/smooth_stone/texture.png.mcmeta', data: '{"animation":{"frametime":2}}' },
  { name: 'BeltariaContent/pack/ores/oak_wood/texture.png', data: framesPng(1) },
  { name: 'BeltariaContent/pack/ores/birch_wood/texture.png', data: framesPng(1) },
  { name: 'BeltariaContent/pack/ores/mithril/texture.png', data: framesPng(1) },
]);
const zipFile = (name, buffer) => ({ name, mimeType: 'application/zip', buffer });
const ymlFile = (name, text) => ({ name, mimeType: 'text/yaml', buffer: Buffer.from(text, 'utf8') });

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
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.setViewportSize(size);
  expect(problems).toEqual([]);
}

async function open(page) {
  await page.goto(SCREEN, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText(TITLE);
}

/** Moves inside the app by its hash (no reload: the app-level stores keep what they hold). */
async function goInApp(page, hash, title) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await expect(page.locator('main h1')).toHaveText(title);
}

const status = (page) => page.locator('#ores-status');
const host = (page, id) => page.locator(`[data-host="${id}"]`);
const oreBtn = (page, id) => page.locator(`#ores-list button[data-id="${id}"]`);
const loc = (page) => page.locator('#ores-msgs li button');

/** Commits a text field the way a user does: fills it, then leaves it (the change event). */
async function commit(page, selector, value) {
  await page.fill(selector, value);
  await page.locator(selector).dispatchEvent('change');
}

/** Clicks "Télécharger ores.yml" and returns the file name and bytes of the download. */
async function download(page) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#ores-dl')]);
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync(await dl.path()) };
}

/** A real drop event of files on the screen. */
async function drop(page, files) {
  await page.evaluate((list) => {
    const dt = new DataTransfer();
    for (const { name, b64, type } of list) dt.items.add(new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], name, { type }));
    document.querySelector('section[aria-labelledby="ores-h-files"]')
      .dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, files.map((f) => ({ name: f.name, type: f.mimeType, b64: f.buffer.toString('base64') })));
}

/* ---------- synthetic folder in the origin private file system ---------- */

/** The picker returns the private-file-system directory named in localStorage "pick". */
const STUB_PICKER = () => {
  window.showDirectoryPicker = async () => {
    let dir = await navigator.storage.getDirectory();
    for (const name of (localStorage.getItem('pick') ?? '').split('/')) dir = await dir.getDirectoryHandle(name);
    return dir;
  };
};

const RESOURCES = ['config.yml', 'items.yml', 'lang.yml'].map((f) => `src/main/resources/${f}`);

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

/** A folder laid out like BeltariaContent: its ores.yml, pack-src/pack.json and pack-src/ores/<host>/. */
function folderFiles(oresYml, extra = []) {
  return [
    ...RESOURCES.map((p) => ({ path: p, data: Buffer.from('a: 1\n') })),
    { path: 'src/main/resources/ores.yml', data: Buffer.from(oresYml) },
    { path: 'pack-src/pack.json', data: Buffer.from(PACK_JSON) },
    { path: 'pack-src/ores/smooth_stone/texture.png', data: framesPng(2) },
    { path: 'pack-src/ores/smooth_stone/texture.png.mcmeta', data: Buffer.from('{"animation":{"frametime":2}}') },
    ...extra,
  ];
}

async function openPack(page, root, files) {
  await page.goto(APP, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText('Atelier');
  await writeFiles(page, root, files);
  await page.evaluate((r) => { localStorage.setItem('pick', r); }, root);
  const panel = page.getByRole('region', { name: 'Dossier du pack' });
  await panel.getByRole('button', { name: /Ouvrir le dossier BeltariaContent|Changer de dossier/ }).click();
  await expect(panel).toContainText('Dossier ouvert : ' + root);
  await goInApp(page, '#/ores', TITLE);
}

/* =========================================================================
 * Ported from tests/ores-editor.spec.js, "interface Minerais (ores.yml)"
 * ========================================================================= */
test.describe('ores: flows of the old page', () => {
  test('plugin folder as a .zip: hosts, textures, pack notes, form, generation, output', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await page.setViewportSize({ width: 1400, height: 1000 });
    await open(page);
    // The way back: the app's navigation, and the old page still linked.
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Atelier', exact: true })).toHaveAttribute('href', '#/');
    await expect(page.locator('main a[data-legacy][href="../ores-editor.html"]')).toHaveText('Éditeur de minerais');
    await page.setInputFiles('#ores-pick-files', zipFile('BeltariaContent.zip', pluginZip()));
    await expect(status(page)).toHaveText('Accepté par BeltariaContent : 2 minerai(s), 2 hôte(s) sur 10.');
    await expect(page.locator('#ores-list button[aria-pressed="true"]')).toHaveAttribute('data-id', 'ruby_like');
    await expect(page.locator('#ores-files-info')).toContainText('7 fichier(s) lus, ores.yml : BeltariaContent/ores.yml, pack.json : BeltariaContent/pack/pack.json ; 3 texture(s) de minerai.');
    // textures read: exactly smooth_stone (animated), oak_wood and birch_wood
    for (const id of ['oak_wood', 'birch_wood']) await expect(host(page, id)).toContainText('texture 16×16');
    for (const id of ['smooth_sandstone', 'smooth_quartz', 'smooth_red_sandstone', 'spruce_wood', 'jungle_wood', 'acacia_wood', 'dark_oak_wood']) await expect(host(page, id)).toContainText('pas de texture');
    // hosts: taken / free, texture, item view set in pack.json
    await expect(page.locator('#ores-host-count')).toHaveText('2 / 10 pris');
    await expect(host(page, 'smooth_stone')).toContainText('pris par ruby_like');
    await expect(host(page, 'smooth_stone')).toContainText('texture animée 2 img.');
    await expect(host(page, 'smooth_stone')).toContainText('vue d\'item réglée (pack.json)');
    await expect(host(page, 'jungle_wood')).toContainText('libre');
    // pack notes
    await expect(page.locator('#ores-msgs')).toContainText('ores/mithril : aucun bloc hote de ce nom, dossier saute.');
    await expect(page.locator('#ores-msgs')).toContainText('ores/birch_wood/ habille un bloc que plus rien ne pose');
    // animated texture: first frame, then the animation; the note about the item
    await expect(page.locator('#ores-tex-info')).toContainText('BeltariaContent copie texture.png à côté de sa règle CIT, mais pas son .mcmeta');
    await expect(page.locator('#ores-tex-host')).toHaveValue('smooth_stone');
    await expect.poll(async () => {
      const px = await page.locator('#ores-tex-flat').evaluate((c) => Array.from(c.getContext('2d').getImageData(10, 10, 1, 1).data));
      return (px[0] > 150 && px[1] < 90) || px[1] > 150;
    }).toBe(true);
    // generation of the selected ore
    await expect(page.locator('#ores-gen')).toContainText('monde world');
    await expect(page.locator('#ores-gen')).toContainText('y 0 à 12, uniforme : 13 couche(s)');
    // form: vein-size 99 is refused with its line; the text changes on that line only
    await commit(page, '#ores-f-size', '99');
    await expect(status(page)).toHaveText('Refusé par BeltariaContent : ruby_like.vein-size : taille de veine entre 1 et 64 attendue, recu 99');
    await expect(loc(page).first()).toHaveText('ores.yml:13');
    await expect(page.locator('#ores-diff')).toHaveText('−1 / +1 ligne(s)');
    let out = await download(page);
    expect(out.name).toBe('ores.yml');
    expect(out.bytes.equals(Buffer.from(COMMENTED.replace('  vein-size: 4\n', '  vein-size: 99\n'), 'utf8'))).toBe(true);
    // the line button selects the line in the text
    await loc(page).first().click();
    expect(await page.locator('#ores-out').evaluate((t) => t.value.slice(t.selectionStart, t.selectionEnd))).toBe('  vein-size: 99');
    await commit(page, '#ores-f-size', '5');
    await expect(status(page)).toContainText('Accepté');
    // drop: fortune true from the menu; worlds: one block per world, then a Nether override
    await page.selectOption('#ores-f-drop-fortune', 'true');
    await page.selectOption('#ores-f-worlds-mode', 'map');
    await page.click('#ores-f-add-world');
    await expect(page.locator('#ores-f-w1-name')).toHaveValue('world_2');
    await commit(page, '#ores-f-w1-name', 'world_nether');
    await expect(page.locator('#ores-f-w1-max-y')).toBeVisible();
    await commit(page, '#ores-f-w1-max-y', '100');
    await expect(page.locator('#ores-gen')).toContainText('monde world_nether');
    out = (await download(page)).bytes.toString('utf8');
    expect(out).toContain('    amount: 1\n    fortune: true\n    experience: [3, 7]\n');
    expect(out).toContain('  worlds:\n    world: {}\n    world_nether:\n      max-y: 100\n');
    expect(out.startsWith('# En-tete : tout ceci doit survivre aux modifications.\n#   host : l\'etat vanilla occupe\n\nruby_like:            # premier minerai\n')).toBe(true);
    expect(out).toContain('\n#exemple_commente:\n#  host: jungle_wood\n');
    // host already taken: the plugin's refusal, the host marked
    await oreBtn(page, 'block_like').click();
    await page.selectOption('#ores-f-host', 'smooth_stone');
    await expect(status(page)).toContainText('block_like.host : l\'hote smooth_stone est deja pris par ruby_like');
    await expect(host(page, 'smooth_stone')).toHaveAttribute('data-clash', 'true');
    // new ore: first free host, at the end of the file
    await page.selectOption('#ores-f-host', 'oak_wood');
    await expect(host(page, 'smooth_stone')).toHaveAttribute('data-clash', 'false');
    await page.click('#ores-add');
    await expect(page.locator('#ores-f-id')).toHaveValue('nouveau_minerai');
    await expect(page.locator('#ores-f-host')).toHaveValue('smooth_sandstone');
    await expect(page.locator('#ores-snippet')).toHaveValue(/^nouveau_minerai:\n  host: smooth_sandstone\n/);
    out = (await download(page)).bytes.toString('utf8');
    const entry = 'nouveau_minerai:\n  host: smooth_sandstone\n  name: "&fNouveau minerai"\n  tool: IRON_PICKAXE\n  veins-per-chunk: 1\n  vein-size: 4\n  min-y: 0\n  max-y: 16\n  worlds: [world]';
    await expect(page.locator('#ores-snippet')).toHaveValue(entry);
    expect(out.endsWith('\n#exemple_commente:\n#  host: jungle_wood\n\n' + entry + '\n')).toBe(true);
    await expectClean(page, problems);
  });

  test('broken YAML syntax: empty catalogue as Bukkit gives, the text stays editable to fix it', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#ores-pick-yml', ymlFile('ores.yml', 'gem_ore:\n\thost: oak_wood\n'));
    await expect(status(page)).toContainText('BeltariaContent démarre sans AUCUN minerai');
    await expect(page.locator('#ores-msgs')).toContainText('Cannot load');
    await expect(page.locator('#ores-list')).toContainText('Fichier illisible : corrigez la syntaxe dans le texte (section 7).');
    await page.fill('#ores-out', 'gem_ore:\n  host: oak_wood\n');
    await expect(status(page)).toHaveText('Accepté par BeltariaContent : 1 minerai(s), 1 hôte(s) sur 10.');
    const out = await download(page);
    expect(out.bytes.equals(Buffer.from('gem_ore:\n  host: oak_wood\n'))).toBe(true);
    await expectClean(page, problems);
  });

  test('phone 375 px: no horizontal scroll, the form is usable', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#ores-pick-files', zipFile('BeltariaContent.zip', pluginZip()));
    await expect(status(page)).toContainText('Accepté');
    await page.selectOption('#ores-f-worlds-mode', 'map');
    await expect(page.locator('#ores-f-w0-name')).toBeVisible();
    const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
    expect(w.doc).toBeLessThanOrEqual(375);
    expect(w.body).toBeLessThanOrEqual(375);
    const box = await page.locator('#ores-f-vpc').boundingBox();
    expect(box.width).toBeGreaterThan(100);
    expect(problems).toEqual([]);
    await context.close();
  });
});

/* =========================================================================
 * Files, buttons and output of the old page that its spec did not cover
 * ========================================================================= */
test.describe('ores: files and output', () => {
  test('new file, example, reset, CRLF kept byte for byte, copies', async ({ page, baseURL, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const problems = watch(page, baseURL);
    await open(page);
    await expect(status(page)).toHaveText('Aucun fichier : chargez ores.yml, un dossier ou un .zip — ou commencez un fichier vide.');
    await expect(page.locator('#ores-dl')).toBeDisabled();
    await expect(page.locator('#ores-reset')).toBeDisabled();
    await expect(page.locator('#ores-list')).toContainText('Chargez un fichier ou commencez-en un.');
    await page.click('#ores-new-file');
    await expect(page.locator('#ores-list')).toContainText('Aucun minerai : « + Nouveau minerai ».');
    await page.click('#ores-example');
    await expect(page.locator('#ores-files-info')).toContainText('Exemple chargé (fichier fictif).');
    await expect(status(page)).toContainText('Accepté');

    const crlf = COMMENTED.replace(/\n/g, '\r\n');
    await page.setInputFiles('#ores-pick-yml', ymlFile('mes-ores.yml', crlf));
    await expect(page.locator('#ores-files-info')).toContainText('mes-ores.yml : 25 ligne(s), fins de ligne CRLF conservées.');
    await expect(page.locator('#ores-diff')).toHaveText('inchangé');
    await commit(page, '#ores-f-size', '6');
    await expect(page.locator('#ores-reset')).toBeEnabled();
    let out = await download(page);
    expect(out.name).toBe('mes-ores.yml');
    expect(out.bytes.equals(Buffer.from(crlf.replace('  vein-size: 4\r\n', '  vein-size: 6\r\n')))).toBe(true);
    await page.click('#ores-reset');
    await expect(page.locator('#ores-diff')).toHaveText('inchangé');
    out = await download(page);
    expect(out.bytes.equals(Buffer.from(crlf))).toBe(true);

    await page.click('#ores-copy');
    await expect(page.locator('#ores-msgs')).toContainText('ores.yml copié.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(crlf);
    await page.click('#ores-copy-snippet');
    await expect(page.locator('#ores-msgs')).toContainText('Entrée copiée.');
    // The system clipboard on Windows hands text back with CRLF line ends, whatever was written.
    expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(await page.locator('#ores-snippet').inputValue());
    expect(await page.locator('#ores-snippet').inputValue()).toMatch(/^ruby_like: {12}# premier minerai\n/);
    await expectClean(page, problems);
  });

  // The folder picker reads ores.yml by its name only, as the old page did: a folder holding one other
  // .yml leaves the text alone, and every folder pick resets the pack data of the previous load.
  test('a picked folder reads ores.yml by name and resets the previous pack data', async ({ page, baseURL }, testInfo) => {
    const problems = watch(page, baseURL);
    const folder = (name, files) => {
      const dir = testInfo.outputPath(name);
      fs.mkdirSync(dir, { recursive: true });
      for (const [f, text] of Object.entries(files)) fs.writeFileSync(`${dir}/${f}`, text);
      return dir;
    };
    await open(page);
    await page.setInputFiles('#ores-pick-files', zipFile('BeltariaContent.zip', pluginZip()));
    await expect(status(page)).toHaveText('Accepté par BeltariaContent : 2 minerai(s), 2 hôte(s) sur 10.');
    await expect(host(page, 'smooth_stone')).toContainText('texture animée 2 img.');

    await page.setInputFiles('#ores-pick-folder', folder('only-config', { 'config.yml': 'a: 1\n' }));
    await expect(page.locator('#ores-files-info')).toContainText('1 fichier(s) lus, sans ores.yml ; 0 texture(s) de minerai.');
    await expect(status(page)).toHaveText('Accepté par BeltariaContent : 2 minerai(s), 2 hôte(s) sur 10.');
    await expect(host(page, 'smooth_stone')).toContainText('pas de texture');
    let out = await download(page);
    expect(out.name).toBe('ores.yml');
    expect(out.bytes.equals(Buffer.from(COMMENTED))).toBe(true);

    await page.setInputFiles('#ores-pick-files', zipFile('BeltariaContent.zip', pluginZip()));
    await expect(host(page, 'smooth_stone')).toContainText('texture animée 2 img.');
    await page.setInputFiles('#ores-pick-folder', folder('only-ores', { 'ores.yml': 'gem_ore:\n  host: oak_wood\n' }));
    await expect(status(page)).toHaveText('Accepté par BeltariaContent : 1 minerai(s), 1 hôte(s) sur 10.');
    await expect(page.locator('#ores-files-info')).toContainText('1 fichier(s) lus, ores.yml : only-ores/ores.yml ; 0 texture(s) de minerai.');
    await expect(host(page, 'smooth_stone')).toContainText('pas de texture');
    await expect(page.locator('#ores-msgs')).not.toContainText('ores/mithril');
    out = await download(page);
    expect(out.bytes.toString('utf8')).toBe('gem_ore:\n  host: oak_wood\n');
    await expectClean(page, problems);
  });

  test('a dropped ores.yml and a dropped zip load like picked ones', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await drop(page, [ymlFile('ores.yml', 'gem_ore:\n  host: oak_wood\n')]);
    await expect(status(page)).toHaveText('Accepté par BeltariaContent : 1 minerai(s), 1 hôte(s) sur 10.');
    await drop(page, [zipFile('BeltariaContent.zip', pluginZip())]);
    await expect(status(page)).toHaveText('Accepté par BeltariaContent : 2 minerai(s), 2 hôte(s) sur 10.');
    await expect(host(page, 'smooth_stone')).toContainText('texture animée 2 img.');
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * The opened pack folder and the order of loads
 * ========================================================================= */
test.describe('ores: opened pack folder', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(async ({ page }) => { await page.addInitScript(STUB_PICKER); });

  test('the folder is read with no extra step; a return keeps edits; "Relire" reads again; closing takes it away', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'OrePack', folderFiles(COMMENTED));
    await expect(page.locator('#ores-pack-read')).toHaveText('Minerais lus dans le dossier ouvert « OrePack ».');
    await expect(status(page)).toHaveText('Accepté par BeltariaContent : 2 minerai(s), 2 hôte(s) sur 10.');
    await expect(page.locator('#ores-files-info')).toContainText('ores.yml : src/main/resources/ores.yml, pack.json : pack-src/pack.json ; 1 texture(s) de minerai.');
    await expect(host(page, 'smooth_stone')).toContainText('texture animée 2 img.');
    await commit(page, '#ores-f-size', '6');
    await expect(page.locator('#ores-diff')).toHaveText('−1 / +1 ligne(s)');
    await expectClean(page, problems);

    // A trip to another screen reads nothing again and keeps the edit.
    await goInApp(page, '', 'Atelier');
    await goInApp(page, '#/ores', TITLE);
    await page.waitForTimeout(300);
    await expect(page.locator('#ores-diff')).toHaveText('−1 / +1 ligne(s)');
    await expect(page.locator('#ores-f-size')).toHaveValue('6');

    // Nothing was written to the folder.
    const onDisk = await page.evaluate(async () => {
      let d = await navigator.storage.getDirectory();
      for (const n of ['OrePack', 'src', 'main', 'resources']) d = await d.getDirectoryHandle(n);
      return (await (await d.getFileHandle('ores.yml')).getFile()).text();
    });
    expect(onDisk).toBe(COMMENTED);

    await page.getByRole('button', { name: 'Relire le dossier' }).click();
    await expect(page.locator('#ores-diff')).toHaveText('inchangé');
    await expect(page.locator('#ores-f-size')).toHaveValue('4');

    await goInApp(page, '', 'Atelier');
    await page.getByRole('region', { name: 'Dossier du pack' }).getByRole('button', { name: 'Fermer le dossier' }).click();
    await goInApp(page, '#/ores', TITLE);
    await expect(status(page)).toHaveText('Aucun fichier : chargez ores.yml, un dossier ou un .zip — ou commencez un fichier vide.');
    await expect(page.locator('#ores-pack-read')).toHaveCount(0);
    await expect(host(page, 'smooth_stone')).not.toContainText('texture');
    await expectClean(page, problems);
  });

  // A drop during a folder read cancels that read: the dropped file shows, the folder's ores never do,
  // neither then nor after a trip to another screen; closing the folder leaves nothing.
  test('a file dropped while the folder is read wins, and the folder never shows under its name', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    // At every change of the page, notes whether the folder's ore is on screen before its read ended.
    await page.addInitScript(() => {
      new MutationObserver(() => {
        const shown = document.querySelector('#ores-list button[data-id="dossier_ore"]');
        const read = document.querySelector('#ores-pack-read')?.textContent ?? '';
        if (shown && !read.startsWith('Minerais lus')) sessionStorage.setItem('mixed', 'yes');
      }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    const extra = [];
    for (let i = 0; i < 400; i++) extra.push({ path: `pack-src/ores/x${i}/texture.png`, data: framesPng(1) });
    // Large to decode (64 frames of 256x256), small on the wire (every row is the same).
    const big = png(256, 256 * 64, (x) => [x & 255, 0, 0, 255]);
    for (const id of ['oak_wood', 'birch_wood', 'spruce_wood', 'jungle_wood', 'acacia_wood', 'dark_oak_wood', 'smooth_sandstone', 'smooth_quartz', 'smooth_red_sandstone']) {
      extra.push({ path: `pack-src/ores/${id}/texture.png`, data: big });
    }
    await openPack(page, 'SlowPack', folderFiles('dossier_ore:\n  host: oak_wood\n', extra));
    await expect(page.locator('#ores-pack-read')).toHaveText('Lecture des minerais du dossier ouvert « SlowPack »…');
    await drop(page, [ymlFile('ores.yml', 'depot_ore:\n  host: birch_wood\n')]);
    await expect(oreBtn(page, 'depot_ore')).toHaveCount(1);
    await expect(page.locator('#ores-pack-read')).toContainText('Lecture du dossier ouvert « SlowPack » annulée');
    await expect(page.getByRole('button', { name: 'Relire le dossier' })).toBeVisible();
    await page.waitForTimeout(800);
    await expect(oreBtn(page, 'dossier_ore')).toHaveCount(0);
    expect((await download(page)).bytes.toString('utf8')).toBe('depot_ore:\n  host: birch_wood\n');

    await goInApp(page, '', 'Atelier');
    await goInApp(page, '#/ores', TITLE);
    await page.waitForTimeout(500);
    await expect(page.locator('#ores-pack-read')).toContainText('annulée');
    await expect(page.getByRole('progressbar', { name: 'Fichiers lus' })).toHaveCount(0);
    await expect(oreBtn(page, 'depot_ore')).toHaveCount(1);
    await expect(oreBtn(page, 'dossier_ore')).toHaveCount(0);

    await goInApp(page, '', 'Atelier');
    await page.getByRole('region', { name: 'Dossier du pack' }).getByRole('button', { name: 'Fermer le dossier' }).click();
    await goInApp(page, '#/ores', TITLE);
    await expect(page.locator('#ores-list button')).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('mixed'))).toBeNull();
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Refusals at the screen boundary (each was a wrong or dangerous output of the old page)
 * ========================================================================= */
test.describe('ores: checks at the screen boundary', () => {
  test('a file name that is not a plain YAML name downloads as ores.yml', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    for (const name of ['..yml', 'con.yml', ' .yml']) {
      await page.setInputFiles('#ores-pick-yml', ymlFile(name, 'gem_ore:\n  host: oak_wood\n'));
      await expect(status(page)).toContainText('Accepté');
      const out = await download(page);
      expect(out.name, name).toBe('ores.yml');
      expect(out.bytes.toString('utf8')).toBe('gem_ore:\n  host: oak_wood\n');
    }
    await expectClean(page, problems);
  });

  test('an archive entry that climbs out of its folder is ignored with a note', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#ores-pick-files', zipFile('p.zip', buildZip([{ name: '../ores.yml', data: 'evil_ore:\n  host: oak_wood\n' }])));
    await expect(page.locator('#ores-files-info')).toContainText('p.zip : entrée « ../ores.yml » ignorée (nom refusé).');
    await expect(oreBtn(page, 'evil_ore')).toHaveCount(0);
    await expectClean(page, problems);
  });

  test('an id naming a special folder or a Windows device is refused, the text unchanged', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#ores-pick-yml', ymlFile('ores.yml', 'gem_ore:\n  host: oak_wood\n'));
    for (const id of ['con', 'lpt1']) {
      await commit(page, '#ores-f-id', id);
      await expect(page.locator('#ores-msgs')).toContainText(`l'identifiant « ${id} » est un nom de périphérique réservé sous Windows`);
      await expect(page.locator('#ores-f-id')).toHaveValue('gem_ore');
    }
    expect((await download(page)).bytes.toString('utf8')).toBe('gem_ore:\n  host: oak_wood\n');
    await expectClean(page, problems);
  });

  test('an edit whose text would not read back is refused, the text unchanged', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    // An anchored block list at the key's own indentation: the anchor sits on the key's line, so the
    // line index does not place the list under the key, and writing it inline would leave "- STONE"
    // orphaned.
    const text = 'gem:\n  host: oak_wood\n  replace: &r\n  - STONE\n';
    await page.setInputFiles('#ores-pick-yml', ymlFile('ores.yml', text));
    await expect(status(page)).toContainText('Accepté');
    await commit(page, '#ores-f-replace', 'GRAVEL');
    await expect(page.locator('#ores-msgs')).toContainText('Modification refusée : le texte produit ne se relirait pas avec les mêmes valeurs');
    await expect(page.locator('#ores-diff')).toHaveText('inchangé');
    expect((await download(page)).bytes.toString('utf8')).toBe(text);
    await expectClean(page, problems);
  });

  test('a block list at its key’s own indentation is edited like an indented one', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const text = 'gem:\n  host: oak_wood\n  replace:\n  - STONE\n  vein-size: 4\n';
    await page.setInputFiles('#ores-pick-yml', ymlFile('ores.yml', text));
    await expect(status(page)).toContainText('Accepté');
    await commit(page, '#ores-f-replace', 'GRAVEL');
    await expect(page.locator('#ores-msgs')).not.toContainText('Modification refusée');
    const out = (await download(page)).bytes.toString('utf8');
    expect(out).toContain('GRAVEL');
    expect(out).not.toContain('STONE');
    expect(out.endsWith('  vein-size: 4\n')).toBe(true);
    await expectClean(page, problems);
  });

  test('text from files is shown as text, never as markup', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    // Any script that ran from the markup would open a dialog: that is a failure.
    page.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); void d.dismiss(); });
    await open(page);
    // No dot in the key: BC reads a dot as a path separator, and the messages would cut the id there.
    const key = '<img src=x onerror=alert(1)>';
    const evil = `"${key}":\n  host: oak_wood\n  name: "<b>gras</b>&c<i>x</i>"\n`;
    await page.setInputFiles('#ores-pick-yml', ymlFile('<svg onload=alert(2)>.yml', evil));
    await expect(page.locator('#ores-list')).toContainText(key);
    await expect(page.locator('#ores-name-preview')).toContainText('<b>gras</b>');
    await expect(page.locator('#ores-msgs')).toContainText(key);
    await expect(page.locator('#ores-files-info')).toContainText('<svg onload=alert(2)>.yml');
    await expect(page.locator('#ores-snippet')).toHaveValue(new RegExp('^"' + key.replace(/[()]/g, '\\$&') + '":\\n'));
    expect(await page.locator('main [onerror], main [onload], main img[src="x"]').count()).toBe(0);
    expect(await page.locator('main b', { hasText: /^gras$/ }).count()).toBe(0);
    expect(await page.locator('main i', { hasText: /^x$/ }).count()).toBe(0);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Keyboard and touch
 * ========================================================================= */
test.describe('ores: keyboard and touch', () => {
  test('everything is reachable and usable with the keyboard', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#ores-pick-files', zipFile('BeltariaContent.zip', pluginZip()));
    await expect(status(page)).toContainText('Accepté');
    // Select an ore with the keyboard.
    await oreBtn(page, 'ruby_like').focus();
    await page.keyboard.press('Tab');
    await expect(oreBtn(page, 'block_like')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(oreBtn(page, 'block_like')).toHaveAttribute('aria-pressed', 'true');
    // Type into a field and leave it with Tab: the edit lands.
    await page.locator('#ores-f-size').focus();
    await page.keyboard.type('7');
    await page.keyboard.press('Tab');
    await expect(page.locator('#ores-snippet')).toHaveValue(/\n  vein-size: 7$/);
    // A refusal's line button works from the keyboard.
    await page.locator('#ores-f-size').focus();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('99');
    await page.keyboard.press('Tab');
    await expect(status(page)).toContainText('block_like.vein-size : taille de veine entre 1 et 64 attendue, recu 99');
    await loc(page).first().focus();
    await page.keyboard.press('Enter');
    expect(await page.locator('#ores-out').evaluate((t) => document.activeElement === t && t.value.slice(t.selectionStart, t.selectionEnd))).toBe('  vein-size: 99');
    // The file pickers take the focus (their visible label shows it).
    await page.locator('#ores-pick-yml').focus();
    await expect(page.locator('#ores-pick-yml')).toBeFocused();
    // + Nouveau minerai with Space.
    await page.locator('#ores-add').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#ores-f-id')).toHaveValue('nouveau_minerai');
    await expectClean(page, problems);
  });

  test('every control is at least 44 px high at 375 px', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#ores-pick-files', zipFile('BeltariaContent.zip', pluginZip()));
    await expect(status(page)).toContainText('Accepté');
    await page.selectOption('#ores-f-worlds-mode', 'map');
    await commit(page, '#ores-f-size', '99');
    await expect(loc(page).first()).toBeVisible();
    const small = await page.evaluate(() => {
      const els = [...document.querySelectorAll('main button, main select, main input:not([type=file]):not([type=checkbox]), main label[for], main label:has(> input[type=checkbox])')];
      return els.filter((e) => e.offsetParent !== null)
        .map((e) => ({ what: e.id || e.textContent.trim().slice(0, 30), h: e.getBoundingClientRect().height }))
        .filter((x) => x.h < 44);
    });
    expect(small).toEqual([]);
    expect(problems).toEqual([]);
    await context.close();
  });
});
