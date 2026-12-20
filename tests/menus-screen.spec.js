// The "Menus" screen of the new Studio (next/#/menus): size, slots, added buttons and title of the
// cosmetics menus, read from config.yml / lang.yml / items.yml and given back as text or downloads.
// Every state checks: no error, no outside request, no horizontal scroll. Every file and folder here
// is synthetic, made up by the test.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const SCREEN = '/next/#/menus';
const APP = '/next/';
const TITLE = 'Menus';
const SHOTS = process.env.MENUS_SHOTS ?? '';

const CONFIG = `# Réglages factices du test
wings:
  plume:
    name: "&fPlume"
  braise:
    name: "&cBraise"
auras:
  halo:
    name: "&eHalo"
trails:
  etoile:
    name: "&bEtoile"
menus:
  # Le menu des ailes
  wings:
    rows: 3
`;
const LANG = `wings:
  menu-title: "&8Mes ailes"
`;
const ITEMS = `rubis_factice:
  material: STONE
`;

const ymlFile = (name, text) => ({ name, mimeType: 'text/yaml', buffer: Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8') });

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

const overflow = (page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);

/** No error so far, no outside request, and no horizontal scroll at 1440, 760 and 390 px. */
async function expectClean(page, problems) {
  const size = page.viewportSize();
  for (const width of [1440, 760, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await overflow(page), `overflow at ${String(width)} px`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize(size);
  expect(problems).toEqual([]);
}

async function open(page) {
  await page.goto(SCREEN, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText(TITLE);
}

async function goInApp(page, hash, title) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await expect(page.locator('main h1')).toHaveText(title);
}

/** Commits a field the way a user does: fills it, then leaves it (the change event). */
async function commit(page, selector, value) {
  await page.fill(selector, value);
  await page.locator(selector).dispatchEvent('change');
}

const notice = (page) => page.locator('#m-notice');
const notes = (page) => page.locator('#m-notes');
const grid = (page) => page.getByRole('img', { name: /^Menu / });
const cells = (page) => grid(page).locator('[data-kind]');
const rowsBtn = (page, name) => page.getByRole('group', { name: 'Nombre de lignes' }).getByRole('button', { name, exact: true });
const tab = (page, name) => page.getByRole('group', { name: 'Menu à régler' }).getByRole('button', { name, exact: true });
const configOut = (page) => page.locator('#m-out-config');
const langOut = (page) => page.locator('#m-out-lang');

async function download(page, name) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: `Télécharger ${name}` }).click()]);
  return { name: dl.suggestedFilename(), text: fs.readFileSync(await dl.path(), 'utf8') };
}

async function drop(page, files) {
  await page.evaluate((list) => {
    const dt = new DataTransfer();
    for (const { name, b64, type } of list) dt.items.add(new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], name, { type }));
    document.querySelector('section[aria-labelledby="m-h-files"]')
      .dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, files.map((f) => ({ name: f.name, type: f.mimeType, b64: f.buffer.toString('base64') })));
}

async function shot(page, name) {
  if (SHOTS === '') return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name), fullPage: true });
}

/* ---------- synthetic folder in the origin private file system ---------- */

const STUB_PICKER = () => {
  window.showDirectoryPicker = async () => {
    let dir = await navigator.storage.getDirectory();
    for (const name of (localStorage.getItem('pick') ?? '').split('/')) dir = await dir.getDirectoryHandle(name);
    return dir;
  };
};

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

const PACK_JSON = JSON.stringify({ description: 'x', 'marker-key': 'beltaria:id', 'base-item': 'stone', folders: {} }, null, 2);

const folderFiles = (config = CONFIG, lang = LANG, items = ITEMS) => [
  { path: 'pack-src/pack.json', data: PACK_JSON },
  { path: 'src/main/resources/config.yml', data: config },
  { path: 'src/main/resources/lang.yml', data: lang },
  { path: 'src/main/resources/items.yml', data: items },
];

async function openPack(page, root, files) {
  await page.goto(APP, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText('Atelier');
  await writeFiles(page, root, files);
  await page.evaluate((r) => { localStorage.setItem('pick', r); }, root);
  const panel = page.getByRole('region', { name: 'Dossier du pack' });
  await panel.getByRole('button', { name: /Ouvrir le dossier BeltariaContent|Changer de dossier/ }).click();
  await expect(panel).toContainText('Dossier ouvert : ' + root);
  await goInApp(page, '#/menus', TITLE);
}

/* =========================================================================
 * Flows of the mockup
 * ========================================================================= */
test.describe('menus: flows', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(async ({ page }) => { await page.addInitScript(STUB_PICKER); });

  test('the opened folder is read; size, slots, Retour and title edit the texts; nothing is written to the folder', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'MenuPack', folderFiles());
    await expect(page.locator('#m-pack-read')).toHaveText('Fichiers lus dans le dossier ouvert « MenuPack ».');
    await expect(notes(page)).toContainText('Lu dans le dossier : ');
    await expect(tab(page, 'Ailes')).toHaveAttribute('aria-pressed', 'true');

    // 3 rows: 2 wings in slots 0-1, then the bottom row's fixed buttons.
    await expect(cells(page)).toHaveCount(27);
    await expect(grid(page)).toHaveAttribute('aria-label', /^Menu wings de 3 lignes : 2 ailes affichées/);
    await expect(cells(page).nth(0)).toHaveAttribute('data-kind', 'entry');
    await expect(cells(page).nth(22)).toHaveAttribute('data-kind', 'fixed');
    await expect(page.locator('main')).toContainText('Mes ailes');
    await expect(rowsBtn(page, '3')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#m-rm')).toHaveValue('22');
    await expect(page.locator('#m-nx')).toHaveValue('26');
    await shot(page, 'menus-1440.png');

    // Four rows: the bottom row moves down with its buttons.
    await rowsBtn(page, '4').click();
    await expect(cells(page)).toHaveCount(36);
    await expect(configOut(page)).toContainText('rows: 4');
    await expect(page.locator('#m-rm')).toHaveValue('31');

    // A fixed button moved, then the next arrow, to free the last slot for the Retour.
    await commit(page, '#m-rm', '30');
    await expect(configOut(page)).toContainText('remove-slot: 30');
    await commit(page, '#m-nx', '34');
    await expect(configOut(page)).toContainText('next-slot: 34');
    await page.getByRole('button', { name: 'Ajouter un bouton' }).click();
    await expect(page.locator('#m-bs')).toHaveValue('35');
    await expect(page.locator('#m-bn')).toHaveValue('&eRetour');
    await expect(page.locator('#m-bc')).toHaveValue('menu');
    await expect(cells(page).nth(35)).toHaveAttribute('data-kind', 'added');
    await expect(page.locator('#m-checks')).toContainText('Règle Beltaria : le bouton Retour est en dernière case, la 35.');

    // The command of the Retour, then a second action.
    await commit(page, '#m-bc', 'cosmetiques');
    await expect(configOut(page)).toContainText('command: cosmetiques');
    await page.getByRole('button', { name: 'Ajouter une action' }).click();
    await expect(page.getByRole('button', { name: 'Retirer l’action 2' })).toBeVisible();
    await page.getByRole('button', { name: 'Retirer l’action 2' }).click();
    await expect(page.getByRole('button', { name: /Retirer l’action/ })).toHaveCount(0);

    // The title, counted live and written on change.
    await page.fill('#m-t', '&8Ailes du test');
    await expect(page.locator('#m-t-count')).toHaveText('15 sur 32, codes couleur compris');
    await page.locator('#m-t').dispatchEvent('change');
    await expect(langOut(page)).toContainText('&8Ailes du test');
    await expect(page.locator('main')).toContainText('Ailes du test');

    // The downloads keep every comment of the file.
    const config = await download(page, 'config.yml');
    expect(config.name).toBe('config.yml');
    expect(config.text).toContain('# Réglages factices du test');
    expect(config.text).toContain('# Le menu des ailes');
    expect(config.text).toContain('rows: 4');
    expect((await download(page, 'lang.yml')).text).toContain('menu-title: "&8Ailes du test"');

    // A trip to another screen keeps the edits; the folder on disk is untouched.
    await goInApp(page, '', 'Atelier');
    await goInApp(page, '#/menus', TITLE);
    await page.waitForTimeout(300);
    await expect(cells(page)).toHaveCount(36);
    const onDisk = await page.evaluate(async () => {
      let d = await navigator.storage.getDirectory();
      for (const n of ['MenuPack', 'src', 'main', 'resources']) d = await d.getDirectoryHandle(n);
      return (await (await d.getFileHandle('config.yml')).getFile()).text();
    });
    expect(onDisk).toBe(CONFIG);
    await expectClean(page, problems);

    // "Relire le dossier" starts again from the files.
    await page.getByRole('button', { name: 'Relire le dossier' }).click();
    await expect(cells(page)).toHaveCount(27);
    await expect(page.locator('#m-t')).toHaveValue('&8Mes ailes');

    // Closing the folder takes its data away.
    await goInApp(page, '', 'Atelier');
    await page.getByRole('region', { name: 'Dossier du pack' }).getByRole('button', { name: 'Fermer le dossier' }).click();
    await goInApp(page, '#/menus', TITLE);
    await expect(page.locator('#m-pack-read')).toHaveCount(0);
    await expect(configOut(page)).toHaveText('Rien : le menu wings garde sa forme par défaut.');
    await expect(rowsBtn(page, 'Auto')).toHaveAttribute('aria-pressed', 'true');
    await expectClean(page, problems);
  });

  test('each tab shows its own menu; the preferences menu has its seven slots', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'TabPack', folderFiles());
    await tab(page, 'Auras').click();
    await expect(tab(page, 'Auras')).toHaveAttribute('aria-pressed', 'true');
    await expect(grid(page)).toHaveAttribute('aria-label', /^Menu aura de 2 lignes \(taille auto\) : 1 aura affichée/);
    await expect(page.locator('#m-pages')).toHaveText('1 aura sur 1 affichée, 45 par page, 1 page');
    await expect(page.locator('#m-rm')).toBeDisabled();
    await expect(langOut(page)).toHaveText('Rien : le titre par défaut s’applique (&8Auras).');

    await tab(page, 'Traînées').click();
    await expect(grid(page)).toHaveAttribute('aria-label', /^Menu trail /);

    await tab(page, 'Préférences').click();
    await expect(rowsBtn(page, 'Auto')).toHaveCount(0);
    await expect(rowsBtn(page, '3')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('section[aria-labelledby="m-h-slots"] input')).toHaveCount(7);
    await expect(page.locator('#m-back-slot')).toHaveValue('22');
    await expect(page.locator('#m-pages')).toHaveCount(0);
    await commit(page, '#m-back-slot', '-1');
    await expect(configOut(page)).toContainText('back-slot: -1');
    await expect(page.locator('#m-checks')).toContainText('Règle Beltaria : le bouton Retour va en dernière case, la 26.');
    await commit(page, '#m-back-slot', '26');
    await expect(page.locator('#m-checks')).toContainText('Règle Beltaria : le bouton Retour est en dernière case, la 26.');
    await shot(page, 'menus-preferences-1440.png');
    await expectClean(page, problems);
  });

  test('picked and dropped files replace their own text; other files are named and ignored', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await expect(page.locator('main')).toContainText('Aucun dossier ouvert');
    await page.setInputFiles('#m-pick', [ymlFile('config.yml', CONFIG), { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }]);
    await expect(notes(page)).toContainText('Chargé : config.yml.');
    await expect(notes(page)).toContainText('Ignoré : notes.txt. Seuls config.yml, lang.yml et items.yml sont lus ici.');
    await expect(cells(page)).toHaveCount(27);

    await drop(page, [ymlFile('lang.yml', 'wings:\n  menu-title: "&5Depot"\n')]);
    await expect(notes(page)).toContainText('Chargé : lang.yml.');
    await expect(page.locator('#m-t')).toHaveValue('&5Depot');

    // An edit, then back to the loaded files.
    await rowsBtn(page, '5').click();
    await expect(cells(page)).toHaveCount(45);
    await page.getByRole('button', { name: 'Revenir aux fichiers chargés' }).click();
    await expect(notice(page)).toHaveText('Retour aux fichiers chargés.');
    await expect(cells(page)).toHaveCount(27);
    await expectClean(page, problems);
  });

  test('copy gives the snippets that have something to write', async ({ page, baseURL, context }) => {
    const problems = watch(page, baseURL);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await open(page);
    await page.setInputFiles('#m-pick', [ymlFile('config.yml', 'wings: {}\n'), ymlFile('lang.yml', 'aura: {}\n')]);
    await expect(notes(page)).toContainText('Chargé : config.yml, lang.yml.');
    // The OS clipboard may turn line ends into CRLF: compare with LF.
    const clipboard = async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
    await page.getByRole('button', { name: 'Copier' }).click();
    await expect(notice(page)).toHaveText('Rien à copier : ce menu garde sa forme et son titre par défaut.');

    await rowsBtn(page, '2').click();
    await page.getByRole('button', { name: 'Copier' }).click();
    await expect(notice(page)).toHaveText('Copié : les lignes de config.yml.');
    expect(await clipboard()).toBe('# config.yml\nmenus:\n  wings:\n    rows: 2\n');

    await commit(page, '#m-t', '&8Mes ailes');
    await page.getByRole('button', { name: 'Copier' }).click();
    await expect(notice(page)).toHaveText('Copié : les lignes de config.yml et de lang.yml.');
    expect(await clipboard()).toBe('# config.yml\nmenus:\n  wings:\n    rows: 2\n\n# lang.yml\nwings:\n  menu-title: "&8Mes ailes"\n');
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Untrusted files and refused edits
 * ========================================================================= */
test.describe('menus: errors', () => {
  test('a file too big, not UTF-8 or not YAML is named and not read', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#m-pick', [
      ymlFile('config.yml', Buffer.alloc(4 * 1024 * 1024 + 1, 0x61)),
      ymlFile('lang.yml', Buffer.from([0x61, 0x3a, 0x20, 0xc3, 0x28, 0x0a])),
      ymlFile('items.yml', 'a: [1, 2\n'),
    ]);
    await expect(notes(page)).toContainText('config.yml : fichier trop gros');
    await expect(notes(page)).toContainText('lang.yml : ce n’est pas du texte UTF-8, il n’est pas lu.');
    await expect(notes(page)).toContainText('items.yml illisible (ligne');
    await expect(configOut(page)).toHaveText('Rien : le menu wings garde sa forme par défaut.');
    await expectClean(page, problems);
  });

  test('a menu block that is not a map is refused, with the file unchanged', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#m-pick', [ymlFile('config.yml', 'menus:\n  wings: 3\n')]);
    await rowsBtn(page, '4').click();
    await expect(notice(page)).toContainText('Modification refusée');
    const out = await download(page, 'config.yml');
    expect(out.text).toBe('menus:\n  wings: 3\n');
    await expectClean(page, problems);
  });

  test('a button with upper-case keys is refused on edit, the file text stays, the button can still be removed', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const upper = 'menus:\n  wings:\n    rows: 3\n    buttons:\n      - { Slot: 20, Icon: { Material: PAPER, Name: "Majuscules" }, Actions: [{ Type: close }] }\n';
    await page.setInputFiles('#m-pick', [ymlFile('config.yml', upper)]);
    await expect(page.locator('#m-bn')).toHaveValue('Majuscules');
    await commit(page, '#m-bn', 'Autre nom');
    await expect(notice(page)).toContainText('Modification refusée');
    await expect(notice(page)).toContainText('minuscules à la main');
    expect((await download(page, 'config.yml')).text).toBe(upper);
    await page.getByRole('button', { name: 'Retirer ce bouton' }).click();
    await expect(page.getByRole('button', { name: 'Retirer ce bouton' })).toHaveCount(0);
    expect((await download(page, 'config.yml')).text).not.toContain('Majuscules');
    await expectClean(page, problems);
  });

  test('edits without config.yml read are refused: nothing to download until a file is picked', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await rowsBtn(page, '4').click();
    await expect(notice(page)).toHaveText('config.yml n’est pas lu : choisis-le ou ouvre le dossier.');
    await expect(page.getByRole('button', { name: 'Télécharger config.yml' })).toBeDisabled();
    await expectClean(page, problems);
  });

  test('a value the writer cannot give back (a date) and chained aliases are refused in French, no crash', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#m-pick', [ymlFile('config.yml', 'menus:\n  wings:\n    rows: 2020-01-01\n')]);
    await expect(configOut(page)).toContainText('config.yml : le réglage de menus.wings ne se relit pas tel quel');
    await expect(page.locator('main h1')).toHaveText('Menus');

    let bomb = 'n0: &n0 [x, x, x, x, x, x, x, x, x, x]\n';
    for (let i = 1; i <= 9; i++) bomb += `n${i}: &n${i} [${Array(10).fill(`*n${i - 1}`).join(', ')}]\n`;
    await page.setInputFiles('#m-pick', [ymlFile('lang.yml', bomb + 'wings:\n  menu-title: *n9\n')]);
    await expect(notes(page)).toContainText('lang.yml : plus de 500000 valeurs une fois les alias YAML déroulés');
    await expectClean(page, problems);
  });

  test('refused values: title over 32, slot not an integer, slot outside the chest, button in auto size', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#m-pick', [ymlFile('config.yml', 'wings: {}\n'), ymlFile('lang.yml', 'aura: {}\n')]);
    await expect(notes(page)).toContainText('Chargé : config.yml, lang.yml.');
    // Auto size: fixed buttons keep their place, an added button is refused.
    await expect(rowsBtn(page, 'Auto')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#m-rm')).toBeDisabled();
    await page.getByRole('button', { name: 'Ajouter un bouton' }).click();
    // One final stop: the rule's reason already ends its sentence.
    await expect(notice(page)).toHaveText('Modification refusée : Un bouton ajouté demande une taille fixe : choisis un nombre de lignes d’abord.');

    // Typed right after the size change: the field's sync with the new stored value must not overwrite it.
    await rowsBtn(page, '3').click();
    await commit(page, '#m-rm', '2.5');
    await expect(notice(page)).toHaveText('Retirer le cosmétique : numéro de case entier attendu.');
    await expect(page.locator('#m-rm')).toHaveValue('22');

    await commit(page, '#m-rm', '40');
    await expect(page.locator('#m-checks')).toContainText('remove-slot : case 40 hors du menu, qui va de 0 à 26');
    await expect(page.locator('#m-checks li[data-tone="refused"]').first()).toBeVisible();

    const long = '&8' + 'x'.repeat(31);
    await page.fill('#m-t', long);
    await expect(page.locator('#m-t-count')).toHaveText('33 sur 32, codes couleur compris');
    await expect(page.locator('#m-t-count')).toHaveAttribute('data-tone', 'refused');
    await page.locator('#m-t').dispatchEvent('change');
    await expect(notice(page)).toHaveText('Titre refusé : 33 caractères, 32 au plus, codes couleur compris.');
    await expect(langOut(page)).toHaveText('Rien : le titre par défaut s’applique (&8Ailes).');
    await expectClean(page, problems);
  });

  test('text from files is shown as text, never as markup', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    page.on('dialog', (d) => { problems.push(`dialog: ${d.message()}`); void d.dismiss(); });
    await open(page);
    const evil = '<img src=x onerror=alert(1)>';
    const config = `menus:\n  wings:\n    rows: 3\n    buttons:\n      - slot: 20\n        icon: { material: PAPER, name: "${evil}" }\n        actions: [{ type: player, command: "<b>gras</b>" }]\n`;
    await page.setInputFiles('#m-pick', [ymlFile('config.yml', config), ymlFile('lang.yml', 'wings:\n  menu-title: "<i>x</i>"\n'), ymlFile('<svg onload=alert(2)>.yml', 'a: 1\n')]);
    await expect(page.locator('#m-bn')).toHaveValue(evil);
    await expect(page.locator('#m-bc')).toHaveValue('<b>gras</b>');
    await expect(page.locator('main')).toContainText('<i>x</i>');
    await expect(notes(page)).toContainText('<svg onload=alert(2)>.yml');
    expect(await page.locator('main [onerror], main [onload], main img[src="x"]').count()).toBe(0);
    expect(await page.locator('main b', { hasText: /^gras$/ }).count()).toBe(0);
    expect(await page.locator('main i', { hasText: /^x$/ }).count()).toBe(0);
    await expectClean(page, problems);
  });
});

/* =========================================================================
 * Keyboard, touch and widths
 * ========================================================================= */
test.describe('menus: keyboard and touch', () => {
  test('everything is reachable and usable with the keyboard', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#m-pick', [ymlFile('config.yml', 'wings: {}\n')]);
    await expect(notes(page)).toContainText('Chargé : config.yml.');
    await tab(page, 'Ailes').focus();
    await page.keyboard.press('Tab');
    await expect(tab(page, 'Auras')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(tab(page, 'Auras')).toHaveAttribute('aria-pressed', 'true');

    // The preview's scroll area takes the focus (it scrolls on a phone).
    await page.getByRole('region', { name: /^Aperçu du coffre/ }).focus();
    await expect(page.getByRole('region', { name: /^Aperçu du coffre/ })).toBeFocused();

    await rowsBtn(page, '4').focus();
    await page.keyboard.press('Space');
    await expect(rowsBtn(page, '4')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#m-rm').focus();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('20');
    await page.keyboard.press('Tab');
    await expect(configOut(page)).toContainText('remove-slot: 20');

    await page.getByRole('button', { name: 'Ajouter un bouton' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#m-bs')).toBeVisible();
    await page.locator('#m-pick').focus();
    await expect(page.locator('#m-pick')).toBeFocused();
    await expectClean(page, problems);
  });

  test('every control is at least 44 px high at 390 px, with no horizontal scroll', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#m-pick', [ymlFile('config.yml', CONFIG), ymlFile('lang.yml', LANG)]);
    await rowsBtn(page, '4').click();
    await page.getByRole('button', { name: 'Ajouter un bouton' }).click();
    await page.getByRole('button', { name: 'Ajouter un bouton' }).click();
    await page.getByRole('button', { name: 'Ajouter une action' }).click();
    await expect(page.locator('#m-bsel')).toBeVisible();
    const small = await page.evaluate(() => {
      const els = [...document.querySelectorAll('main button, main select, main input:not([type=file]), label[for="m-pick"]')];
      return els.filter((e) => e.offsetParent !== null)
        .map((e) => ({ what: e.id || e.textContent.trim().slice(0, 30), h: e.getBoundingClientRect().height, w: e.getBoundingClientRect().width }))
        .filter((x) => x.h < 44 || x.w < 44);
    });
    expect(small).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await shot(page, 'menus-390.png');
    expect(problems).toEqual([]);
    await context.close();
  });

  test('no horizontal scroll at 760 px', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await page.setViewportSize({ width: 760, height: 1000 });
    await open(page);
    await page.setInputFiles('#m-pick', [ymlFile('config.yml', CONFIG), ymlFile('lang.yml', LANG)]);
    await expect(cells(page)).toHaveCount(27);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await shot(page, 'menus-760.png');
    await expectClean(page, problems);
  });
});
