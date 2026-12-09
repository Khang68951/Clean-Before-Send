import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: 'http://localhost:4321' },
  webServer: [
    {
      command: 'npm run preview -- --port 4321',
      url: 'http://localhost:4321',
      reuseExistingServer: !process.env.CI,
    },
    {
      // Copy of the site built with ads on (npm run pretest:e2e), served like Cloudflare Pages.
      command: 'node scripts/static-server.mjs dist-ads 4322',
      url: 'http://localhost:4322',
      reuseExistingServer: !process.env.CI,
    },
  ],
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
