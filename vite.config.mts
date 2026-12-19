import { defineConfig } from 'vite';

// The application lives in app/ and is built with relative URLs, so the same build works under
// any sub-path of the site (today `next/`). scripts/build-site.mjs places it in the assembled site.
export default defineConfig({
  root: 'app',
  base: './',
  oxc: {
    jsx: { runtime: 'automatic', importSource: 'preact' },
  },
  build: {
    outDir: '../dist/app',
    emptyOutDir: true,
  },
});
