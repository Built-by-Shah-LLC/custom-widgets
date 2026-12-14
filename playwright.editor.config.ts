import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e', testMatch: 'editor.mobile.spec.ts', workers: 1,
  timeout: 60000, forbidOnly: !!process.env.CI, reporter: 'list',
  use: { browserName: 'chromium', trace: 'retain-on-failure' },
});
