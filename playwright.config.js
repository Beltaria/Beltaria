const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'tests',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
  // Tests run against the assembled site, exactly what GitHub Pages serves.
  webServer: {
    command: 'npm run build:site && npx http-server -p 4173 -s -c-1 site',
    url: 'http://127.0.0.1:4173/index.html',
    // Never test a stale server left on the port: always the build just made.
    reuseExistingServer: false,
  },
});
