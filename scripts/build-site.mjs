// Assembles the static site served by GitHub Pages into site/:
//   - the legacy tool pages and their shared assets, copied byte for byte from the repo root,
//     from an explicit allowlist (nothing else from the repo ships);
//   - the new application, built by Vite, under site/next/.
import { build } from 'vite';
import { copyFile, cp, mkdir, readdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SITE = path.join(ROOT, 'site');
const APP_OUT = path.join(ROOT, 'dist', 'app');

// Root assets referenced by the legacy pages (local href/src). No .nojekyll: a site deployed by
// the Pages workflow is never run through Jekyll.
const LEGACY_ASSETS = ['studio.css', 'studio-nav.js'];

// The legacy pages, by name: a new root page ships only once it is added here.
const LEGACY_PAGES = [
  'index.html',
  'animforge.html',
  'armor_and_ingot_fusion.html',
  'armor_layer_preview.html',
  'gif_to_spritesheet.html',
  'glyph-checker.html',
  'item-3d-maker.html',
  'mc_animforge_1_8_9_g_n_rateur_d_animations_pixel_art_minecraft.html',
  'ores-editor.html',
  'pixelpalette_studio.html',
  'rank-generator.html',
];

async function legacyFiles() {
  const files = [...LEGACY_PAGES, ...LEGACY_ASSETS];
  const present = new Set(
    (await readdir(ROOT, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name),
  );
  const missing = files.filter((f) => !present.has(f));
  if (missing.length > 0) {
    throw new Error(`build-site: listed legacy file(s) missing from ${ROOT}: ${missing.join(', ')}`);
  }
  return files;
}

await rm(SITE, { recursive: true, force: true });
await mkdir(SITE);

const files = await legacyFiles();
for (const file of files) await copyFile(path.join(ROOT, file), path.join(SITE, file));

await build({ configFile: path.join(ROOT, 'vite.config.mts'), root: path.join(ROOT, 'app'), logLevel: 'warn' });
await cp(APP_OUT, path.join(SITE, 'next'), { recursive: true });

console.log(`site/ assembled: ${String(files.length)} legacy files, application in site/next/`);
