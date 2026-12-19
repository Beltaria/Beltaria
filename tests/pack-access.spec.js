// Opening a BeltariaContent folder in the new Studio (next/): the folder picker, remembering the folder,
// the fallback imports (folder, zip, drop) and the counts shown in the navigation and the Atelier.
// Every pack here is a small synthetic tree written by the test, in the origin private file system.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { zipSync, strToU8 } = require('fflate');

const APP = '/next/';
const YML = ['config.yml', 'items.yml', 'lang.yml', 'ores.yml'].map((f) => `src/main/resources/${f}`);

// A synthetic project: each count below follows the rule of its folder (src/pack/layout.ts), and the
// junk entries (stray files, empty or unrecognised folders) must not be counted.
const PACK = [
  'pack-src/pack.json',
  'pack-src/items/sword/texture.png',
  'pack-src/items/axe/texture.png',
  'pack-src/items/bow/bow_standby.png',
  'pack-src/items/notes/readme.txt',
  'pack-src/items/stray.png',
  'pack-src/armor/knight/layer_1.png',
  'pack-src/armor/mage/layer.png',
  'pack-src/wings/angel/model.json',
  'pack-src/auras/flame/model.json',
  'pack-src/auras/draft/texture.png',
  'pack-src/motes/spark/model.json',
  'pack-src/motes/dust/model.json',
  'pack-src/blocks/crate/model.json',
  'pack-src/ores/ruby/texture_1.png',
  'pack-src/glyphs/rank/texture.png',
  'pack-src/glyphs/star/texture.png',
  'pack-src/glyphs/chars.json',
  'pack-src/monsters/golem/golem.bbmodel',
  'pack-src/monsters/golem/texture.png',
  'pack-src/sounds/combat/hit.ogg',
  'pack-src/sounds/combat/miss.ogg',
  'pack-src/sounds/ui/click.ogg',
  ...YML,
];

const COUNTS = [
  ['Items', 3],
  ["Sets d'armure", 2],
  ['Ailes', 1],
  ['Auras', 1],
  ['Traînées', 2],
  ['Blocs et caisses', 1],
  ['Minerais', 1],
  ['Icônes et grades', 2],
  ['Monstres et PNJ', 1],
  ['Sons', 3],
];
const label = (n) => `${n} ${n > 1 ? 'éléments' : 'élément'}`;

const nav = (page) => page.getByRole('navigation', { name: 'Navigation du studio' });
const panel = (page) => page.getByRole('region', { name: 'Dossier du pack' });

/** Records page errors, console errors and any request leaving the site origin. */
function watch(page, baseURL) {
  const problems = [];
  const origin = new URL(baseURL).origin;
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console: ${msg.text()}`); });
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.origin !== origin && url.protocol !== 'data:' && url.protocol !== 'blob:') {
      problems.push(`external request: ${req.url()}`);
    }
  });
  return problems;
}

/** The state on screen holds at phone width too: no horizontal scroll at 375 px. */
async function expectNoPhoneOverflow(page) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 800 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.setViewportSize(size);
}

/** Writes `paths` (each file holds its own path) under the directory `root` of the private file system. */
async function writeTree(page, root, paths) {
  await page.evaluate(async ({ root, paths }) => {
    let base = await navigator.storage.getDirectory();
    for (const name of root.split('/')) base = await base.getDirectoryHandle(name, { create: true });
    for (const p of paths) {
      const parts = p.split('/');
      let dir = base;
      for (const name of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(name, { create: true });
      const file = await dir.getFileHandle(parts[parts.length - 1], { create: true });
      const w = await file.createWritable();
      await w.write(p);
      await w.close();
    }
  }, { root, paths });
}

/** Deletes the directory `name` (and all it holds) at the top of the private file system. */
async function removeTree(page, name) {
  await page.evaluate(async (n) => {
    await (await navigator.storage.getDirectory()).removeEntry(n, { recursive: true });
  }, name);
}

/** The picker returns the private-file-system directory named in localStorage "pick". */
const STUB_PICKER = () => {
  window.showDirectoryPicker = async () => {
    let dir = await navigator.storage.getDirectory();
    for (const name of (localStorage.getItem('pick') ?? '').split('/')) dir = await dir.getDirectoryHandle(name);
    return dir;
  };
};

async function load(page) {
  await page.goto(APP, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText('Atelier');
}

async function pick(page, root) {
  await page.evaluate((r) => { localStorage.setItem('pick', r); }, root);
  await panel(page).getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' }).click();
}

async function expectCounts(page) {
  for (const [name, n] of COUNTS) {
    await expect(nav(page).getByRole('link', { name: `${name}, ${label(n)}`, exact: true })).toBeVisible();
    const row = page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
    await expect(row.getByRole('cell', { name: label(n), exact: true })).toBeVisible();
  }
}

test.describe('pack folder (folder picker)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(async ({ page }) => { await page.addInitScript(STUB_PICKER); });

  test('no folder: the call to action, what is read, no count in the navigation', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    const cta = panel(page).getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' });
    await expect(cta).toBeVisible();
    expect((await cta.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect(panel(page)).toContainText('pack-src');
    await expect(panel(page)).toContainText('config.yml, items.yml, lang.yml et ores.yml');
    await expect(nav(page).getByRole('link', { name: 'Items', exact: true })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Entrées' })).toHaveCount(0);
    await expect(page.locator('input[type=file]')).toHaveCount(0);
    await expectNoPhoneOverflow(page);
    expect(problems).toEqual([]);
  });

  test('opens the folder: counts in the navigation and the table, nothing missing', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    await writeTree(page, 'BeltariaContent', PACK);
    await pick(page, 'BeltariaContent');
    await expect(panel(page)).toContainText('Dossier ouvert : BeltariaContent');
    await expectCounts(page);
    await expect(page.getByRole('row', { name: /^Atelier/ })).toHaveCount(0);
    const sprites = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Sprites et animations', exact: true }) });
    await expect(sprites.getByRole('cell', { name: 'sans objet', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Non trouvé' })).toContainText('tous présents');
    await expect(panel(page).getByRole('button', { name: 'Changer de dossier' })).toBeVisible();
    await expectNoPhoneOverflow(page);
    expect(problems).toEqual([]);
  });

  test('reload reopens the remembered folder silently; "Fermer le dossier" forgets it', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    await writeTree(page, 'BeltariaContent', PACK);
    await pick(page, 'BeltariaContent');
    await expect(panel(page)).toContainText('Dossier ouvert');

    await page.reload({ waitUntil: 'load' });
    await expect(panel(page)).toContainText('Dossier ouvert : BeltariaContent');
    await expectCounts(page);

    await panel(page).getByRole('button', { name: 'Fermer le dossier' }).click();
    await expect(panel(page).getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' })).toBeVisible();
    await expect(nav(page).getByRole('link', { name: 'Items', exact: true })).toBeVisible();

    await page.reload({ waitUntil: 'load' });
    await expect(panel(page).getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Entrées' })).toHaveCount(0);
    await expectNoPhoneOverflow(page);
    expect(problems).toEqual([]);
  });

  test('without permission on reload, offers "Rouvrir le dossier BeltariaContent"', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    await writeTree(page, 'BeltariaContent', PACK);
    await pick(page, 'BeltariaContent');
    await expect(panel(page)).toContainText('Dossier ouvert');

    await page.addInitScript(() => {
      FileSystemHandle.prototype.queryPermission = async () => 'prompt';
      FileSystemHandle.prototype.requestPermission = async () => 'granted';
    });
    await page.reload({ waitUntil: 'load' });
    const reopen = panel(page).getByRole('button', { name: 'Rouvrir le dossier BeltariaContent' });
    await expect(reopen).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Entrées' })).toHaveCount(0);
    await expectNoPhoneOverflow(page);
    await reopen.click();
    await expect(panel(page)).toContainText('Dossier ouvert : BeltariaContent');
    await expectCounts(page);
    expect(problems).toEqual([]);
  });

  test('"Fermer le dossier" clicked right after opening: still forgotten after a reload', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    await writeTree(page, 'BeltariaContent', PACK);
    await pick(page, 'BeltariaContent');
    // No wait for the save of the folder: the click lands as soon as the button exists.
    await panel(page).getByRole('button', { name: 'Fermer le dossier' }).click();
    await page.reload({ waitUntil: 'load' });
    await expect(panel(page).getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' })).toBeVisible();
    await expect(panel(page)).not.toContainText('Dossier ouvert');
    await expect(page.getByRole('columnheader', { name: 'Entrées' })).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('a remembered folder that was moved or deleted is unreadable, kept, and reopens once it is back', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    await writeTree(page, 'BeltariaContent', PACK);
    await pick(page, 'BeltariaContent');
    await expect(panel(page)).toContainText('Dossier ouvert');
    await removeTree(page, 'BeltariaContent');

    await page.reload({ waitUntil: 'load' });
    const alert = panel(page).getByRole('alert');
    await expect(alert).toContainText('Impossible de lire le dossier « BeltariaContent »');
    await expect(alert).toContainText('déplacé ou supprimé');
    await expect(panel(page)).not.toContainText('n’est pas un projet BeltariaContent');
    const retry = panel(page).getByRole('button', { name: 'Rouvrir le dossier BeltariaContent' });
    await expect(retry).toBeVisible();
    expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect(panel(page).getByRole('button', { name: 'Changer de dossier' })).toBeVisible();
    await expect(panel(page).getByRole('button', { name: 'Oublier ce dossier' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Entrées' })).toHaveCount(0);
    await expectNoPhoneOverflow(page);

    // Kept: a second visit still offers it.
    await page.reload({ waitUntil: 'load' });
    await expect(retry).toBeVisible();

    // The folder is back at its place: the retry opens it through the kept handle.
    await writeTree(page, 'BeltariaContent', PACK);
    await retry.click();
    await expect(panel(page)).toContainText('Dossier ouvert : BeltariaContent');
    await expectCounts(page);
    expect(problems).toEqual([]);
  });

  test('an unreadable remembered folder is forgotten only by "Oublier ce dossier"', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    await writeTree(page, 'BeltariaContent', PACK);
    await pick(page, 'BeltariaContent');
    await expect(panel(page)).toContainText('Dossier ouvert');
    await removeTree(page, 'BeltariaContent');
    await page.reload({ waitUntil: 'load' });
    await panel(page).getByRole('button', { name: 'Oublier ce dossier' }).click();
    await expect(panel(page).getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' })).toBeVisible();
    await page.reload({ waitUntil: 'load' });
    await expect(panel(page).getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' })).toBeVisible();
    await expect(panel(page).getByRole('alert')).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('picking pack-src itself, or an unrelated folder, explains what is expected', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    await writeTree(page, 'BeltariaContent', PACK);
    await writeTree(page, 'Documents', ['notes.txt', 'photos/a.png']);

    await pick(page, 'BeltariaContent/pack-src');
    const alert = panel(page).getByRole('alert');
    await expect(alert).toContainText('Tu as choisi le dossier pack-src lui-même');
    await expect(alert).toContainText('pack-src/pack.json');
    await expect(panel(page).getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' })).toBeVisible();
    await expectNoPhoneOverflow(page);

    await pick(page, 'Documents');
    await expect(alert).toContainText('« Documents » n’est pas un projet BeltariaContent');
    await expect(nav(page).getByRole('link', { name: 'Items', exact: true })).toBeVisible();

    // A refused folder is not remembered.
    await page.reload({ waitUntil: 'load' });
    await expect(panel(page).getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' })).toBeVisible();
    await expect(panel(page).getByRole('alert')).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('missing yml files and folders are listed, the rest is still read', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    const partial = PACK.filter((p) => !p.endsWith('/items.yml') && !p.endsWith('/lang.yml') && !p.startsWith('pack-src/sounds/'));
    await writeTree(page, 'BeltariaContent', partial);
    await pick(page, 'BeltariaContent');
    await expect(panel(page)).toContainText('Dossier ouvert');
    const missing = page.getByRole('region', { name: 'Non trouvé' }).getByRole('listitem');
    await expect(missing).toHaveText(['pack-src/sounds', 'src/main/resources/items.yml', 'src/main/resources/lang.yml']);
    await expect(nav(page).getByRole('link', { name: 'Items, 3 éléments', exact: true })).toBeVisible();
    await expect(nav(page).getByRole('link', { name: 'Sons, 0 élément', exact: true })).toBeVisible();
    await expectNoPhoneOverflow(page);
    expect(problems).toEqual([]);
  });
});

test.describe('pack folder (fallback imports, no folder picker)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  let dir;
  test.beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-access-'));
    for (const p of PACK) {
      const file = path.join(dir, 'BeltariaContent', ...p.split('/'));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, p);
    }
    const entries = Object.fromEntries(PACK.map((p) => [`BeltariaContent/${p}`, strToU8(p)]));
    const zip = zipSync(entries);
    fs.writeFileSync(path.join(dir, 'BeltariaContent.zip'), zip);
    fs.writeFileSync(path.join(dir, 'truncated.zip'), zip.subarray(0, zip.length - 30));
    fs.writeFileSync(path.join(dir, 'escape.zip'), zipSync({ ...entries, 'BeltariaContent/../evil.txt': strToU8('x') }));
  });
  test.afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => { delete Window.prototype.showDirectoryPicker; delete window.showDirectoryPicker; });
  });

  test('shows the folder and zip imports, keyboard reachable, and says they are not kept', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    await expect(panel(page).getByRole('button', { name: 'Ouvrir le dossier BeltariaContent' })).toHaveCount(0);
    const folder = panel(page).getByLabel('Importer le dossier BeltariaContent');
    const zip = panel(page).getByLabel('Importer un zip');
    await expect(folder).toHaveAttribute('webkitdirectory', '');
    await expect(zip).toHaveAttribute('accept', /\.zip/);
    for (const text of ['Importer le dossier BeltariaContent', 'Importer un zip']) {
      const box = await panel(page).locator('label', { hasText: text }).boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await folder.focus();
    await expect(folder).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(zip).toBeFocused();
    await expect(panel(page)).toContainText('n’est pas gardé');
    await expectNoPhoneOverflow(page);
    expect(problems).toEqual([]);
  });

  test('imports a folder', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    await panel(page).getByLabel('Importer le dossier BeltariaContent').setInputFiles(path.join(dir, 'BeltariaContent'));
    await expect(panel(page)).toContainText('Dossier ouvert : BeltariaContent');
    await expect(panel(page)).toContainText('n’est pas gardé');
    await expect(panel(page).getByRole('button', { name: 'Changer de dossier' })).toHaveCount(0);
    await expectCounts(page);
    await expectNoPhoneOverflow(page);

    // Not remembered: a reload is back to the import controls.
    await page.reload({ waitUntil: 'load' });
    await expect(panel(page).getByLabel('Importer un zip')).toBeAttached();
    expect(problems).toEqual([]);
  });

  test('imports a zip, by the input and by drag and drop', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    await panel(page).getByLabel('Importer un zip').setInputFiles(path.join(dir, 'BeltariaContent.zip'));
    await expect(panel(page)).toContainText('Dossier ouvert : BeltariaContent');
    await expectCounts(page);

    await panel(page).getByRole('button', { name: 'Fermer le dossier' }).click();
    const bytes = [...fs.readFileSync(path.join(dir, 'BeltariaContent.zip'))];
    const transfer = await page.evaluateHandle((b) => {
      const t = new DataTransfer();
      t.items.add(new File([new Uint8Array(b)], 'BeltariaContent.zip', { type: 'application/zip' }));
      return t;
    }, bytes);
    const zone = panel(page).locator('label', { hasText: 'Importer un zip' }).locator('..');
    await zone.dispatchEvent('dragover', { dataTransfer: transfer });
    await zone.dispatchEvent('drop', { dataTransfer: transfer });
    await expect(panel(page)).toContainText('Dossier ouvert : BeltariaContent');
    await expectCounts(page);
    expect(problems).toEqual([]);
  });

  test('refuses a zip with a "../" entry and a truncated zip, with the reason', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await load(page);
    const zip = panel(page).getByLabel('Importer un zip');

    await zip.setInputFiles(path.join(dir, 'escape.zip'));
    const alert = panel(page).getByRole('alert');
    await expect(alert).toContainText('Impossible de lire « escape.zip »');
    await expect(alert).toContainText('".." segment');
    await expect(page.getByRole('columnheader', { name: 'Entrées' })).toHaveCount(0);
    await expectNoPhoneOverflow(page);

    await zip.setInputFiles(path.join(dir, 'truncated.zip'));
    await expect(alert).toContainText('Impossible de lire « truncated.zip »');
    await expect(nav(page).getByRole('link', { name: 'Items', exact: true })).toBeVisible();
    await expectNoPhoneOverflow(page);
    expect(problems).toEqual([]);
  });
});
