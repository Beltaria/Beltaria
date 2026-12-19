// PixelPalette Studio (pixelpalette_studio.html): characterization tests. They pin what the page does
// today (palette extraction, family classification, ramp mapping, sliders, history, export names,
// refusals, layout), including behaviour that looks wrong. Nothing here is a spec of what the page
// should do. Page line numbers in comments refer to pixelpalette_studio.html as it is today.
//
// Network: the page asks for a CSS framework script and a font stylesheet from third-party hosts. The
// tests answer both with an empty body (offline, deterministic), so the page's own style rules are
// the only ones applied: utility-class layout is not checked, class lists are.
const { test, expect } = require('@playwright/test');

/* ---------------------------------------------------------------- helpers */

const PAGE = '/pixelpalette_studio.html';

/** Opens the page; collects page errors and every request that leaves the origin (answered empty). */
async function open(page, { clock = false } = {}) {
  const ctx = { errors: [], external: [] };
  page.on('pageerror', e => ctx.errors.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') ctx.errors.push(`console: ${m.text()}`); });
  await page.route(url => !/^http:\/\/127\.0\.0\.1[:/]/.test(url.href), route => {
    const req = route.request();
    ctx.external.push(req.resourceType());
    const type = { script: 'text/javascript', stylesheet: 'text/css' }[req.resourceType()] || 'text/plain';
    return route.fulfill({ status: 200, contentType: type, body: '' });
  });
  if (clock) await page.clock.install({ time: 0 });
  await page.goto(PAGE);
  await page.waitForFunction(() => typeof state !== 'undefined' && state.img1Data && state.img2Data);
  // Freeze time: timers (blink every 450 ms, toast fade) then fire only through runFor.
  if (clock) await page.clock.pauseAt(60000);
  return ctx;
}

const rgb = hex => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** PNG bytes of a w*h image; px is a list of [r, g, b, a] in reading order. */
async function png(page, w, h, px) {
  const b64 = await page.evaluate(([w, h, px]) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const d = g.createImageData(w, h);
    d.data.set(px.flat());
    g.putImageData(d, 0, 0);
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h, px]);
  return Buffer.from(b64, 'base64');
}

/** Decodes PNG bytes in the browser: { w, h, data } with exact RGBA bytes. */
async function decodePng(page, buf) {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return { w: c.width, h: c.height, data: Array.from(g.getImageData(0, 0, c.width, c.height).data) };
  }, buf.toString('base64'));
}

// Fixture A (image 1), 5x2. Row 0: dark red, red, light red, transparent, blue. Row 1: blue, blue,
// red at alpha 15 (below the page's alpha threshold of 16), red at alpha 16 (kept), blue.
const A = [
  [...rgb('#3C0000'), 255], [...rgb('#960000'), 255], [...rgb('#FF6464'), 255], [0, 0, 0, 0], [...rgb('#0000FF'), 255],
  [...rgb('#0000FF'), 255], [...rgb('#0000FF'), 255], [255, 0, 0, 15], [255, 0, 0, 16], [...rgb('#0000FF'), 255],
];
// Fixture B (image 2), 3x1: three purples, dark to light.
const B = [[...rgb('#400080'), 255], [...rgb('#8000FF'), 255], [...rgb('#D0A0FF'), 255]];

async function loadImg1(page, name = 'blade.PNG', px = A, w = 5, h = 2) {
  await page.setInputFiles('#fileInput1', { name, mimeType: 'image/png', buffer: await png(page, w, h, px) });
  await expect.poll(() => page.evaluate(([w, h]) => state.img1Data.width === w && state.img1Data.height === h, [w, h])).toBe(true);
}
async function loadImg2(page, name = 'ramp.png', px = B, w = 3, h = 1) {
  await page.setInputFiles('#fileInput2', { name, mimeType: 'image/png', buffer: await png(page, w, h, px) });
  await expect.poll(() => page.evaluate(([w, h]) => state.img2Data.width === w && state.img2Data.height === h, [w, h])).toBe(true);
}

const text = (page, id) => page.locator('#' + id).textContent();
const toasts = page => page.locator('#toastContainer > div').allTextContents();
const lastToast = async page => (await toasts(page)).at(-1);

/** RGBA bytes of a canvas, flat. */
const canvasData = (page, id) => page.evaluate(id => {
  const c = document.getElementById(id);
  return Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
}, id);

/** Exact RGBA bytes of the result held in the page state (canvases lose precision on translucent pixels). */
const resultBytes = page => page.evaluate(() => Array.from(state.resultData.data));

/** [{ src, dst }] shown in the mapping table, in display order. */
const mappingRows = page => page.evaluate(() =>
  [...document.querySelectorAll('#mappingListContainer > div')].map(card => ({
    src: card.querySelector('span[title^="Couleur d\'origine"]').title.split(': ')[1],
    dst: card.querySelector('span.st-mono').textContent,
  })));

const selected1 = page => page.evaluate(() => [...state.selectedHex1].sort());
const selected2 = page => page.evaluate(() => [...state.selectedHex2].sort());
const setSel1 = (page, hexes) => page.evaluate(h => { state.selectedHex1 = new Set(h); renderPalette1UI(); updateResultAndUI(); }, hexes);
const setSel2 = (page, hexes) => page.evaluate(h => { state.selectedHex2 = new Set(h); renderPalette2UI(); updateResultAndUI(); }, hexes);

/** Click position (CSS px inside the canvas element) at the middle of image pixel (x, y). */
async function pixelPos(page, canvasId, x, y) {
  const info = await page.evaluate(id => {
    const c = document.getElementById(id), r = c.getBoundingClientRect();
    return { cw: c.width, ch: c.height, bw: r.width, bh: r.height };
  }, canvasId);
  return { x: (x + 0.5) * info.bw / info.cw, y: (y + 0.5) * info.bh / info.ch };
}
const clickPixel = async (page, canvasId, x, y) =>
  page.locator('#' + canvasId).click({ position: await pixelPos(page, canvasId, x, y) });

const swatchTitles = (page, containerId) =>
  page.locator(`#${containerId} > button`).evaluateAll(bs => bs.map(b => b.title));
const chipTexts = (page, id) =>
  page.locator(`#${id} > button`).evaluateAll(bs => bs.map(b => b.textContent.trim()));

function fnv(arr) { let h = 2166136261; for (const b of arr) { h ^= b; h = Math.imul(h, 16777619) >>> 0; } return h; }

/** Red family of fixture A, selected on purpose (the page auto-selects the blue one). */
const RED3 = ['#960000', '#FF6464', '#FF0000'];

const DEMO_TITLES = [
  '#12131A (112 px) — L*:6', '#3F3F5A (27 px) — L*:28', '#646482 (13 px) — L*:43', '#15803D (16 px) — L*:47',
  '#16A34A (16 px) — L*:59', '#8E8EA8 (18 px) — L*:60', '#22C55E (12 px) — L*:70', '#84CC16 (18 px) — L*:75',
  '#B8B8D1 (4 px) — L*:75', '#4ADE80 (11 px) — L*:79', '#A3E635 (18 px) — L*:84', '#ECFCCB (14 px) — L*:97'];
// After the demo: image 1 holds the baked result of the three passes, the selection is the last one.
const THREE_PASS = { sel1: ['#646482'], sel2: ['#881337', '#BE123C', '#FB7185'], hash: 134252238, resultHash: 1811408210 };
const ONE_SEED_BAR = 'linear-gradient(90deg, rgb(64, 0, 128), rgb(128, 0, 255), rgb(192, 128, 255))';

/* ---------------------------------------------------------------- network and start-up */

test.describe('start-up', () => {
  test('the only requests that leave the origin are the CSS framework script and the font stylesheet', async ({ page }) => {
    // Looks wrong for a site that should make no third-party request; pinned as is.
    const ctx = await open(page);
    expect(ctx.external.sort()).toEqual(['script', 'stylesheet']);
    expect(ctx.errors).toEqual([]);
  });

  test('loads the built-in demo: 32x32 sprites, 12 and 17 colours, defaults of every control', async ({ page }) => {
    const ctx = await open(page);
    await expect(page).toHaveTitle('PixelPalette Studio — Recoloriage Intelligent Pixel Art');
    expect(await text(page, 'infoDim1')).toBe('32×32 px');
    expect(await text(page, 'infoDim2')).toBe('32×32 px');
    expect(await text(page, 'infoDimRes')).toBe('32×32 px');
    expect(await page.evaluate(() => ['canvasImg1', 'canvasImg2', 'canvasResult'].map(id => {
      const c = document.getElementById(id); return [c.width, c.height];
    }))).toEqual([[32, 32], [32, 32], [32, 32]]);
    expect(await text(page, 'totalColorsImg1')).toBe('12 couleurs uniques');
    expect(await text(page, 'badgeCount1')).toBe('7');
    expect(await text(page, 'badgeCount2')).toBe('6');
    expect(await text(page, 'lblMappingSummary')).toBe('7 sélectionnée(s) ➔ 7 générée(s)');
    expect(await text(page, 'lblVariationInfo')).toBe('6 choisie(s) ➔ 7 variation(s)');
    expect(await chipTexts(page, 'familyChipsImg1')).toEqual([
      'Vert / Émeraude (7)', 'Bleu / Azur (2)', 'Gris / Métal (2)', 'Contours / Noir (1)']);
    // The dark family is hidden from the image 2 chips as soon as another family exists.
    expect(await chipTexts(page, 'familyChipsImg2')).toEqual([
      'Rouge / Sanguin (3)', 'Or / Ambre (4)', 'Bleu / Azur (2)', 'Violet / Magenta (6)']);
    expect(await selected1(page)).toEqual(['#15803D', '#16A34A', '#22C55E', '#4ADE80', '#84CC16', '#A3E635', '#ECFCCB']);
    expect(await selected2(page)).toEqual(['#4A156B', '#6B1D99', '#8E24C2', '#B52BE0', '#D946EF', '#F075FF']);
    expect(await mappingRows(page)).toEqual([
      { src: '#15803D', dst: '#411E62' }, { src: '#16A34A', dst: '#69229B' }, { src: '#22C55E', dst: '#9C27CE' },
      { src: '#84CC16', dst: '#B22FDA' }, { src: '#4ADE80', dst: '#C439E3' }, { src: '#A3E635', dst: '#D64CE7' },
      { src: '#ECFCCB', dst: '#EF84F0' }]);
    // Whole-image checksums of the three canvases (FNV-1a over the RGBA bytes).
    expect(fnv(await canvasData(page, 'canvasImg1'))).toBe(3274813126);
    expect(fnv(await canvasData(page, 'canvasImg2'))).toBe(625841631);
    expect(fnv(await canvasData(page, 'canvasResult'))).toBe(1814421290);
    expect(await page.locator('#gradientPreviewBar').evaluate(el => el.style.background)).toBe(
      'linear-gradient(90deg, rgb(74, 21, 107) 0%, rgb(107, 29, 153) 20%, rgb(142, 36, 194) 40%, rgb(181, 43, 224) 60%, rgb(217, 70, 239) 80%, rgb(240, 117, 255) 100%)');
    // Controls.
    expect(await page.evaluate(() => ({
      tol: [rngTolerance1.min, rngTolerance1.max, rngTolerance1.value, lblTolerance1.textContent],
      light: [rngLightness.min, rngLightness.max, rngLightness.value, valLightness.textContent],
      sat: [rngSaturation.min, rngSaturation.max, rngSaturation.value, valSaturation.textContent],
      con: [rngContrast.min, rngContrast.max, rngContrast.value, valContrast.textContent],
      hue: [rngHueShift.min, rngHueShift.max, rngHueShift.value, valHueShift.textContent],
      mode: selMappingMode.value,
      modes: [...selMappingMode.options].map(o => o.value),
      blink: chkBlinkSelection.checked,
      undoDisabled: btnUndo.disabled,
      zoomLabels: [zoomLabel1.textContent, zoomLabel2.textContent, zoomLabelRes.textContent],
      accept: [fileInput1.accept, fileInput2.accept],
    }))).toEqual({
      tol: ['0', '45', '0', 'Exact (0)'],
      light: ['-40', '40', '0', '0'],
      sat: ['-50', '50', '0', '0'],
      con: ['40', '180', '100', '100%'],
      hue: ['0', '30', '6', '6°'],
      mode: 'preserve_contrast',
      modes: ['preserve_contrast', 'source_range', 'uniform'],
      blink: false,
      undoDisabled: true,
      zoomLabels: ['Auto', 'Auto', 'Auto'],
      accept: ['image/*', 'image/*'],
    });
    // Auto mode is the active one (class list of the two mode buttons).
    expect(await page.locator('#btnModeAuto2').getAttribute('class')).toContain('bg-fuchsia-600');
    expect(await page.locator('#btnModeManual2').getAttribute('class')).not.toContain('bg-fuchsia-600');
    // The demo has no file name: "original" is disabled and the name falls back to the size.
    await expect(page.locator('#selDownloadName')).toHaveValue('dims');
    expect(await page.locator('#selDownloadName option[value="original"]').evaluate(o => [o.textContent, o.disabled]))
      .toEqual(["Nom d'origine (image 1 chargée depuis un fichier)", true]);
    expect(await toasts(page)).toEqual([]);
    expect(ctx.errors).toEqual([]);
  });

  test('the demo palette is sorted by L* (dark to light) and swatch titles carry hex, count and L*', async ({ page }) => {
    await open(page);
    const titles = await swatchTitles(page, 'paletteContainer1');
    expect(titles).toHaveLength(12);
    const ls = titles.map(t => Number(t.split('L*:')[1]));
    expect([...ls].sort((a, b) => a - b)).toEqual(ls);
    expect(titles).toEqual(DEMO_TITLES);
    // Image 2 swatches are titled with the hex and the toggle hint only.
    const t2 = await swatchTitles(page, 'paletteContainer2');
    expect(t2).toHaveLength(17);
    expect(t2[0]).toMatch(/^#[0-9A-F]{6} — Cliquez pour activer\/désactiver cette couleur source$/);
  });

  test('"Charger démo par défaut" restores the demo after changes and says so', async ({ page }) => {
    await open(page);
    await page.click('#btnDeselectAll1');
    await page.click('#btnLoadDemo');
    expect(await text(page, 'badgeCount1')).toBe('7');
    expect(fnv(await canvasData(page, 'canvasResult'))).toBe(1814421290);
    expect(await lastToast(page)).toBe('Sprites de démonstration rechargés.');
  });
});

/* ---------------------------------------------------------------- colour rules (pure functions of the page) */

test.describe('colour functions', () => {
  test('hex <-> rgb, clamping and upper case', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => [
      rgbToHex(0, 0, 0), rgbToHex(255, 128, 1), rgbToHex(300, -5, 127.5), rgbToHex(10.4, 10.5, 10.6),
      hexToRgb('#0a0B0c'), hexToRgb('FFFFFF'), hexToRgb(' #123456 '),
    ])).toEqual(['#000000', '#FF8001', '#FF0080', '#0A0B0B', { r: 10, g: 11, b: 12 },
      { r: 255, g: 255, b: 255 }, { r: 18, g: 52, b: 86 }]);
  });

  test('hsl conversions: primaries, greys, hue wrap and saturation/lightness clamp', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => ({
      red: rgbToHsl(255, 0, 0), grey: rgbToHsl(128, 128, 128), blue: rgbToHsl(0, 0, 255), black: rgbToHsl(0, 0, 0),
      wrap: hslToRgb(-120, 100, 50), wrap2: hslToRgb(480, 100, 50), clampS: hslToRgb(0, 500, 50), clampL: hslToRgb(0, 50, 500),
      neg: hslToRgb(200, 50, -20),
    }))).toEqual({
      red: { h: 0, s: 100, l: 50 },
      grey: { h: 0, s: 0, l: 50.19607843137255 },
      blue: { h: 240, s: 100, l: 50 },
      black: { h: 0, s: 0, l: 0 },
      wrap: { r: 0, g: 0, b: 255 },
      wrap2: { r: 0, g: 255, b: 0 },
      clampS: { r: 255, g: 0, b: 0 },
      clampL: { r: 255, g: 255, b: 255 },
      neg: { r: 0, g: 0, b: 0 },
    });
  });

  test('Lab conversion: known values, round trip within one unit, out-of-gamut clamp, deltaE', async ({ page }) => {
    await open(page);
    const r = await page.evaluate(() => {
      const w = rgbToLab(255, 255, 255), k = rgbToLab(0, 0, 0), red = rgbToLab(255, 0, 0);
      let worst = 0;
      for (const c of [[10, 200, 30], [255, 0, 0], [0, 0, 255], [128, 128, 128], [200, 50, 220], [1, 2, 3]]) {
        const l = rgbToLab(...c), b = labToRgb(l.L, l.a, l.b);
        worst = Math.max(worst, Math.abs(b.r - c[0]), Math.abs(b.g - c[1]), Math.abs(b.b - c[2]));
      }
      return {
        whiteL: Math.round(w.L * 100) / 100, blackL: k.L, redL: Math.round(red.L * 10) / 10,
        redA: Math.round(red.a * 10) / 10, redB: Math.round(red.b * 10) / 10, worst,
        gamut: labToRgb(50, 120, 120), de: deltaE({ L: 0, a: 0, b: 0 }, { L: 3, a: 4, b: 12 }),
      };
    });
    expect(r).toEqual({ whiteL: 100, blackL: 0, redL: 53.2, redA: 80.1, redB: 67.2, worst: 0, gamut: { r: 255, g: 0, b: 0 }, de: 13 });
  });

  test('family classification: thresholds on lightness, saturation and hue', async ({ page }) => {
    await open(page);
    const id = hex => page.evaluate(h => classifyColorFamily(h).id, hex);
    // l <= 12 is the dark family whatever the hue; #1E0000 has l = 5.9
    expect(await id('#000000')).toBe('dark_outline');
    expect(await id('#FF0000')).toBe('red_sanguine');
    // lightness 12 exactly is dark (<=), just above is not: #3D0000 has l = 11.96, #3E0000 l = 12.16
    expect(await id('#3D0000')).toBe('dark_outline');
    expect(await id('#3E0000')).toBe('red_sanguine');
    // saturation <= 14 is grey: #808080 s=0; s of #8F7070 is 12.2 -> grey, s of #9A6666 is 20 -> red
    expect(await id('#808080')).toBe('neutral_grey');
    expect(await id('#8F7070')).toBe('neutral_grey');
    expect(await id('#9A6666')).toBe('red_sanguine');
    // hue ranges (full saturation, l 50): 340+ and <18 red, 18..68 gold, 68..165 green, 165..255 blue, rest purple
    const byHue = h => page.evaluate(h => {
      const c = hslToRgb(h, 100, 50); return classifyColorFamily(rgbToHex(c.r, c.g, c.b)).id;
    }, h);
    expect(await byHue(0)).toBe('red_sanguine');
    expect(await byHue(10)).toBe('red_sanguine');
    expect(await byHue(30)).toBe('gold_amber');
    expect(await byHue(60)).toBe('gold_amber');
    expect(await byHue(90)).toBe('green_poison');
    expect(await byHue(120)).toBe('green_poison');
    expect(await byHue(180)).toBe('blue_cryo');
    expect(await byHue(240)).toBe('blue_cryo');
    expect(await byHue(270)).toBe('purple_amethyst');
    expect(await byHue(300)).toBe('purple_amethyst');
    expect(await byHue(335)).toBe('purple_amethyst');
    expect(await byHue(350)).toBe('red_sanguine');
    // names, badge colours and order of each family
    expect(await page.evaluate(() => ['#000000', '#808080', '#FF0000', '#FFC000', '#00FF00', '#0000FF', '#8000FF'].map(h => {
      const f = classifyColorFamily(h); return [f.name, f.badge, f.order];
    }))).toEqual([
      ['Contours / Noir', '#1e293b', 99], ['Gris / Métal', '#94a3b8', 90], ['Rouge / Sanguin', '#ef4444', 1],
      ['Or / Ambre', '#f59e0b', 2], ['Vert / Émeraude', '#22c55e', 3], ['Bleu / Azur', '#3b82f6', 4], ['Violet / Magenta', '#d946ef', 5]]);
  });
});

/* ---------------------------------------------------------------- import */

test.describe('import', () => {
  test('image 1: native size kept, palette extracted, alpha below 16 ignored, name and toast', async ({ page }) => {
    const ctx = await open(page);
    await loadImg1(page);
    expect(await page.evaluate(() => [canvasImg1.width, canvasImg1.height])).toEqual([5, 2]);
    expect(await text(page, 'infoDim1')).toBe('5×2 px');
    expect(await text(page, 'infoDimRes')).toBe('5×2 px');
    // #FF0000 counts once: the alpha 15 pixel is not part of the palette, the alpha 16 one is.
    expect(await text(page, 'totalColorsImg1')).toBe('5 couleurs uniques');
    expect(await swatchTitles(page, 'paletteContainer1')).toEqual([
      '#3C0000 (1 px) — L*:9', '#960000 (1 px) — L*:31', '#0000FF (4 px) — L*:32', '#FF0000 (1 px) — L*:53', '#FF6464 (1 px) — L*:63']);
    expect(await chipTexts(page, 'familyChipsImg1')).toEqual(['Rouge / Sanguin (3)', 'Bleu / Azur (1)', 'Contours / Noir (1)']);
    // The family with the most PIXELS (blue: 4) wins over the one with most colours (red: 3).
    expect(await selected1(page)).toEqual(['#0000FF']);
    expect(await lastToast(page)).toBe('Image 1 importée (5×2 px — 5 couleurs)');
    // "Original name" becomes selectable, with the extension turned into .png.
    await expect(page.locator('#selDownloadName')).toHaveValue('original');
    expect(await page.locator('#selDownloadName option[value="original"]').evaluate(o => [o.textContent, o.disabled]))
      .toEqual(["Nom d'origine (blade.png)", false]);
    expect(ctx.errors).toEqual([]);
  });

  test('image 1: pixels are not altered by loading (exact bytes, transparent pixel kept)', async ({ page }) => {
    await open(page);
    await loadImg1(page);
    await page.click('#btnDeselectAll1');
    expect(await canvasData(page, 'canvasResult')).toEqual(A.flat());
  });

  test('image 2: palette, mode back to auto, purple ramp preferred', async ({ page }) => {
    await open(page);
    await page.click('#btnModeManual2');
    await loadImg2(page);
    expect(await text(page, 'infoDim2')).toBe('3×1 px');
    expect(await selected2(page)).toEqual(['#400080', '#8000FF', '#D0A0FF']);
    expect(await chipTexts(page, 'familyChipsImg2')).toEqual(['Violet / Magenta (3)']);
    expect(await page.locator('#btnModeAuto2').getAttribute('class')).toContain('bg-fuchsia-600');
    expect(await lastToast(page)).toBe('Image 2 importée (3×1 px — 3 couleurs)');
    // Loading image 2 does not touch image 1 nor the file name.
    expect(await text(page, 'infoDim1')).toBe('32×32 px');
  });

  test('image 2 without purple: biggest non-grey family wins, then grey, dark never auto-picked', async ({ page }) => {
    await open(page);
    // green x1, gold x2 (first of the ties would be green), grey x3
    await loadImg2(page, 'o.png', [[0, 255, 0, 255], [255, 192, 0, 255], [255, 160, 0, 255], [128, 128, 128, 255], [100, 100, 100, 255], [200, 200, 200, 255]], 6, 1);
    expect(await selected2(page)).toEqual(['#FFA000', '#FFC000']);
    // only grey and dark: grey is taken as last resort
    await loadImg2(page, 'g.png', [[128, 128, 128, 255], [100, 100, 100, 255], [0, 0, 0, 255]], 3, 1);
    expect(await selected2(page)).toEqual(['#646464', '#808080']);
    // only dark: nothing is selected and the chips list keeps the dark family (it is the only one)
    await loadImg2(page, 'd.png', [[0, 0, 0, 255], [10, 10, 10, 255]], 2, 1);
    expect(await selected2(page)).toEqual([]);
    expect(await chipTexts(page, 'familyChipsImg2')).toEqual(['Contours / Noir (2)']);
    expect(await text(page, 'lblVariationInfo')).toBe('Auto (Rampe dominante)');
  });

  test('image 1 with only dark colours selects nothing', async ({ page }) => {
    await open(page);
    await loadImg1(page, 'dark.png', [[0, 0, 0, 255], [10, 10, 10, 255]], 2, 1);
    expect(await selected1(page)).toEqual([]);
    expect(await text(page, 'lblMappingSummary')).toBe('0 sélectionnée(s) ➔ 0 générée(s)');
    expect(await text(page, 'mappingListContainer')).toBe("Sélectionnez des couleurs sur l'Image 1 pour générer les variations.");
  });

  test('file names: extension replaced by .png, kept dots, no extension, upper case', async ({ page }) => {
    await open(page);
    const opt = () => page.locator('#selDownloadName option[value="original"]').textContent();
    await loadImg1(page, 'a.b.jpg'); expect(await opt()).toBe("Nom d'origine (a.b.png)");
    await loadImg1(page, 'noext'); expect(await opt()).toBe("Nom d'origine (noext.png)");
    await loadImg1(page, 'X.PNG'); expect(await opt()).toBe("Nom d'origine (X.png)");
  });

  test('refusals: not an image, undecodable image, too large; state stays unchanged', async ({ page }) => {
    await open(page);
    const before = fnv(await canvasData(page, 'canvasResult'));
    await page.setInputFiles('#fileInput1', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect.poll(() => lastToast(page)).toBe('Veuillez sélectionner un fichier image valide (PNG, JPG, WebP, GIF).');
    await page.setInputFiles('#fileInput2', { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not a png at all') });
    await expect.poll(() => lastToast(page)).toBe('Impossible de décoder cette image.');
    // 4097 x 4096 = 16 781 312 px > 16 777 216 (4096 x 4096)
    const big = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 4097; c.height = 4096;
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.setInputFiles('#fileInput1', { name: 'big.png', mimeType: 'image/png', buffer: Buffer.from(big, 'base64') });
    await expect.poll(() => lastToast(page)).toBe('Image trop grande ou sans dimensions (4097×4096 px, max 4096×4096 px).');
    expect(await text(page, 'infoDim1')).toBe('32×32 px');
    expect(fnv(await canvasData(page, 'canvasResult'))).toBe(before);
    // warn toasts use the amber style
    expect(await page.locator('#toastContainer > div').first().getAttribute('class')).toContain('amber');
  });

  test('a new image 1 clears history, zoom and manual colours', async ({ page }) => {
    await open(page);
    await page.click('#btnApplyStep');
    await page.click('#zoomIn1');
    expect(await page.locator('#btnUndo').isDisabled()).toBe(false);
    await loadImg1(page);
    expect(await page.locator('#btnUndo').isDisabled()).toBe(true);
    expect(await text(page, 'zoomLabel1')).toBe('Auto');
    expect(await text(page, 'zoomLabelRes')).toBe('Auto');
  });

  test('drag and drop on each zone loads that slot; dragover marks the zone', async ({ page }) => {
    await open(page);
    const b64 = (await png(page, 5, 2, A)).toString('base64');
    const dropOn = (zone) => page.evaluate(([zone, b64]) => {
      const bin = atob(b64), bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
      const el = document.getElementById(zone);
      el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      const during = el.classList.contains('border-purple-400');
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      return [during, el.classList.contains('border-purple-400')];
    }, [zone, b64]);
    expect(await dropOn('dropZone1')).toEqual([true, false]);
    await expect(page.locator('#infoDim1')).toHaveText('5×2 px');
    expect(await dropOn('dropZone2')).toEqual([true, false]);
    await expect(page.locator('#infoDim2')).toHaveText('5×2 px');
    // dragleave removes the mark
    expect(await page.evaluate(() => {
      const el = document.getElementById('dropZone1');
      el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new DragEvent('dragleave', { bubbles: true, cancelable: true }));
      return el.classList.contains('border-purple-400');
    })).toBe(false);
  });

  test('pasting an image loads image 1 (never image 2); pasting text does nothing', async ({ page }) => {
    await open(page);
    const b64 = (await png(page, 5, 2, A)).toString('base64');
    await page.evaluate(() => window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: (() => { const d = new DataTransfer(); d.setData('text/plain', 'x'); return d; })() })));
    expect(await text(page, 'infoDim1')).toBe('32×32 px');
    await page.evaluate(b64 => {
      const bytes = Uint8Array.from(atob(b64), ch => ch.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt }));
    }, b64);
    await expect(page.locator('#infoDim1')).toHaveText('5×2 px');
    expect(await text(page, 'infoDim2')).toBe('32×32 px');
  });

  test('the import buttons open the matching hidden file input', async ({ page }) => {
    await open(page);
    for (const [btn, input] of [['btnTriggerFile1', 'fileInput1'], ['btnTriggerFile2', 'fileInput2']]) {
      const chooser = page.waitForEvent('filechooser');
      await page.click('#' + btn);
      const fc = await chooser;
      expect(await fc.element().getAttribute('id')).toBe(input);
    }
  });
});

/* ---------------------------------------------------------------- selection */

test.describe('selection on image 1', () => {
  test.beforeEach(async ({ page }) => { await open(page); await loadImg1(page); await loadImg2(page); });

  test('swatch click toggles one colour; family chip toggles the whole family', async ({ page }) => {
    await page.locator('#paletteContainer1 > button[title^="#960000"]').click();
    expect(await selected1(page)).toEqual(['#0000FF', '#960000']);
    expect(await text(page, 'badgeCount1')).toBe('2');
    await page.locator('#paletteContainer1 > button[title^="#960000"]').click();
    expect(await selected1(page)).toEqual(['#0000FF']);
    // red chip: not all selected -> select all three
    await page.locator('#familyChipsImg1 > button', { hasText: 'Rouge' }).click();
    expect(await selected1(page)).toEqual(['#0000FF', '#960000', '#FF0000', '#FF6464']);
    // again: all selected -> unselect the family only
    await page.locator('#familyChipsImg1 > button', { hasText: 'Rouge' }).click();
    expect(await selected1(page)).toEqual(['#0000FF']);
  });

  test('select all, invert, deselect all', async ({ page }) => {
    await page.click('#btnSelectAll1');
    expect(await selected1(page)).toEqual(['#0000FF', '#3C0000', '#960000', '#FF0000', '#FF6464']);
    await page.click('#btnDeselectAll1');
    expect(await selected1(page)).toEqual([]);
    expect(await text(page, 'lblMappingSummary')).toBe('0 sélectionnée(s) ➔ 0 générée(s)');
    await page.click('#btnInvert1');
    expect(await selected1(page)).toEqual(['#0000FF', '#3C0000', '#960000', '#FF0000', '#FF6464']);
    await setSel1(page, ['#0000FF', '#960000']);
    await page.click('#btnInvert1');
    expect(await selected1(page)).toEqual(['#3C0000', '#FF0000', '#FF6464']);
  });

  test('click on the canvas toggles the colour under the pointer; transparent pixels do nothing', async ({ page }) => {
    await clickPixel(page, 'canvasImg1', 1, 0); // #960000
    expect(await selected1(page)).toEqual(['#0000FF', '#960000']);
    await clickPixel(page, 'canvasImg1', 1, 0);
    expect(await selected1(page)).toEqual(['#0000FF']);
    await clickPixel(page, 'canvasImg1', 3, 0); // transparent
    expect(await selected1(page)).toEqual(['#0000FF']);
    // alpha 15 pixel: ignored for the pipette as well
    await clickPixel(page, 'canvasImg1', 2, 1);
    expect(await selected1(page)).toEqual(['#0000FF']);
    // alpha 16 pixel: picked
    await clickPixel(page, 'canvasImg1', 3, 1);
    expect(await selected1(page)).toEqual(['#0000FF', '#FF0000']);
  });

  test('tolerance slider: label text and delta-E neighbourhood selected by a click', async ({ page }) => {
    await page.locator('#rngTolerance1').fill('20');
    expect(await text(page, 'lblTolerance1')).toBe('ΔE ≤ 20');
    await page.locator('#rngTolerance1').fill('0');
    expect(await text(page, 'lblTolerance1')).toBe('Exact (0)');
    const de = await page.evaluate(() => {
      const p = state.palette1, d = (a, b) => Math.round(deltaE(p.get(a).lab, p.get(b).lab) * 10) / 10;
      return { redToLight: d('#FF0000', '#FF6464'), redToDark: d('#FF0000', '#960000'), darkToDeep: d('#960000', '#3C0000'), blueToRed: d('#0000FF', '#FF0000') };
    });
    expect(de).toEqual({ redToLight: 42.8, redToDark: 41.5, darkToDeep: 45.5, blueToRed: 176.3 });
    await page.click('#btnDeselectAll1');
    // click on #FF0000 (pixel 3,1): #960000 is at 41.5, #FF6464 at 42.8
    await page.locator('#rngTolerance1').fill('41');
    await clickPixel(page, 'canvasImg1', 3, 1);
    expect(await selected1(page)).toEqual(['#FF0000']);
    await clickPixel(page, 'canvasImg1', 3, 1);
    await page.locator('#rngTolerance1').fill('42');
    await clickPixel(page, 'canvasImg1', 3, 1);
    expect(await selected1(page)).toEqual(['#960000', '#FF0000']);
    // clicking a selected colour unselects its whole neighbourhood again
    await clickPixel(page, 'canvasImg1', 3, 1);
    expect(await selected1(page)).toEqual([]);
    await page.locator('#rngTolerance1').fill('43');
    await clickPixel(page, 'canvasImg1', 3, 1);
    expect(await selected1(page)).toEqual(['#960000', '#FF0000', '#FF6464']);
    await page.click('#btnDeselectAll1');
    await page.locator('#rngTolerance1').fill('45');
    await clickPixel(page, 'canvasImg1', 1, 0); // #960000: #3C0000 is at 45.5 (> 45), #FF0000 at 41.5
    expect(await selected1(page)).toEqual(['#960000', '#FF0000', '#FF6464']);
    expect(await page.evaluate(() => Math.round(deltaE(state.palette1.get('#960000').lab, state.palette1.get('#FF6464').lab) * 10) / 10)).toBeLessThanOrEqual(45);
  });

  test('hover badge shows the hex under the pointer and hides on transparent pixels and on leave', async ({ page }) => {
    const badge = page.locator('#hoverBadge1');
    expect(await badge.getAttribute('class')).toContain('hidden');
    await page.locator('#canvasImg1').hover({ position: await pixelPos(page, 'canvasImg1', 2, 0) });
    expect(await badge.getAttribute('class')).toContain('inline-flex');
    expect(await badge.getAttribute('class')).not.toContain('hidden');
    expect(await text(page, 'hoverHex1')).toBe('#FF6464');
    expect(await page.locator('#hoverBox1').evaluate(el => el.style.backgroundColor)).toBe('rgb(255, 100, 100)');
    await page.locator('#canvasImg1').hover({ position: await pixelPos(page, 'canvasImg1', 3, 0) });
    expect(await badge.getAttribute('class')).toContain('hidden');
    await page.locator('#canvasImg1').hover({ position: await pixelPos(page, 'canvasImg1', 0, 0) });
    expect(await text(page, 'hoverHex1')).toBe('#3C0000');
    await page.mouse.move(0, 0);
    expect(await badge.getAttribute('class')).toContain('hidden');
  });

  test('selecting changes the result: only selected colours are recoloured, alpha untouched', async ({ page }) => {
    await setSel1(page, ['#960000']);
    // preserve_contrast, one source colour, three purple seeds: #960000 -> #5F00BD only when seeds are 2
    const res = await canvasData(page, 'canvasResult');
    const rows = await mappingRows(page);
    expect(rows).toHaveLength(1);
    const dst = rgb(rows[0].dst);
    expect(res.slice(4, 8)).toEqual([...dst, 255]);
    // every other pixel is byte-identical to the source
    expect(res.slice(0, 4)).toEqual(A[0]);
    expect(res.slice(8)).toEqual(A.flat().slice(8));
  });
});

/* ---------------------------------------------------------------- mapping rules */

test.describe('colour mapping (ramp of image 2 -> colours of image 1)', () => {
  test.beforeEach(async ({ page }) => { await open(page); await loadImg1(page); await loadImg2(page); });

  test('default: single blue source colour gets the middle of the ramp (position 0.5)', async ({ page }) => {
    expect(await mappingRows(page)).toEqual([{ src: '#0000FF', dst: '#9020FF' }]);
    expect(await canvasData(page, 'canvasResult')).toEqual([
      60, 0, 0, 255, 150, 0, 0, 255, 255, 100, 100, 255, 0, 0, 0, 0, 144, 32, 255, 255,
      144, 32, 255, 255, 144, 32, 255, 255, 255, 0, 0, 15, 255, 0, 0, 16, 144, 32, 255, 255]);
    expect(await text(page, 'lblVariationInfo')).toBe('3 choisie(s) ➔ 1 variation(s)');
  });

  test('three modes on three red source colours', async ({ page }) => {
    await setSel1(page, RED3);
    expect(await mappingRows(page)).toEqual([
      { src: '#960000', dst: '#360E72' }, { src: '#FF0000', dst: '#B162FC' }, { src: '#FF6464', dst: '#D7AAF5' }]);
    // exact bytes of the result held by the page (the canvas read-back is lossy at alpha 16)
    expect(await resultBytes(page)).toEqual([
      60, 0, 0, 255, 54, 14, 114, 255, 215, 170, 245, 255, 0, 0, 0, 0, 0, 0, 255, 255,
      0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 15, 177, 98, 252, 16, 0, 0, 255, 255]);
    await page.selectOption('#selMappingMode', 'source_range');
    expect(await mappingRows(page)).toEqual([
      { src: '#960000', dst: '#360E72' }, { src: '#FF0000', dst: '#AD59FC' }, { src: '#FF6464', dst: '#D7AAF5' }]);
    await page.selectOption('#selMappingMode', 'uniform');
    // uniform: colours spread by rank, so the middle one lands on the middle seed exactly
    expect(await mappingRows(page)).toEqual([
      { src: '#960000', dst: '#360E72' }, { src: '#FF0000', dst: '#8000FF' }, { src: '#FF6464', dst: '#D7AAF5' }]);
    await page.selectOption('#selMappingMode', 'preserve_contrast');
    expect(await mappingRows(page)).toEqual([
      { src: '#960000', dst: '#360E72' }, { src: '#FF0000', dst: '#B162FC' }, { src: '#FF6464', dst: '#D7AAF5' }]);
  });

  test('the mapping table is sorted by source L* and the summary counts match', async ({ page }) => {
    await setSel1(page, ['#FF6464', '#3C0000', '#960000']);
    expect((await mappingRows(page)).map(r => r.src)).toEqual(['#3C0000', '#960000', '#FF6464']);
    expect(await text(page, 'lblMappingSummary')).toBe('3 sélectionnée(s) ➔ 3 générée(s)');
  });

  test('invert gradient reverses the ramp; reset un-inverts', async ({ page }) => {
    await setSel1(page, RED3);
    await page.click('#btnInvertGradient');
    expect(await mappingRows(page)).toEqual([
      { src: '#960000', dst: '#C8AAF5' }, { src: '#FF0000', dst: '#7C04E0' }, { src: '#FF6464', dst: '#4A0E72' }]);
    await page.click('#btnResetSliders');
    expect((await mappingRows(page))[0].dst).toBe('#360E72');
  });

  test('sliders: lightness, saturation, contrast, hue shift change the result; labels follow', async ({ page }) => {
    await setSel1(page, RED3);
    const dsts = async () => (await mappingRows(page)).map(r => r.dst);
    const set = async (id, v) => { await page.click('#btnResetSliders'); await page.locator('#' + id).fill(v); };

    await set('rngLightness', '20');
    expect(await text(page, 'valLightness')).toBe('+20');
    expect(await dsts()).toEqual(['#651AD6', '#CB97FD', '#EEDBFB']);
    await set('rngLightness', '-40');
    expect(await text(page, 'valLightness')).toBe('-40');
    expect(await dsts()).toEqual(['#250A4E', '#4D0393', '#7616B4']);
    await set('rngSaturation', '30');
    expect(await text(page, 'valSaturation')).toBe('+30');
    expect(await dsts()).toEqual(['#330080', '#B15FFF', '#D9A0FF']);
    await set('rngSaturation', '-50');
    expect(await text(page, 'valSaturation')).toBe('-50');
    expect(await dsts()).toEqual(['#3C2E52', '#B08AD4', '#D2C2DD']);
    await set('rngContrast', '180');
    expect(await text(page, 'valContrast')).toBe('180%');
    expect(await dsts()).toEqual(['#250A4E', '#BD79FD', '#F1E1FB']);
    await set('rngContrast', '40');
    expect(await text(page, 'valContrast')).toBe('40%');
    expect(await dsts()).toEqual(['#5D18C5', '#A345FC', '#B25AEB']);
    await set('rngHueShift', '30');
    expect(await text(page, 'valHueShift')).toBe('30°');
    expect(await dsts()).toEqual(['#0E0E72', '#CA62FC', '#F5AAF4']);
    await set('rngHueShift', '0');
    expect(await text(page, 'valHueShift')).toBe('0°');
    expect(await dsts()).toEqual(['#400E72', '#AB62FC', '#D0AAF5']);
  });

  test('"Réinit." restores every slider, its label and the invert flag', async ({ page }) => {
    await setSel1(page, RED3);
    await page.locator('#rngLightness').fill('10');
    await page.locator('#rngSaturation').fill('-10');
    await page.locator('#rngContrast').fill('150');
    await page.locator('#rngHueShift').fill('20');
    await page.click('#btnInvertGradient');
    await page.click('#btnResetSliders');
    expect(await page.evaluate(() => [rngLightness.value, rngSaturation.value, rngContrast.value, rngHueShift.value,
      valLightness.textContent, valSaturation.textContent, valContrast.textContent, valHueShift.textContent, state.invertGradient]))
      .toEqual(['0', '0', '100', '6', '0', '0', '100%', '6°', false]);
    expect((await mappingRows(page)).map(r => r.dst)).toEqual(['#360E72', '#B162FC', '#D7AAF5']);
  });

  test('values outside the range are clamped by the control itself', async ({ page }) => {
    await page.locator('#rngLightness').fill('999');
    expect(await text(page, 'valLightness')).toBe('+40');
    await page.locator('#rngContrast').fill('-5');
    expect(await text(page, 'valContrast')).toBe('40%');
  });

  test('one chosen colour on image 2 rebuilds the relief from the source lightness', async ({ page }) => {
    await setSel1(page, RED3);
    await setSel2(page, ['#8000FF']);
    expect((await mappingRows(page)).map(r => r.dst)).toEqual(['#5817B9', '#9B2AFB', '#B25BEB']);
    expect(await text(page, 'lblVariationInfo')).toBe('1 choisie(s) ➔ 3 variation(s)');
    // gradient bar of a single colour: darker and lighter stops of the same hue
    expect(await page.locator('#gradientPreviewBar').evaluate(el => el.style.background)).toBe(ONE_SEED_BAR);
  });

  test('two chosen colours, one source colour, and no chosen colour', async ({ page }) => {
    await setSel1(page, RED3);
    await setSel2(page, ['#8000FF', '#400080']);
    expect((await mappingRows(page)).map(r => r.dst)).toEqual(['#350E70', '#7604D7', '#9722E4']);
    await setSel1(page, ['#960000']);
    expect((await mappingRows(page)).map(r => r.dst)).toEqual(['#5F00BD']);
    // none chosen on image 2: the vibrant colours of image 2 are used as the ramp
    await setSel2(page, []);
    expect((await mappingRows(page)).map(r => r.dst)).toEqual(['#9020FF']);
    expect(await text(page, 'lblVariationInfo')).toBe('Auto (Rampe dominante)');
    expect(await page.locator('#gradientPreviewBar').evaluate(el => el.style.background)).toBe(
      'linear-gradient(90deg, rgb(64, 0, 128) 0%, rgb(128, 0, 255) 50%, rgb(208, 160, 255) 100%)');
  });

  test('nothing selected on image 1: result equals the source, empty message', async ({ page }) => {
    await page.click('#btnDeselectAll1');
    expect(await canvasData(page, 'canvasResult')).toEqual(A.flat());
    expect(await text(page, 'mappingListContainer')).toBe("Sélectionnez des couleurs sur l'Image 1 pour générer les variations.");
    expect(await text(page, 'lblMappingSummary')).toBe('0 sélectionnée(s) ➔ 0 générée(s)');
  });

  test('image 2 emptied of colours: no ramp, no mapping', async ({ page }) => {
    await page.evaluate(() => { state.palette2 = new Map(); state.selectedHex2 = new Set(); renderPalette2UI(); updateResultAndUI(); });
    expect(await text(page, 'lblMappingSummary')).toBe('1 sélectionnée(s) ➔ 0 générée(s)');
    expect(await page.locator('#gradientPreviewBar').evaluate(el => el.style.background)).toContain('rgb(15, 23, 42)');
  });

  test('a manual colour on the mapping table overrides one entry; any other control clears it', async ({ page }) => {
    await setSel1(page, RED3);
    const input = page.locator('#mappingListContainer input[type="color"]').nth(1); // #FF0000
    await input.evaluate(el => { el.value = '#00ff00'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(await mappingRows(page)).toEqual([
      { src: '#960000', dst: '#360E72' }, { src: '#FF0000', dst: '#00FF00' }, { src: '#FF6464', dst: '#D7AAF5' }]);
    expect(await canvasData(page, 'canvasResult').then(d => d.slice(24, 28))).toEqual([0, 0, 255, 255]); // blue pixels untouched
    expect(await canvasData(page, 'canvasResult').then(d => d.slice(32, 36))).toEqual([0, 255, 0, 16]);
    await page.locator('#rngLightness').fill('1');
    await page.locator('#rngLightness').fill('0');
    expect((await mappingRows(page)).map(r => r.dst)).toEqual(['#360E72', '#B162FC', '#D7AAF5']);
  });

  test('hold-to-compare shows the source while pressed and the result on release', async ({ page }) => {
    await setSel1(page, RED3);
    const btn = page.locator('#btnHoldCompare');
    await btn.dispatchEvent('mousedown');
    expect(await canvasData(page, 'canvasResult')).toEqual(A.flat());
    await btn.dispatchEvent('mouseup');
    expect((await canvasData(page, 'canvasResult')).slice(4, 8)).toEqual([54, 14, 114, 255]);
    await btn.dispatchEvent('mousedown');
    await btn.dispatchEvent('mouseleave');
    expect((await canvasData(page, 'canvasResult')).slice(4, 8)).toEqual([54, 14, 114, 255]);
    await btn.dispatchEvent('touchstart');
    expect(await canvasData(page, 'canvasResult')).toEqual(A.flat());
    await btn.dispatchEvent('touchend');
    expect((await canvasData(page, 'canvasResult')).slice(4, 8)).toEqual([54, 14, 114, 255]);
    await btn.dispatchEvent('touchstart');
    await btn.dispatchEvent('touchcancel');
    expect((await canvasData(page, 'canvasResult')).slice(4, 8)).toEqual([54, 14, 114, 255]);
  });
});

/* ---------------------------------------------------------------- image 2 selection */

test.describe('selection on image 2', () => {
  test.beforeEach(async ({ page }) => { await open(page); await loadImg1(page); await loadImg2(page); });

  test('swatch click and canvas click switch to manual mode and toggle one colour', async ({ page }) => {
    await page.locator('#paletteContainer2 > button[title^="#8000FF"]').click();
    expect(await selected2(page)).toEqual(['#400080', '#D0A0FF']);
    expect(await page.locator('#btnModeManual2').getAttribute('class')).toContain('bg-fuchsia-600');
    await clickPixel(page, 'canvasImg2', 1, 0);
    expect(await selected2(page)).toEqual(['#400080', '#8000FF', '#D0A0FF']);
    expect(await text(page, 'badgeCount2')).toBe('3');
  });

  test('a family chip replaces the selection by that family; the dark family chip is hidden', async ({ page }) => {
    await loadImg2(page, 'mix.png', [[0, 255, 0, 255], [255, 192, 0, 255], [255, 160, 0, 255], [0, 0, 0, 255], [128, 0, 255, 255]], 5, 1);
    expect(await chipTexts(page, 'familyChipsImg2')).toEqual(['Or / Ambre (2)', 'Vert / Émeraude (1)', 'Violet / Magenta (1)']);
    expect(await selected2(page)).toEqual(['#8000FF']);
    await page.locator('#familyChipsImg2 > button', { hasText: 'Or' }).click();
    expect(await selected2(page)).toEqual(['#FFA000', '#FFC000']);
  });

  test('mode buttons: manual keeps the selection and toasts; auto re-picks the ramp', async ({ page }) => {
    await page.click('#btnModeManual2');
    expect(await lastToast(page)).toBe("Mode Pipette Manuelle : cliquez sur les couleurs souhaitées sur l'Image 2.");
    expect(await selected2(page)).toEqual(['#400080', '#8000FF', '#D0A0FF']);
    await page.click('#btnClearImg2');
    expect(await selected2(page)).toEqual([]);
    expect(await page.locator('#btnModeManual2').getAttribute('class')).toContain('bg-fuchsia-600');
    await page.click('#btnModeAuto2');
    expect(await selected2(page)).toEqual(['#400080', '#8000FF', '#D0A0FF']);
    expect(await page.locator('#btnModeAuto2').getAttribute('class')).toContain('bg-fuchsia-600');
  });

  test('"+ Couleur" adds a colour to the palette, selected, in manual mode; adding twice does not duplicate', async ({ page }) => {
    const add = hex => page.locator('#inputCustomColor2').evaluate((el, h) => { el.value = h; el.dispatchEvent(new Event('change', { bubbles: true })); }, hex);
    expect(await page.locator('#inputCustomColor2').inputValue()).toBe('#d946ef');
    await add('#00ff80');
    expect(await selected2(page)).toEqual(['#00FF80', '#400080', '#8000FF', '#D0A0FF']);
    expect(await text(page, 'badgeCount2')).toBe('4');
    expect(await page.locator('#paletteContainer2 > button').count()).toBe(4);
    await add('#00ff80');
    expect(await page.locator('#paletteContainer2 > button').count()).toBe(4);
    // a colour added by hand is reported with a count of 1 and classified like any other
    expect(await chipTexts(page, 'familyChipsImg2')).toEqual(['Vert / Émeraude (1)', 'Violet / Magenta (3)']);
  });
});

/* ---------------------------------------------------------------- history */

test.describe('apply, undo, reset', () => {
  test.beforeEach(async ({ page }) => { await open(page); await loadImg1(page); await loadImg2(page); });

  test('apply with nothing selected is refused with a warning', async ({ page }) => {
    await page.click('#btnDeselectAll1');
    await page.click('#btnApplyStep');
    expect(await lastToast(page)).toBe("Sélectionnez d'abord des couleurs à remplacer sur l'Image 1.");
    expect(await page.locator('#btnUndo').isDisabled()).toBe(true);
  });

  test('apply bakes the result into image 1, clears the selection, enables undo; undo and reset restore', async ({ page }) => {
    await setSel1(page, RED3);
    const baked = await canvasData(page, 'canvasResult');
    await page.click('#btnApplyStep');
    expect(await lastToast(page)).toBe('Modifications appliquées ! Sélectionnez d\'autres couleurs sur l\'Image 1 pour continuer.');
    expect(await selected1(page)).toEqual([]);
    expect(await canvasData(page, 'canvasImg1')).toEqual(baked);
    expect(await page.locator('#btnUndo').isDisabled()).toBe(false);
    // the new palette comes from the baked pixels (#0000FF stays, three purples appear, dark stays)
    expect(await text(page, 'totalColorsImg1')).toBe('5 couleurs uniques');
    // a second apply stacks
    await page.click('#btnSelectAll1');
    await page.click('#btnApplyStep');
    expect(await page.evaluate(() => state.historyStack.length)).toBe(2);
    // undo goes back one step at a time, selection cleared
    await page.click('#btnUndo');
    expect(await lastToast(page)).toBe('Étape précédente restaurée.');
    expect(await canvasData(page, 'canvasImg1')).toEqual(baked);
    expect(await page.locator('#btnUndo').isDisabled()).toBe(false);
    await page.click('#btnUndo');
    expect(await canvasData(page, 'canvasImg1')).toEqual(A.flat());
    expect(await page.locator('#btnUndo').isDisabled()).toBe(true);
    expect(await selected1(page)).toEqual([]);
    // reset: back to the original, auto selection again, history cleared
    await setSel1(page, RED3);
    await page.click('#btnApplyStep');
    await page.click('#btnResetImg1');
    expect(await lastToast(page)).toBe("Image 1 réinitialisée à l'original.");
    expect(await canvasData(page, 'canvasImg1')).toEqual(A.flat());
    expect(await selected1(page)).toEqual(['#0000FF']);
    expect(await page.locator('#btnUndo').isDisabled()).toBe(true);
  });

  test('there is no keyboard shortcut: Ctrl+Z does not undo', async ({ page }) => {
    await setSel1(page, RED3);
    await page.click('#btnApplyStep');
    await page.keyboard.press('Control+z');
    expect(await page.evaluate(() => state.historyStack.length)).toBe(1);
  });
});

/* ---------------------------------------------------------------- download */

test.describe('download', () => {
  async function download(page) {
    const waiting = page.waitForEvent('download');
    await page.click('#btnDownloadPng');
    const dl = await waiting;
    const stream = await dl.createReadStream();
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    return { name: dl.suggestedFilename(), bytes: Buffer.concat(chunks) };
  }

  test('original name option: file name of image 1 as .png, exact pixels, native size, toast', async ({ page }) => {
    await open(page);
    await loadImg1(page, 'blade.jpeg');
    await loadImg2(page);
    await setSel1(page, RED3);
    const { name, bytes } = await download(page);
    expect(name).toBe('blade.png');
    expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const img = await decodePng(page, bytes);
    expect([img.w, img.h]).toEqual([5, 2]);
    expect(img.data).toEqual(await canvasData(page, 'canvasResult'));
    expect(img.data.slice(4, 8)).toEqual([54, 14, 114, 255]);
    expect(await lastToast(page)).toBe('PNG exporté en 5×2 px : blade.png');
  });

  test('size option: pixelpalette_<W>x<H>.png', async ({ page }) => {
    await open(page);
    await loadImg1(page, 'blade.png');
    await page.selectOption('#selDownloadName', 'dims');
    expect((await download(page)).name).toBe('pixelpalette_5x2.png');
  });

  test('demo (no file name): 32x32, name by size, result bytes', async ({ page }) => {
    await open(page);
    const { name, bytes } = await download(page);
    expect(name).toBe('pixelpalette_32x32.png');
    const img = await decodePng(page, bytes);
    expect([img.w, img.h]).toEqual([32, 32]);
    expect(fnv(img.data)).toBe(1814421290);
  });

  test('while "before" is held, the export is the unmodified image (state of the result at that moment)', async ({ page }) => {
    await open(page);
    await page.evaluate(() => { state.isComparingBefore = true; updateResultAndUI(); });
    const { bytes } = await download(page);
    expect(fnv((await decodePng(page, bytes)).data)).toBe(3274813126);
  });
});

/* ---------------------------------------------------------------- zoom */

test.describe('zoom', () => {
  const size = (page, id) => page.evaluate(id => {
    const c = document.getElementById(id);
    return [c.style.width, c.style.height, c.width, c.height];
  }, id);

  test('auto zoom: largest whole multiple that fits; canvas resolution never changes', async ({ page }) => {
    await open(page);
    await loadImg1(page);
    const [w, h, cw, ch] = await size(page, 'canvasImg1');
    expect([cw, ch]).toEqual([5, 2]);
    const scale = parseInt(w, 10) / 5;
    expect(Number.isInteger(scale)).toBe(true);
    expect(parseInt(h, 10)).toBe(scale * 2);
  });

  test('buttons: 1:1, +, -, Auto on each panel, labels and clamping', async ({ page }) => {
    await open(page);
    await loadImg1(page);
    await page.click('#zoom1x1');
    expect(await text(page, 'zoomLabel1')).toBe('1x');
    expect(await size(page, 'canvasImg1')).toEqual(['5px', '2px', 5, 2]);
    await page.click('#zoomIn1');
    expect(await text(page, 'zoomLabel1')).toBe('1.5x');
    expect(await size(page, 'canvasImg1')).toEqual(['8px', '3px', 5, 2]);
    await page.click('#zoomIn1'); // 1.5 < 2 -> 2.0
    expect(await text(page, 'zoomLabel1')).toBe('2x');
    await page.click('#zoomIn1'); // 2 -> 4
    expect(await text(page, 'zoomLabel1')).toBe('4x');
    for (let i = 0; i < 20; i++) await page.click('#zoomIn1');
    expect(await text(page, 'zoomLabel1')).toBe('32x'); // capped
    await page.click('#zoom1x1');
    await page.click('#zoomOut1');
    expect(await text(page, 'zoomLabel1')).toBe('0.5x'); // 1 -> 0.5
    await page.click('#zoomOut1');
    expect(await text(page, 'zoomLabel1')).toBe('0.5x'); // floor at 0.5
    expect(await size(page, 'canvasImg1')).toEqual(['3px', '1px', 5, 2]);
    await page.click('#zoomFit1');
    expect(await text(page, 'zoomLabel1')).toBe('Auto');
    // other panels are independent
    await page.click('#zoom1xRes');
    expect(await text(page, 'zoomLabelRes')).toBe('1x');
    expect(await text(page, 'zoomLabel1')).toBe('Auto');
    await page.click('#zoomIn2');
    expect(await text(page, 'zoomLabel2')).toMatch(/x$/);
    await page.click('#zoomFit2');
    await page.click('#zoomFitRes');
    expect(await text(page, 'zoomLabelRes')).toBe('Auto');
  });
});

/* ---------------------------------------------------------------- blink and toasts (fake clock) */

test.describe('timers', () => {
  test('selection blink: every 450 ms the selected colours turn white on image 1 only', async ({ page }) => {
    await open(page, { clock: true });
    await loadImg1(page);
    await page.evaluate(() => { state.selectedHex1 = new Set(['#960000']); updateResultAndUI(); });
    const px = async () => (await canvasData(page, 'canvasImg1')).slice(4, 8);
    await page.check('#chkBlinkSelection');
    expect(await px()).toEqual([150, 0, 0, 255]);
    await page.clock.runFor(450);
    expect(await px()).toEqual([255, 255, 255, 255]);
    expect((await canvasData(page, 'canvasResult')).slice(4, 8)).not.toEqual([255, 255, 255, 255]);
    // other colours are not highlighted
    expect((await canvasData(page, 'canvasImg1')).slice(0, 4)).toEqual([60, 0, 0, 255]);
    await page.clock.runFor(450);
    expect(await px()).toEqual([150, 0, 0, 255]);
    // unticking during the white phase restores the colours at once
    await page.clock.runFor(450);
    expect(await px()).toEqual([255, 255, 255, 255]);
    await page.uncheck('#chkBlinkSelection');
    expect(await px()).toEqual([150, 0, 0, 255]);
  });

  test('blink does nothing without a selection', async ({ page }) => {
    await open(page, { clock: true });
    await loadImg1(page);
    await page.click('#btnDeselectAll1');
    await page.check('#chkBlinkSelection');
    await page.clock.runFor(450);
    expect(await page.evaluate(() => state.blinkPhase)).toBe(false);
  });

  test('a toast fades after 2.8 s and is removed 0.3 s later; success/info styles', async ({ page }) => {
    await open(page, { clock: true });
    await page.click('#btnLoadDemo');
    const toast = page.locator('#toastContainer > div');
    await expect(toast).toHaveCount(1);
    expect(await toast.getAttribute('class')).toContain('purple');
    await page.clock.runFor(2799);
    expect(await toast.evaluate(el => el.style.opacity)).toBe('');
    await page.clock.runFor(1);
    expect(await toast.evaluate(el => el.style.opacity)).toBe('0');
    await page.clock.runFor(299);
    await expect(toast).toHaveCount(1);
    await page.clock.runFor(1);
    await expect(toast).toHaveCount(0);
    await loadImg1(page);
    expect(await page.locator('#toastContainer > div').last().getAttribute('class')).toContain('emerald');
  });
});

/* ---------------------------------------------------------------- demos */

test.describe('three-pass demo', () => {
  test('bakes two passes (blade, guard) and leaves the third (handle) as a live preview', async ({ page }) => {
    // The toast claims three applied passes; only two are baked into image 1 (history length 2), the
    // third is the current selection + preview. Pinned as is.
    const ctx = await open(page);
    await page.click('#btnAutoThreePasses');
    expect(await lastToast(page)).toBe('Démo 3 passes appliquée : Lame Violette + Garde Or + Manche Rouge !');
    expect(await page.evaluate(() => state.historyStack.length)).toBe(2);
    expect(await page.locator('#btnUndo').isDisabled()).toBe(false);
    expect(await text(page, 'totalColorsImg1')).toBe('12 couleurs uniques');
    expect(await text(page, 'badgeCount1')).toBe('1');
    expect(await selected1(page)).toEqual(THREE_PASS.sel1);
    expect(await selected2(page)).toEqual(THREE_PASS.sel2);
    expect(fnv(await canvasData(page, 'canvasImg1'))).toBe(THREE_PASS.hash);
    expect(fnv(await canvasData(page, 'canvasResult'))).toBe(THREE_PASS.resultHash);
    expect(ctx.errors).toEqual([]);
  });
});

/* ---------------------------------------------------------------- layout */

test.describe('layout', () => {
  test('375 px wide: no horizontal scroll, static header, logo hidden, 36 px touch targets', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await open(page);
    const m = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      header: getComputedStyle(document.querySelector('.st-header')).position,
      logo: getComputedStyle(document.querySelector('.st-logo')).display,
      subtitle: getComputedStyle(document.querySelector('.st-subtitle')).display,
      undo: getComputedStyle(btnUndo).minHeight,
      apply: getComputedStyle(btnApplyStep).minHeight,
      select: getComputedStyle(selMappingMode).minHeight,
      title: [getComputedStyle(document.querySelector('.st-title')).whiteSpace, getComputedStyle(document.querySelector('.st-title')).textOverflow],
      viewport: document.querySelector('meta[name="viewport"]').content,
    }));
    expect(m).toEqual({
      overflow: 0, header: 'static', logo: 'none', subtitle: 'none', undo: '36px', apply: '36px', select: '36px',
      title: ['nowrap', 'ellipsis'], viewport: 'width=device-width, initial-scale=1.0',
    });
  });

  test('wide screen: header is sticky, logo shown', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    expect(await page.evaluate(() => [getComputedStyle(document.querySelector('.st-header')).position,
      getComputedStyle(document.querySelector('.st-logo')).display, getComputedStyle(btnUndo).minHeight])).toEqual(['sticky', 'block', '0px']);
  });

  test('tablet width 700: header static (inline rule up to 767 px), logo still shown', async ({ page }) => {
    await page.setViewportSize({ width: 700, height: 900 });
    await open(page);
    expect(await page.evaluate(() => [getComputedStyle(document.querySelector('.st-header')).position,
      getComputedStyle(document.querySelector('.st-logo')).display])).toEqual(['static', 'block']);
  });

  test('the back link goes to the index', async ({ page }) => {
    await open(page);
    expect(await page.locator('a.st-back').getAttribute('href')).toBe('index.html');
  });

  test('window resize re-renders the three canvases without changing their pixels', async ({ page }) => {
    await open(page);
    const before = fnv(await canvasData(page, 'canvasResult'));
    await page.setViewportSize({ width: 500, height: 700 });
    expect(fnv(await canvasData(page, 'canvasResult'))).toBe(before);
  });
});
