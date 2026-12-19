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

async function legacyFiles() {
  const entries = await readdir(ROOT, { withFileTypes: true });
  const pages = entries.filter((e) => e.isFile() && e.name.endsWith('.html')).map((e) => e.name);
  if (!pages.includes('index.html')) throw new Error(`index.html not found in ${ROOT}`);
  return [...pages.sort(), ...LEGACY_ASSETS];
}

await rm(SITE, { recursive: true, force: true });
await mkdir(SITE);

const files = await legacyFiles();
for (const file of files) await copyFile(path.join(ROOT, file), path.join(SITE, file));

await build({ configFile: path.join(ROOT, 'vite.config.mts'), root: path.join(ROOT, 'app'), logLevel: 'warn' });
await cp(APP_OUT, path.join(SITE, 'next'), { recursive: true });

console.log(`site/ assembled: ${String(files.length)} legacy files, application in site/next/`);
