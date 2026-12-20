// The new Studio application served under next/: navigation, routing, links to the legacy tools,
// phone width, and what the built files may contain.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const APP = '/next/';
const BUILT_APP = path.join(ROOT, 'site', 'next');

const SECTIONS = [
  { name: null, entries: [['Atelier', '#/']] },
  { name: 'Créer', entries: [['Sprites et animations', '#/sprites']] },
  {
    name: 'Contenu',
    entries: [
      ['Items', '#/items'],
      ["Sets d'armure", '#/armor'],
      ['Ailes', '#/wings'],
      ['Auras', '#/auras'],
      ['Traînées', '#/trails'],
      ['Blocs et caisses', '#/blocks'],
      ['Minerais', '#/ores'],
      ['Icônes et grades', '#/glyphs'],
      ['Monstres et PNJ', '#/mobs'],
      ['Sons', '#/sounds'],
      ['Menus', '#/menus'],
    ],
  },
  { name: 'Sortie', entries: [['Exporter', '#/export']] },
];
const ENTRIES = SECTIONS.flatMap((s) => s.entries);

// Legacy pages each screen links to while it is not built.
const LEGACY = {
  '#/sprites': ['animforge.html', 'gif_to_spritesheet.html', 'pixelpalette_studio.html'],
  '#/items': ['item-3d-maker.html'],
  '#/armor': ['armor_layer_preview.html', 'armor_and_ingot_fusion.html'],
  '#/ores': ['ores-editor.html'],
};
// Built screens whose old pages left the site: no legacy link at all.
const RETIRED = ['glyph-checker.html', 'rank-generator.html'];
// Built screens with no legacy page left: the Atelier marks them ready.
const READY = ['#/glyphs', '#/sounds', '#/menus', '#/export'];

const TOOL_PAGES = fs.readdirSync(ROOT)
  .filter((f) => f.endsWith('.html') && f !== 'index.html')
  .filter((f) => !/http-equiv="refresh"/i.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));

const FORBIDDEN = ['/content ', 'plugins/', '%beltaria_'];

const nav = (page) => page.getByRole('navigation', { name: 'Navigation du studio' });

/** Records page errors, console errors and any request leaving the site origin. */
function watch(page, baseURL) {
  const problems = [];
  const origin = new URL(baseURL).origin;
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console: ${msg.text()}`); });
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.origin !== origin && url.protocol !== 'data:') problems.push(`external request: ${req.url()}`);
  });
  return problems;
}

async function open(page, hash) {
  await page.goto(APP + hash, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toBeVisible();
}

function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? filesUnder(p) : [p];
  });
}

test.describe('app shell', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('navigation shows the 14 entries, in order, in the three named sections', async ({ page }) => {
    await open(page, '');
    const links = nav(page).getByRole('link');
    await expect(links).toHaveText(ENTRIES.map(([label]) => label));
    expect(await links.evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual(ENTRIES.map(([, h]) => h));

    const lists = nav(page).locator('ul');
    await expect(lists).toHaveCount(SECTIONS.length);
    for (const [i, section] of SECTIONS.entries()) {
      const list = lists.nth(i);
      await expect(list.getByRole('link')).toHaveText(section.entries.map(([label]) => label));
      if (section.name === null) {
        await expect(list).not.toHaveAttribute('aria-labelledby');
      } else {
        const labelId = await list.getAttribute('aria-labelledby');
        await expect(page.locator(`[id="${labelId}"]`)).toHaveText(section.name);
      }
    }
  });

  test('each entry routes to its screen: hash, heading, title and aria-current', async ({ page }) => {
    await open(page, '#/export');
    for (const [label, hash] of ENTRIES) {
      await nav(page).getByRole('link', { name: label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${hash.replace(/[/#]/g, '\\$&')}$`));
      await expect(page.locator('main h1')).toHaveText(label);
      await expect(page).toHaveTitle(`${label} · Beltaria Studio`);
      const current = nav(page).locator('[aria-current="page"]');
      await expect(current).toHaveCount(1);
      await expect(current).toHaveText(label);
      await expect(page.locator('main h1')).toBeFocused();
    }
  });

  test('every legacy link resolves, and the app links exactly the 7 tool pages', async ({ page, request }) => {
    const linked = new Set();
    const collect = async () => {
      const hrefs = await page.locator('main a[href$=".html"]').evaluateAll((as) => as.map((a) => a.href));
      for (const href of hrefs) {
        const res = await request.get(href);
        expect(res.status(), href).toBe(200);
        linked.add(path.posix.basename(new URL(href).pathname));
      }
      return hrefs.map((h) => path.posix.basename(new URL(h).pathname));
    };

    await open(page, '#/');
    const fromAtelier = await collect();
    expect([...fromAtelier].sort()).toEqual(Object.values(LEGACY).flat().sort());
    for (const [hash, pages] of Object.entries(LEGACY)) {
      const row = page.getByRole('row').filter({ has: page.locator(`a[href="${hash}"]`) });
      await expect(row).toContainText('Outil actuel');
      expect(await row.locator('a[href$=".html"]').evaluateAll((as) => as.map((a) => a.getAttribute('href'))))
        .toEqual(pages.map((p) => `../${p}`));
    }
    for (const hash of READY) {
      const row = page.getByRole('row').filter({ has: page.locator(`a[href="${hash}"]`) });
      await expect(row).toContainText('Prêt');
      await expect(row).not.toContainText('À venir');
      await expect(row.locator('a[href$=".html"]')).toHaveCount(0);
    }
    const upcoming = ENTRIES.filter(([, h]) => h !== '#/' && !LEGACY[h] && !READY.includes(h));
    for (const [, hash] of upcoming) {
      await expect(page.getByRole('row').filter({ has: page.locator(`a[href="${hash}"]`) })).toContainText('À venir');
    }

    for (const [, hash] of ENTRIES.slice(1)) {
      await open(page, hash);
      if (hash === '#/glyphs') {
        // Both tabs are built and their old pages are gone: no legacy link, no placeholder.
        await expect(page.locator('main')).not.toContainText('pas encore construit');
        await expect(page.locator('main a[data-legacy]')).toHaveCount(0);
        for (const retired of RETIRED) await expect(page.locator(`a[href$="${retired}"]`)).toHaveCount(0);
      } else if (hash === '#/ores') {
        // Built screen: it names the old page it replaces and links it, still available.
        await expect(page.locator('main')).toContainText('Cet écran remplace peu à peu l’ancienne page Éditeur de minerais, toujours disponible.');
        await expect(page.locator('main a[data-legacy][href="../ores-editor.html"]')).toHaveText('Éditeur de minerais');
        await expect(page.locator('main')).not.toContainText('pas encore construit');
      } else if (hash === '#/armor') {
        // The armour screen is built: its lead and its empty-set summary, never the placeholder.
        await expect(page.locator('#armor-lead')).toHaveText('Voir les calques portés sur un mannequin et recolorer un set depuis un lingot.');
        await expect(page.locator('#setSummary')).toHaveText('Importez des couches ou un set.');
        await expect(page.locator('main')).not.toContainText('pas encore construit');
      } else if (hash === '#/sprites') {
        // The four tabs are built: no placeholder, each tab is there with its panel, and the screen
        // links the old pages it replaces, in that order.
        await expect(page.locator('main')).not.toContainText('pas encore construit');
        await expect(page.getByRole('tab')).toHaveText(['Animer un item', 'GIF vers bande', 'Vérifier', 'Palette']);
        await expect(page.locator('#sprites-panel-forge')).toBeVisible();
        await expect(page.locator('main a[data-legacy]')).toHaveCount(3);
        expect(await page.locator('main a[data-legacy]').evaluateAll((as) => as.map((a) => a.getAttribute('href'))))
          .toEqual(['../animforge.html', '../gif_to_spritesheet.html', '../pixelpalette_studio.html']);
      } else if (hash === '#/items') {
        // The screen is built: it links the old page it replaces, and shows no placeholder.
        await expect(page.locator('main')).not.toContainText('pas encore construit');
        await expect(page.locator('main a[data-legacy]')).toHaveAttribute('href', '../item-3d-maker.html');
      } else if (hash === '#/export') {
        // The export screen is built: it says the Studio only produces files, never the placeholder.
        await expect(page.locator('#export-lead')).toContainText('aucune connexion à un serveur');
        await expect(page.locator('main')).not.toContainText('pas encore construit');
      } else if (hash === '#/menus') {
        // Built screen with no old page to link: its menu tabs and its preview, never the placeholder.
        await expect(page.locator('main')).not.toContainText('pas encore construit');
        await expect(page.getByRole('group', { name: 'Menu à régler' }).getByRole('button')).toHaveText(['Ailes', 'Auras', 'Traînées', 'Préférences']);
        await expect(page.locator('main a[data-legacy]')).toHaveCount(0);
      } else if (hash === '#/sounds') {
        // The screen is built and replaces no old page: no placeholder, its import and its empty state.
        await expect(page.locator('main')).not.toContainText('pas encore construit');
        await expect(page.locator('label[for="sounds-pick"]')).toHaveText('Importer un son');
        await expect(page.locator('#sounds-editor-empty')).toHaveText('Choisissez un son dans la liste, ou importez-en un.');
      } else {
        await expect(page.locator('main')).toContainText('pas encore construit');
      }
      expect(await collect()).toEqual(LEGACY[hash] ?? []);
    }

    expect([...linked].sort()).toEqual([...TOOL_PAGES].sort());
  });

  test('deep link to #/menus shows the Menus screen', async ({ page }) => {
    await open(page, '#/menus');
    await expect(page.locator('main h1')).toHaveText('Menus');
    await expect(page.locator('main')).not.toContainText('pas encore construit');
    await expect(page).toHaveTitle('Menus · Beltaria Studio');
    await expect(nav(page).locator('[aria-current="page"]')).toHaveText('Menus');
  });

  test('an unknown hash shows a "page introuvable" screen linking to Atelier', async ({ page }) => {
    await open(page, '#/does-not-exist');
    await expect(page.locator('main h1')).toHaveText('Page introuvable');
    await expect(page).toHaveTitle('Page introuvable · Beltaria Studio');
    await expect(nav(page).locator('[aria-current="page"]')).toHaveCount(0);
    await page.locator('main').getByRole('link', { name: /Atelier/ }).click();
    await expect(page.locator('main h1')).toHaveText('Atelier');
  });

  test('skip link moves focus to the main content without changing the route', async ({ page }) => {
    await open(page, '#/items');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Aller au contenu' });
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
    await expect(page).toHaveURL(/#\/items$/);
  });

  test('no built file under site/next contains a server command, a plugin path or a placeholder', () => {
    const files = filesUnder(BUILT_APP);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = fs.readFileSync(file).toString('latin1');
      for (const s of FORBIDDEN) expect(text.includes(s), `${s} in ${path.relative(ROOT, file)}`).toBe(false);
    }
  });
});

for (const [label, hash] of [...ENTRIES, ['Page introuvable', '#/does-not-exist']]) {
  test.describe(`route ${hash}`, () => {
    test('desktop: no error, no external request, no forbidden text', async ({ page, baseURL }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const problems = watch(page, baseURL);
      await open(page, hash);
      await expect(page.locator('main h1')).toHaveText(label);
      await page.waitForLoadState('networkidle');
      const text = await page.locator('body').innerText();
      for (const s of FORBIDDEN) expect(text.includes(s), s).toBe(false);
      expect(problems).toEqual([]);
    });

    test('phone: no horizontal scroll, no error, no external request', async ({ page, baseURL }) => {
      await page.setViewportSize({ width: 375, height: 800 });
      const problems = watch(page, baseURL);
      await open(page, hash);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      expect(problems).toEqual([]);
    });
  });
}

test('phone: the collapsed navigation opens and closes by keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page, '#/');
  const toggle = page.getByRole('button', { name: 'Menu' });
  await expect(nav(page)).toBeHidden();
  const box = await toggle.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);

  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(nav(page)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  await page.keyboard.press('Tab');
  await expect(nav(page).getByRole('link').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(nav(page)).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  await page.keyboard.press('Space');
  await expect(nav(page)).toBeVisible();
  await page.keyboard.press('Space');
  await expect(nav(page)).toBeHidden();

  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/sprites$/);
  await expect(page.locator('main h1')).toHaveText('Sprites et animations');
  await expect(nav(page)).toBeHidden();
});

test('index links to the new Studio', async ({ page }) => {
  await page.goto('/index.html');
  await page.getByRole('link', { name: 'Nouveau Studio, en construction' }).click();
  await expect(page).toHaveURL(/\/next\/$/);
  await expect(page.locator('main h1')).toHaveText('Atelier');
});
