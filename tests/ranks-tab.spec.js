// The "Grades" tab of the "Icônes et grades" screen (next/#/glyphs): the rank badge generator rebuilt on
// the shared rules. The first block ports tests/rank-generator.spec.js case for case, through the
// screen's controls. The next ones cover what the tab adds: the same downloads as the old page (names,
// entries and decoded pixels), the send to the Icônes tab through the shared store, the checks at the
// screen boundary, keyboard use and touch targets. Every state also checks: no error, no outside request,
// no horizontal scroll at 375 px.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const zlib = require('zlib');

const SCREEN = '/next/#/glyphs';
// The old page left the site; the oracle is its frozen copy, served at its former URL so its relative
// links (studio.css, studio-nav.js) resolve as before.
const LEGACY = '/rank-generator.html';
const LEGACY_COPY = require('path').join(__dirname, '..', 'src', 'rules', 'testing', 'reference', 'rank-generator.html');
const PIECES = ['left', ...'0123456789'.split(''), 'right'];

/* ---------- node-side PNG and ZIP readers (independent of both pages) ---------- */

/** Width and height from a PNG's IHDR chunk; fails if the bytes are not a PNG. */
function pngSize(buf) {
  expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(buf.toString('latin1', 12, 16)).toBe('IHDR');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/**
 * RGBA pixels of an 8-bit, non-interlaced RGB or RGBA PNG (what both pages write), every scanline
 * filter undone. Fully transparent pixels read as 0,0,0,0: their colour is invisible, and a browser
 * canvas does not keep it.
 */
function pngPixels(buf) {
  const { width, height } = pngSize(buf);
  const depth = buf[24], type = buf[25], interlace = buf[28];
  expect([depth, interlace]).toEqual([8, 0]);
  expect([2, 6]).toContain(type);
  const channels = type === 6 ? 4 : 3;
  const idat = [];
  for (let p = 8; p < buf.length;) {
    const len = buf.readUInt32BE(p), kind = buf.toString('latin1', p + 4, p + 8);
    if (kind === 'IDAT') idat.push(buf.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0, b = prev[i], c = i >= channels ? prev[i - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else expect(filter).toBe(0);
      line[i] = (line[i] + add) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4, s = x * channels;
      const alpha = channels === 4 ? line[s + 3] : 255;
      if (alpha === 0) continue;
      out[o] = line[s]; out[o + 1] = line[s + 1]; out[o + 2] = line[s + 2]; out[o + 3] = alpha;
    }
    prev = line;
  }
  return { width, height, data: out };
}

/** Stored (method 0) zip entries in archive order, read from the central directory. */
function zipEntries(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocd).toBeGreaterThan(-1);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    expect(buf.readUInt16LE(p + 10)).toBe(0);
    const crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    expect(buf.readUInt32LE(off)).toBe(0x04034b50);
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.subarray(start, start + size);
    expect(zlib.crc32(data) >>> 0, `CRC of ${name}`).toBe(crc);
    files.set(name, data);
    p += 46 + nlen + elen + clen;
  }
  return files;
}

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
  await page.getByRole('tab', { name: 'Grades' }).click();
  await expect(page.locator('#rank-game')).toBeVisible();
}

const facts = (page) => page.locator('#rank-facts');
const issue = (page, code) => page.locator(`#rank-facts [data-issue="${code}"]`);
const advance = async (page) => JSON.parse(await page.locator('#rank-game').getAttribute('data-advance'));
const drawnWidth = async (page) => Number(await page.locator('#rank-game').getAttribute('data-width'));
const canvasWidth = (page, id) => page.locator(id).evaluate((c) => c.width);

async function download(page, locator) {
  const [dl] = await Promise.all([page.waitForEvent('download'), locator.click()]);
  return { name: dl.suggestedFilename(), data: fs.readFileSync(await dl.path()) };
}
const downloadButton = (page) => page.locator('#rank-download');

/** Sets a range the way a drag does (value + input event). */
async function slide(page, selector, value) {
  await page.fill(selector, String(value));
  await page.dispatchEvent(selector, 'input');
}

/* ---------- the old page's tests, ported ---------- */

test.describe('ported from rank-generator.spec.js', () => {
  test('a trailing cell more than half full advances a full cell', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    // Every badge width the controls reach, from one column to three cells: the advance the tab uses
    // (data-advance, the one the previews and facts are drawn from) must follow the client's rule.
    // The sweep runs in the page (hundreds of states): each control is set the way typing or a drag
    // does (value + input event), then the state is read once Preact has drawn it.
    const rows = await page.evaluate(async () => {
      const $ = (id) => document.getElementById(id);
      // Two frames: Preact renders on a microtask and draws the canvases in an effect after the next frame.
      const settle = () => new Promise((r) => { requestAnimationFrame(() => { requestAnimationFrame(() => { setTimeout(r, 0); }); }); });
      const set = async (id, value) => {
        const el = $(id);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(value));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        await settle();
      };
      const out = [];
      for (const shadow of [false, true]) {
        if ($('rank-shadow-on').checked !== shadow) { $('rank-shadow-on').click(); await settle(); }
        for (const border of [0, 1, 2, 3]) {
          await set('rank-border-width', border);
          for (const text of ['.', 'I', 'A', 'AB', 'ABC', 'ABCD', 'ABCDE']) {
            await set('rank-text', text);
            for (let pad = 0; pad <= 8; pad++) {
              await set('rank-padx', pad);
              out.push({
                w: Number($('rank-game').dataset.width), advance: JSON.parse($('rank-game').dataset.advance),
                zoom: $('rank-zoom').width, game: $('rank-game').width, gui: Number($('rank-gui').value),
              });
            }
          }
        }
      }
      return out;
    });
    expect(rows).toHaveLength(2 * 4 * 7 * 9);
    const seen = new Map();
    for (const { w, advance: r, zoom, game, gui } of rows) {
      const last = w - 16 * (r.cells - 1);
      expect(r.cells, `w=${w}`).toBe(Math.ceil(w / 16));
      expect(r.last, `w=${w}`).toBe(last);
      if (last >= 9) {
        // end = (w*16-1)/16 > 7 -> 15: drawn as a full cell, hole of 16 - last.
        expect(r.gap, `w=${w}`).toBe(16 - last);
        expect(r.footprint, `w=${w}`).toBe(16 * r.cells);
        expect(r.gui, `w=${w}`).toBe(8 * r.cells + 1);
      } else if (last >= 2) {
        expect(r.gap, `w=${w}`).toBe(0);
        expect(r.footprint, `w=${w}`).toBe(w);
        expect(r.gui, `w=${w}`).toBe(8 * (r.cells - 1) + Math.trunc(last / 2 + 1));
      } else {
        // Never a zero byte: a one-column cell is declared two columns wide.
        expect(r.gap, `w=${w}`).toBe(1);
      }
      // The previews are drawn from that advance: the hole on the x8 image, the marker in the game view.
      expect(zoom, `w=${w}`).toBe((w + r.gap) * 8);
      expect(game, `w=${w}`).toBe(Math.max(Math.round(w * gui / 2) + gui, gui * r.gui + gui) + 16);
      seen.set(w, r);
    }
    const widths = [...seen.keys()];
    // All three branches were reached, and the sweep covers every width from 1 to 48, like the old test.
    expect(widths.some((w) => w - 16 * (Math.ceil(w / 16) - 1) >= 9)).toBe(true);
    expect(widths.some((w) => { const l = w - 16 * (Math.ceil(w / 16) - 1); return l >= 2 && l < 9; })).toBe(true);
    expect(widths).toContain(1);
    const missing = Array.from({ length: 48 }, (_, i) => i + 1).filter((w) => !seen.has(w));
    expect(missing).toEqual([]);
    await expectClean(page, problems);
  });

  test('rank badge download is a 16-px-high PNG matching the drawn width', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.fill('#rank-text', 'Légendaire');
    const width = await drawnWidth(page);
    expect(width).toBeGreaterThan(16);
    const { name, data } = await download(page, downloadButton(page));
    expect(name).toBe('texture.png');
    expect(pngSize(data)).toEqual({ width, height: 16 });
    await expectClean(page, problems);
  });

  test('a 12-px trailing cell is shown with its 4-px hole and a warning', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    // "A": 5 px letter + 1 px shadow + 2 px margin and 1 px border on each side = 12 px.
    await page.fill('#rank-text', 'A');
    expect(await drawnWidth(page)).toBe(12);
    expect(await advance(page)).toMatchObject({ cells: 1, last: 12, gap: 4, footprint: 16, gui: 9 });
    await expect(issue(page, 'gap')).toContainText('4 px vides');
    await expect(issue(page, 'gap')).toHaveAttribute('data-tone', 'warn');
    await expect(facts(page)).toContainText('8 px d’interface de large dans le texte');
    // Zoom (x8) includes the reserved hole; the preview leaves room for the next-character marker.
    expect(await canvasWidth(page, '#rank-zoom')).toBe(16 * 8);
    expect(await canvasWidth(page, '#rank-game')).toBe(9 * 3 + 3 + 16);
    const { data } = await download(page, downloadButton(page));
    expect(pngSize(data)).toEqual({ width: 12, height: 16 });

    // Trimmed to half a cell: no hole, no warning.
    await slide(page, '#rank-padx', 0);
    await slide(page, '#rank-border-width', 0);
    expect((await advance(page)).gap).toBe(0);
    await expect(issue(page, 'gap')).toHaveCount(0);
    await expectClean(page, problems);
  });

  test('rank ids are checked like the pack build checks glyph ids', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    // The id rule, through the Identifiant field (an empty field falls back to the text, so the
    // empty id is checked by the rules' unit tests, not here).
    for (const [id, expected] of [['raw_x', 'raw_'], ['Bad Id', 'invalide'], ['vip', null], ['a.b-c_1', null], ['raw', null]]) {
      await page.fill('#rank-id', id);
      if (expected === null) await expect(issue(page, 'id-problem'), id).toHaveCount(0);
      else {
        await expect(issue(page, 'id-problem'), id).toContainText(expected);
        await expect(issue(page, 'id-problem'), id).toHaveAttribute('data-tone', 'error');
      }
    }
    await page.fill('#rank-id', '');

    await page.fill('#rank-text', 'Vip');
    await expect(issue(page, 'id-problem')).toHaveCount(0);
    await page.fill('#rank-text', 'Raw X'); // derived id raw_x
    await expect(issue(page, 'id-problem')).toContainText('raw_');
    await page.fill('#rank-id', 'Bad Id');
    await expect(issue(page, 'id-problem')).toContainText('invalide');
    await expect(facts(page)).toContainText('glyphs/Bad Id/texture.png');
    await page.fill('#rank-id', '<b>x'); // shown as text, not as markup
    await expect(facts(page)).toContainText('glyphs/<b>x/texture.png');
    expect(await page.locator('#rank-facts b').count()).toBe(0);
    expect(await page.locator('#glyphs-panel-ranks b').filter({ hasText: /^x$/ }).count()).toBe(0);
    await page.fill('#rank-id', 'vip');
    await expect(issue(page, 'id-problem')).toHaveCount(0);
    // The placeholder identifier is the one BeltariaContent registers: beltariacontent.
    await expect(facts(page)).toContainText('%beltariacontent_glyph_vip%');
    await expectClean(page, problems);
  });

  test('level mode zip holds exactly the 12 pieces, each <= 8 px and even', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.selectOption('#rank-mode', 'level');
    await page.fill('#rank-style', 'niveau');
    await expect(downloadButton(page)).toHaveText('Télécharger les 12 pièces (.zip)');
    const { name, data } = await download(page, downloadButton(page));
    expect(name).toBe('niveau.zip');
    const files = zipEntries(data);
    const expected = PIECES.map((p) => `niveau_${p}/texture.png`);
    expect([...files.keys()]).toEqual(expected); // the same order as the old page, not only the same set
    for (const [file, png] of files) {
      const { width, height } = pngSize(png);
      expect(height, file).toBe(16);
      expect(width, file).toBeLessThanOrEqual(8);
      expect(width % 2, file).toBe(0);
    }
    await expect(facts(page)).toContainText('Coût : 15 caractères'); // 475: 3*3+6
    await expect(facts(page)).toContainText('%beltariacontent_level_niveau_{player_level}%');
    await expect(facts(page)).toContainText('%beltariacontent_level_niveau_475%');
    await expectClean(page, problems);
  });

  test('phone width: no horizontal scroll, no console errors, back link visible', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await page.setViewportSize({ width: 375, height: 800 });
    await open(page);
    for (const mode of ['rank', 'level']) {
      await page.selectOption('#rank-mode', mode);
      if (mode === 'rank') await page.fill('#rank-text', 'Fondateur supreme');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, mode).toBeLessThanOrEqual(1);
      await expect(downloadButton(page), mode).toBeVisible();
    }
    // The way back: the collapsed navigation opens on the Atelier link; the checker is the Icônes tab.
    await expect(page.getByRole('tab', { name: 'Icônes' })).toBeVisible();
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('navigation', { name: 'Navigation du studio' }).getByRole('link', { name: 'Atelier' })).toBeVisible();
    expect(problems).toEqual([]);
  });
});

/* ---------- the same files as the old page ---------- */

// Each control of the old page and its id in the tab; settings are applied in this order.
const CONTROLS = [
  ['mode', '#mode', '#rank-mode'], ['text', '#text', '#rank-text'], ['rankId', '#rankId', '#rank-id'],
  ['style', '#style', '#rank-style'], ['sample', '#sample', '#rank-sample'], ['preset', '#preset', '#rank-preset'],
  ['fg', '#fg', '#rank-fg'], ['bg', '#bg', '#rank-bg'], ['bgMode', '#bgMode', '#rank-bgmode'], ['bg2', '#bg2', '#rank-bg2'],
  ['bevelOn', '#bevelOn', '#rank-bevel-on'], ['bevel', '#bevel', '#rank-bevel'], ['rows', '#rows', '#rank-rows'],
  ['wide', '#wide', '#rank-wide'], ['weight', '#weight', '#rank-weight'], ['spacing', '#spacing', '#rank-spacing'],
  ['outlineOn', '#outlineOn', '#rank-outline-on'], ['outline', '#outline', '#rank-outline'],
  ['shadowOn', '#shadowOn', '#rank-shadow-on'], ['shadow', '#shadow', '#rank-shadow'], ['shadowDir', '#shadowDir', '#rank-shadow-dir'],
  ['borderWidth', '#borderWidth', '#rank-border-width'], ['border', '#border', '#rank-border'],
  ['innerOn', '#innerOn', '#rank-inner-on'], ['inner', '#inner', '#rank-inner'], ['corners', '#corners', '#rank-corners'],
  ['padX', '#padX', '#rank-padx'],
];

async function apply(page, settings, column) {
  for (const control of CONTROLS) {
    const value = settings[control[0]];
    if (value === undefined) continue;
    const selector = control[column];
    const kind = await page.locator(selector).evaluate((e) => (e.tagName === 'SELECT' ? 'select' : e.type));
    if (kind === 'select') await page.selectOption(selector, String(value));
    else if (kind === 'checkbox') await page.setChecked(selector, value);
    else if (kind === 'range') await slide(page, selector, value);
    else await page.fill(selector, String(value));
  }
}

const CASES = [
  { label: 'defaults', settings: {} },
  { label: 'a preset, long text, gloss, bevel, inner line', settings: { preset: 'Empereur', text: 'Empereur [VIP]', bgMode: 'gloss', bevelOn: true, bevel: 4, innerOn: true, corners: 2 } },
  { label: 'wide bold letters, outline, shadow down, custom colours', settings: { text: 'Mod+', wide: 2, weight: 2, rows: 12, outlineOn: true, shadowDir: '0,1', spacing: 0, fg: '#f0e010', bg: '#102030', border: '#a0b0c0', borderWidth: 2, padX: 5 } },
  { label: 'a 12-px badge with its hole', settings: { text: 'A' } },
  { label: 'level pieces from a preset with a vertical gradient', settings: { mode: 'level', preset: 'Empereur', style: 'or-pâle', sample: '0099', bgMode: 'vertical', bevelOn: true, corners: 1 } },
  { label: 'level pieces, bulge, no shadow, square', settings: { mode: 'level', style: 'n2', bgMode: 'bulge', shadowOn: false, borderWidth: 3, padX: 0 } },
];

test.describe('downloads match the old page', () => {
  for (const { label, settings } of CASES) {
    test(`same file name, entries and pixels: ${label}`, async ({ page, baseURL }) => {
      // The old page loads web fonts from outside: it runs in its own tab, unwatched.
      const legacy = await page.context().newPage();
      await legacy.route(`**${LEGACY}`, (route) => route.fulfill({ path: LEGACY_COPY, contentType: 'text/html; charset=utf-8' }));
      await legacy.goto(LEGACY, { waitUntil: 'load' });
      await legacy.waitForFunction(() => window.RankGen);
      await apply(legacy, settings, 1);
      const old = await download(legacy, legacy.locator(settings.mode === 'level' ? '#downloadLevel' : '#download'));
      await legacy.close();
      const problems = watch(page, baseURL);
      await open(page);
      await apply(page, settings, 2);
      const now = await download(page, downloadButton(page));
      expect(now.name).toBe(old.name);
      if (settings.mode === 'level') {
        const a = zipEntries(old.data), b = zipEntries(now.data);
        expect([...b.keys()]).toEqual([...a.keys()]);
        expect(b.size).toBe(12);
        for (const [entry, png] of a) expect(pngPixels(b.get(entry)), entry).toEqual(pngPixels(png));
      } else {
        expect(pngPixels(now.data)).toEqual(pngPixels(old.data));
      }
      await expectClean(page, problems);
    });
  }
});

/* ---------- what the tab adds ---------- */

test.describe('send to the Icônes tab', () => {
  test('a rank lands in the shared icon list; the 12 level pieces land together', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.fill('#rank-text', 'Vip');
    await page.getByRole('button', { name: 'Envoyer dans l’onglet Icônes' }).click();
    await expect(page.locator('#rank-status')).toHaveText('Grades : 1 icône(s)');
    await expect(page.locator('#rank-status')).toHaveAttribute('data-tone', 'ok');
    await page.getByRole('button', { name: 'Voir l’onglet Icônes' }).click();
    await expect(page.getByRole('tab', { name: 'Icônes' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Icônes' })).toBeFocused();
    await expect(page.locator('[data-testid="icon"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="icon"][data-id="vip"]')).toBeVisible();
    await expect(page.locator('#glyphs-status')).toHaveText('Grades : 1 icône(s)');

    await page.getByRole('tab', { name: 'Grades' }).click();
    await page.selectOption('#rank-mode', 'level');
    await page.fill('#rank-style', 'or');
    await page.getByRole('button', { name: 'Envoyer dans l’onglet Icônes' }).click();
    await expect(page.locator('#rank-status')).toHaveText('Grades : 12 icône(s)');
    await page.getByRole('tab', { name: 'Icônes' }).click();
    await expect(page.locator('[data-testid="icon"]')).toHaveCount(13);
    for (const p of PIECES) await expect(page.locator(`[data-testid="icon"][data-id="or_${p}"]`)).toBeVisible();
    await expectClean(page, problems);
  });

  test('the send line goes as soon as the form changes: it never describes another badge', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.fill('#rank-text', 'Vip');
    await page.getByRole('button', { name: 'Envoyer dans l’onglet Icônes' }).click();
    await expect(page.locator('#rank-status')).toHaveText('Grades : 1 icône(s)');
    await page.fill('#rank-text', 'Mvp');
    await expect(page.locator('#rank-status')).toHaveCount(0);
    await expectClean(page, problems);
  });

  test('an id the pack would refuse is not sent, and the reason is shown', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const send = page.getByRole('button', { name: 'Envoyer dans l’onglet Icônes' });
    for (const [id, words] of [['Bad Id', 'refuserait l’identifiant « Bad Id »'], ['raw_vip', 'refuserait'], ['..', 'dossier spécial']]) {
      await page.fill('#rank-id', id);
      await send.click();
      await expect(page.locator('#rank-status'), id).toContainText('Envoi impossible');
      await expect(page.locator('#rank-status'), id).toContainText(words);
      await expect(page.locator('#rank-status'), id).toHaveAttribute('data-tone', 'error');
    }
    await page.selectOption('#rank-mode', 'level');
    await page.fill('#rank-style', 'raw_or');
    await send.click();
    await expect(page.locator('#rank-status')).toContainText('un style ne commence pas par raw_');
    await page.getByRole('tab', { name: 'Icônes' }).click();
    await expect(page.locator('[data-testid="icon"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="refused"]')).toHaveCount(0);
    await expectClean(page, problems);
  });
});

test.describe('checks at the screen boundary', () => {
  test('an id made only of dots names a special folder: reported as an error, never a path', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    for (const id of ['.', '..']) {
      await page.fill('#rank-id', id);
      await expect(issue(page, 'id-dots'), id).toContainText('dossier spécial');
      await expect(issue(page, 'id-dots'), id).toHaveAttribute('data-tone', 'error');
    }
    await page.fill('#rank-id', 'a.b');
    await expect(issue(page, 'id-dots')).toHaveCount(0);
    await expectClean(page, problems);
  });

  test('a style is turned into a safe archive name', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.selectOption('#rank-mode', 'level');
    await page.fill('#rank-style', '../Or Pâle/..');
    const { name, data } = await download(page, downloadButton(page));
    expect(name).toBe('or_p_le.zip');
    for (const entry of zipEntries(data).keys()) expect(entry).toMatch(/^or_p_le_(left|right|\d)\/texture\.png$/);
    await expectClean(page, problems);
  });
});

test.describe('keyboard and touch', () => {
  test('every control is reachable and usable by keyboard, and at least 44 px high', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const panel = page.locator('#glyphs-panel-ranks');
    for (const target of await panel.locator('button:visible, select:visible, input:visible, label:visible').all()) {
      const box = await target.boundingBox();
      const what = (await target.getAttribute('id')) ?? (await target.textContent());
      if ((await target.evaluate((e) => e.tagName === 'INPUT' && e.type === 'checkbox'))) continue; // its label is the target
      expect(box.height, what).toBeGreaterThanOrEqual(44);
      if (await target.evaluate((e) => e.tagName === 'INPUT' && e.type === 'color')) expect(box.width, what).toBeGreaterThanOrEqual(44);
    }

    await page.locator('#rank-text').focus();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('A');
    expect(await drawnWidth(page)).toBe(12);
    await page.locator('#rank-padx').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('output[for="rank-padx"]')).toHaveText('1 px');
    expect(await drawnWidth(page)).toBe(10);
    await page.locator('#rank-shadow-on').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#rank-shadow-on')).not.toBeChecked();
    expect(await drawnWidth(page)).toBe(9);
    await page.locator('#rank-download').focus();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
    expect(dl.suggestedFilename()).toBe('texture.png');
    expect(pngSize(fs.readFileSync(await dl.path()))).toEqual({ width: 9, height: 16 });
    await expectClean(page, problems);
  });
});
