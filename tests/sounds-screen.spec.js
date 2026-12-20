// The "Sons" screen of the new Studio: the opened folder's sounds, an import converted to Ogg Vorbis
// mono, listening, retouches, the entry, the checks, and the errors at the file boundary. Every file is
// made up here: real Ogg Vorbis files come from the same bundled encoder the screen uses, WAV and MPEG
// files are built byte by byte.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const APP = '/next/';
const HASH = '#/sounds';
const TITLE = 'Sons';
// Screenshots are taken only when a folder is named (they are a review aid, not a check).
const SHOTS = process.env.SOUNDS_SHOTS ?? '';

/* ---------- synthetic sound files ---------- */

function sine(seconds, rate, freq, amp) {
  const out = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

/** A real Ogg Vorbis file encoded by the bundled encoder. */
async function oggFile(channels, seconds, freq) {
  const { default: ogg } = await import('@audio/encode-ogg');
  const enc = await ogg({ sampleRate: 44100, channels: channels.length, quality: 5 });
  try {
    const data = channels.map(() => sine(seconds, 44100, freq, 0.4));
    return Buffer.concat([Buffer.from(enc.encode(data)), Buffer.from(enc.flush())]);
  } finally {
    enc.free();
  }
}

/** A 16-bit PCM WAV file: `lead` seconds of silence, then `seconds` of tone, then `lead` of silence. */
function wavFile(channels, rate, seconds, lead = 0) {
  const tone = sine(seconds, rate, 440, 0.3);
  const pad = Math.round(lead * rate);
  const n = tone.length + 2 * pad;
  const out = Buffer.alloc(44 + n * channels * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * channels * 2, 4); out.write('WAVE', 8);
  out.write('fmt ', 12); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(channels, 22);
  out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * channels * 2, 28); out.writeUInt16LE(channels * 2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(n * channels * 2, 40);
  for (let i = 0; i < tone.length; i++) {
    for (let c = 0; c < channels; c++) out.writeInt16LE(Math.round(tone[i] * 32767), 44 + ((i + pad) * channels + c) * 2);
  }
  return out;
}

/** `count` silent MPEG-1 layer III frames (128 kbit/s, 44.1 kHz, mono). */
function mp3Silence(count) {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0xc4]);
  return Buffer.concat(Array.from({ length: count }, () => frame));
}

const file = (name, buffer, mimeType = 'application/octet-stream') => ({ name, mimeType, buffer });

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

/** No horizontal scroll at 1440, 760 and 390 px, then back to the size the test had. */
async function expectNoOverflow(page) {
  const size = page.viewportSize();
  for (const width of [1440, 760, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
    expect(overflow, `overflow at ${width} px`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize(size);
}

async function open(page) {
  await page.goto(APP + HASH, { waitUntil: 'load' });
  await expect(page.locator('main h1')).toHaveText(TITLE);
}

async function goInApp(page, hash, title) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await expect(page.locator('main h1')).toHaveText(title);
}

/** Commits a text field the way a user does: fills it, then leaves it (the change event). */
async function commit(page, selector, value) {
  await page.fill(selector, value);
  await page.locator(selector).dispatchEvent('change');
}

/** A real drop event of files on the screen. */
async function drop(page, files) {
  await page.evaluate((list) => {
    const dt = new DataTransfer();
    for (const { name, b64, type } of list) dt.items.add(new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], name, { type }));
    document.querySelector('#sounds-drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, files.map((f) => ({ name: f.name, type: f.mimeType, b64: f.buffer.toString('base64') })));
}

const message = (page) => page.locator('#sounds-message');
const render = (page) => page.locator('#sounds-render');
const row = (page, p) => page.locator(`#sounds-table tr[data-path="${p}"]`);
const rowButton = (page, p) => row(page, p).locator('button');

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
      const handle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
      const w = await handle.createWritable();
      await w.write(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
      await w.close();
    }
  }, { root, files: files.map(({ path, data }) => ({ path, b64: Buffer.from(data).toString('base64') })) });
}

const RESOURCES = ['config.yml', 'items.yml', 'lang.yml'].map((f) => `src/main/resources/${f}`);

/** A folder laid out like BeltariaContent, with three sounds: two mono ones and a stereo one. */
async function folderFiles() {
  const packJson = { description: 'x', sounds: { 'ui.click': { category: 'player' } } };
  return [
    ...RESOURCES.map((p) => ({ path: p, data: Buffer.from('a: 1\n') })),
    { path: 'pack-src/pack.json', data: Buffer.from(JSON.stringify(packJson, null, 2)) },
    { path: 'pack-src/sounds/ui/click.ogg', data: await oggFile([0], 0.5, 880) },
    { path: 'pack-src/sounds/bell.ogg', data: await oggFile([0], 1, 440) },
    { path: 'pack-src/sounds/wide.ogg', data: await oggFile([0, 1], 1, 330) },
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
  await goInApp(page, HASH, TITLE);
}

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const size = page.viewportSize();
  for (const width of [1440, 760, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({ path: path.join(SHOTS, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize(size);
}

/* ========================================================================= */

test.describe('sounds: opened pack folder', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(async ({ page }) => { await page.addInitScript(STUB_PICKER); });

  test('lists the sounds, refuses the stereo one, selects, listens, and the neutral entry keeps the file', async ({ page, baseURL, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const problems = watch(page, baseURL);
    await openPack(page, 'sounds-pack-a', await folderFiles());

    await expect(page.locator('#sounds-pack-read')).toHaveText('Sons lus dans le dossier ouvert « sounds-pack-a ».');
    await expect(page.locator('main p').filter({ hasText: /^3 sons\./ })).toBeVisible();
    // Name, file, duration, channels, rate, category.
    await expect(row(page, 'ui/click.ogg').locator('td')).toHaveText(['beltaria.ui.click', 'sounds/ui/click.ogg', '0,50 s', 'mono', '44 100 Hz', 'player']);
    await expect(row(page, 'bell.ogg').locator('td')).toHaveText(['beltaria.bell', 'sounds/bell.ogg', '1,00 s', 'mono', '44 100 Hz', 'master']);
    await expect(row(page, 'wide.ogg').locator('td').nth(3)).toHaveText('stéréo');
    await expect(page.locator('#sounds-table')).toContainText('Refusé :');
    await expect(page.locator('#sounds-editor-empty')).toHaveText('Choisissez un son dans la liste, ou importez-en un.');

    // Select a pack sound: its entry, its checks, and no retouch means the file stays as it is.
    await rowButton(page, 'ui/click.ogg').click();
    await expect(rowButton(page, 'ui/click.ogg')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#sounds-folder')).toHaveValue('ui');
    await expect(page.locator('#sounds-file')).toHaveValue('click');
    await expect(page.locator('#sounds-category')).toHaveValue('player');
    await expect(page.locator('#sounds-play-name')).toHaveText('beltaria.ui.click');
    await expect(render(page)).toHaveText('Aucune retouche : le fichier du pack reste tel quel.');
    await expect(page.locator('#sounds-download')).toBeDisabled();
    await expect(page.locator('#sounds-checks')).toContainText('Conforme : Ogg Vorbis.');
    await expect(page.locator('#sounds-checks')).toContainText('Conforme : mono');
    await expect(page.locator('#sounds-written')).toHaveText('pack.json\n"sounds": { "ui.click": { "category": "player" } }');
    await expect(page.locator('#sounds-wave')).toHaveAttribute('aria-label', 'Forme d\'onde du son, de 0 à 0,50 seconde');

    // Listening: play toggles, pitch and volume change only what is heard.
    await page.click('#sounds-play');
    await expect(page.locator('#sounds-play')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#sounds-play')).toHaveText('Arrêter');
    await page.locator('#sounds-pitch').fill('1.5');
    await page.locator('#sounds-volume').fill('0.5');
    await expect(page.locator('main')).toContainText('Hauteur d\'écoute : 1,5');
    await expect(page.locator('main')).toContainText('Volume d\'écoute : 50 %');
    await expect(render(page)).toHaveText('Aucune retouche : le fichier du pack reste tel quel.');
    await page.click('#sounds-play');
    await expect(page.locator('#sounds-play')).toHaveText('Écouter');

    // Changing the category changes the line; copying it reaches the clipboard.
    await page.selectOption('#sounds-category', 'ambient');
    await expect(page.locator('#sounds-written')).toHaveText('pack.json\n"sounds": { "ui.click": { "category": "ambient" } }');
    await page.click('#sounds-copy-line');
    await expect(message(page)).toHaveText('Copié.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('"sounds": { "ui.click": { "category": "ambient" } }');
    await page.click('#sounds-copy-name');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('beltaria.ui.click');

    // The stereo sound is refused in the list but can be converted to mono and downloaded: the checks
    // are those of the converted file.
    await rowButton(page, 'wide.ogg').click();
    await expect(render(page)).toContainText('Converti : Ogg Vorbis mono, 44 100 Hz, 1,00 s');
    await expect(page.locator('#sounds-checks')).toContainText('Conforme : mono');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#sounds-download')]);
    expect(dl.suggestedFilename()).toBe('wide.ogg');
    const bytes = fs.readFileSync(await dl.path());
    expect(bytes.subarray(0, 4).toString('latin1')).toBe('OggS');
    expect(bytes[0x27]).toBe(1); // channel count of the identification header: mono
    await expect(message(page)).toHaveText('wide.ogg téléchargé : posez-le dans sounds/wide.ogg du pack.');

    await shot(page, 'pack');
    await expectNoOverflow(page);
    expect(problems).toEqual([]);
  });

  test('clicking the same pack sound again resets the trim field with the store', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'sounds-pack-r', await folderFiles());
    await rowButton(page, 'bell.ogg').click();
    await expect(page.locator('#sounds-file')).toHaveValue('bell');
    await commit(page, '#sounds-trim-start', '0,5');
    await expect(render(page)).toContainText('0,50 s');
    await rowButton(page, 'bell.ogg').click();
    await expect(render(page)).toHaveText('Aucune retouche : le fichier du pack reste tel quel.');
    await expect(page.locator('#sounds-trim-start')).toHaveValue('0');
    expect(problems).toEqual([]);
  });

  test('"Relire" reads the folder again; closing the folder takes its sounds away', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await openPack(page, 'sounds-pack-b', await folderFiles());
    await expect(row(page, 'bell.ogg')).toBeVisible();
    await writeFiles(page, 'sounds-pack-b', [{ path: 'pack-src/sounds/extra.ogg', data: await oggFile([0], 0.3, 600) }]);
    // A return to the screen keeps what was read: no second read.
    await goInApp(page, '#/', 'Atelier');
    await goInApp(page, HASH, TITLE);
    await expect(row(page, 'extra.ogg')).toHaveCount(0);
    await page.getByRole('button', { name: 'Relire le dossier' }).click();
    await expect(row(page, 'extra.ogg')).toBeVisible();
    await expect(page.locator('main p').filter({ hasText: /^4 sons\./ })).toBeVisible();
    expect(problems).toEqual([]);
  });
});

test.describe('sounds: import', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a WAV is converted to Ogg Vorbis mono with silence removed; retouches; entry; download', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#sounds-pick', file('Porte Grince.wav', wavFile(2, 48000, 1, 0.5), 'audio/wav'));
    await expect(message(page)).toHaveText('« Porte Grince.wav » importé.');
    await expect(page.locator('main')).toContainText('Source : WAV, 2 canaux, 48 000 Hz.');
    // Silence removal is on by default for an import: 2 s become about 1 s.
    await expect(page.locator('#sounds-silence')).toBeChecked();
    await expect(page.locator('#sounds-normalise')).toBeChecked();
    await expect(render(page)).toContainText('Converti : Ogg Vorbis mono, 44 100 Hz, 1,0');
    await expect(page.locator('#sounds-file')).toHaveValue('porte_grince');
    await expect(page.locator('#sounds-play-name')).toHaveText('beltaria.porte_grince');
    await expect(page.locator('#sounds-checks')).toContainText('Conforme : nom en minuscules');

    // Trim and fade: the render follows; a comma is a decimal mark. The trim applies to the source,
    // so 0,75 s takes the half second of silence and a quarter of the tone.
    await commit(page, '#sounds-trim-start', '0,75');
    await expect(render(page)).toContainText(', 0,75 s,');
    await commit(page, '#sounds-fade', '0.2');
    await expect(render(page)).toContainText('Converti');
    // A fade longer than what is left is refused with the reason, nothing to download.
    await commit(page, '#sounds-fade', '9');
    await expect(render(page)).toContainText('Fondu de sortie : 9 s, plus long que ce qui reste du son');
    await expect(page.locator('#sounds-download')).toBeDisabled();
    await commit(page, '#sounds-fade', 'abc');
    await expect(render(page)).toContainText('un nombre de secondes positif ou nul est attendu');
    await commit(page, '#sounds-fade', '0');
    await expect(render(page)).toContainText('Converti');

    // The entry: a folder, a refused name, then a valid one.
    await page.fill('#sounds-folder', 'portes');
    await page.fill('#sounds-file', 'Grince');
    await expect(page.locator('#sounds-checks')).toContainText('minuscules');
    await expect(page.locator('#sounds-play-name')).toHaveText('—');
    await page.fill('#sounds-file', 'grince');
    await expect(page.locator('#sounds-play-name')).toHaveText('beltaria.portes.grince');
    await expect(page.locator('#sounds-written')).toHaveText('pack.json\n"sounds": { "portes.grince": { "category": "master" } }');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#sounds-download')]);
    expect(dl.suggestedFilename()).toBe('grince.ogg');
    const bytes = fs.readFileSync(await dl.path());
    expect(bytes.subarray(0, 4).toString('latin1')).toBe('OggS');
    expect(bytes.subarray(29, 35).toString('latin1')).toBe('vorbis');
    expect(bytes[0x27]).toBe(1);
    expect(bytes.readUInt32LE(0x28)).toBe(44100);
    await expect(message(page)).toHaveText('grince.ogg téléchargé : posez-le dans sounds/portes/grince.ogg du pack.');

    await shot(page, 'import');
    await expectNoOverflow(page);
    expect(problems).toEqual([]);
  });

  test('importing the same file again resets the trim and fade fields with the store', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const porte = file('porte.wav', wavFile(1, 44100, 2), 'audio/wav');
    await page.setInputFiles('#sounds-pick', porte);
    await expect(render(page)).toContainText('2,00 s');
    await commit(page, '#sounds-trim-start', '1,5');
    await commit(page, '#sounds-fade', '0,2');
    await expect(render(page)).toContainText('0,50 s');
    await page.setInputFiles('#sounds-pick', porte);
    await expect(render(page)).toContainText('2,00 s');
    await expect(page.locator('#sounds-trim-start')).toHaveValue('0');
    await expect(page.locator('#sounds-trim-end')).toHaveValue('0');
    await expect(page.locator('#sounds-fade')).toHaveValue('0');
    expect(problems).toEqual([]);
  });

  test('a dropped Ogg is taken; of several dropped files only the first is', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    const ogg = await oggFile([0], 0.8, 500);
    await drop(page, [file('cloche.ogg', ogg, 'audio/ogg'), file('autre.wav', wavFile(1, 44100, 0.5), 'audio/wav')]);
    await expect(message(page)).toHaveText('« cloche.ogg » importé.');
    await expect(page.locator('#sounds-drop')).toContainText('Un son à la fois : seul le premier fichier déposé est pris.');
    await expect(page.locator('#sounds-file')).toHaveValue('cloche');
    await expect(render(page)).toContainText('Converti : Ogg Vorbis mono');
    expect(problems).toEqual([]);
  });
});

test.describe('sounds: checks at the file boundary', () => {
  test('wrong extension, empty, oversize, garbage, silent MPEG: each named, nothing loaded', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#sounds-pick', file('notes.txt', Buffer.from('hello')));
    await expect(message(page)).toHaveText('« notes.txt » : seuls les fichiers .ogg, .mp3 et .wav sont acceptés.');
    await page.setInputFiles('#sounds-pick', file('vide.wav', Buffer.alloc(0)));
    await expect(message(page)).toHaveText('« vide.wav » : le fichier est vide.');
    await page.setInputFiles('#sounds-pick', file('gros.wav', Buffer.alloc(33 * 1024 * 1024)));
    await expect(message(page)).toHaveText('« gros.wav » : 33 Mio, au-delà de la limite de 32 Mio.');
    await page.setInputFiles('#sounds-pick', file('faux.ogg', Buffer.from('not a sound at all, just text')));
    await expect(message(page)).toHaveText("« faux.ogg » : ni Ogg, ni MP3, ni WAV d'après son contenu.");
    await expect(page.locator('#sounds-editor-empty')).toBeVisible();
    // Over 300 s (a real 301 s of 8 kHz audio, under the byte limit), refused before decoding.
    await page.setInputFiles('#sounds-pick', file('long.wav', wavFile(1, 8000, 301)));
    await expect(message(page)).toHaveText('« long.wav » : 301 s, au-delà de la limite de 300 s.');
    await expect(page.locator('#sounds-editor-empty')).toBeVisible();
    // Silent MPEG: decoded, then nothing is left after silence removal.
    await page.setInputFiles('#sounds-pick', file('muet.mp3', mp3Silence(40), 'audio/mpeg'));
    await expect(render(page)).toContainText('Il ne reste aucun son après les retouches');
    await expect(page.locator('#sounds-download')).toBeDisabled();
    expect(problems).toEqual([]);
  });

  test('file names are shown as text, never as markup', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await open(page);
    await page.setInputFiles('#sounds-pick', file('<img src=x onerror=alert(1)>.txt', Buffer.from('x')));
    await expect(message(page)).toContainText('<img src=x onerror=alert(1)>');
    expect(await page.locator('main img').count()).toBe(0);
    expect(problems).toEqual([]);
  });
});

test.describe('sounds: keyboard and touch', () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript(STUB_PICKER); });

  test('everything is reachable and usable with the keyboard', async ({ page, baseURL }) => {
    const problems = watch(page, baseURL);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPack(page, 'sounds-pack-k', await folderFiles());
    await expect(row(page, 'bell.ogg')).toBeVisible();
    // The file picker takes the focus.
    await page.locator('#sounds-pick').focus();
    await expect(page.locator('#sounds-pick')).toBeFocused();
    // Select a row with Enter, then move through the editor with Tab.
    const buttons = page.locator('#sounds-table tbody button');
    await buttons.nth(0).focus();
    await page.keyboard.press('Tab');
    await expect(buttons.nth(1)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(buttons.nth(1)).toHaveAttribute('aria-pressed', 'true');
    const picked = (await buttons.nth(1).locator('xpath=ancestor::tr').getAttribute('data-path')).split('/').pop();
    await page.locator('#sounds-play').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#sounds-play')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Space');
    await expect(page.locator('#sounds-play')).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Tab');
    await expect(page.locator('#sounds-pitch')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#sounds-pitch')).toHaveValue('1.1');
    // A seconds field committed with Tab.
    await page.locator('#sounds-trim-end').focus();
    await page.keyboard.type('0,25');
    await page.keyboard.press('Tab');
    await expect(render(page)).toContainText('Converti : Ogg Vorbis mono, 44 100 Hz,');
    await page.locator('#sounds-normalise').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('#sounds-normalise')).toBeChecked();
    await page.locator('#sounds-category').focus();
    await page.keyboard.press('Home');
    await expect(page.locator('#sounds-category')).toHaveValue('master');
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#sounds-category')).toHaveValue('music');
    await expect(page.locator('#sounds-written')).toContainText('"category": "music"');
    // The normalise toggle started a new conversion: wait for it before using the download.
    await expect(page.locator('#sounds-download')).toBeEnabled();
    await page.locator('#sounds-download').focus();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
    expect(dl.suggestedFilename()).toBe(picked);
    expect(problems).toEqual([]);
  });

  test('every control is at least 44 px high at 390 px, with no horizontal scroll', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await context.addInitScript(STUB_PICKER);
    const page = await context.newPage();
    const problems = watch(page, baseURL);
    await openPack(page, 'sounds-pack-t', await folderFiles());
    await rowButton(page, 'wide.ogg').click();
    await expect(render(page)).toContainText('Converti');
    const small = await page.evaluate(() => {
      // A label is a control when it stands for a hidden file input; a field's caption is not (its field is).
      const pickers = [...document.querySelectorAll('main label[for]')].filter((l) => document.getElementById(l.htmlFor)?.type === 'file');
      const els = [...document.querySelectorAll('main button, main select, main input:not([type=file]):not([type=checkbox]), main label:has(> input[type=checkbox])'), ...pickers];
      return els.filter((e) => e.offsetParent !== null)
        .map((e) => ({ what: e.id || e.textContent.trim().slice(0, 30), h: e.getBoundingClientRect().height }))
        .filter((x) => x.h < 44);
    });
    expect(small).toEqual([]);
    const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(problems).toEqual([]);
    await context.close();
  });
});
