import { defineConfig, devices } from '@playwright/test';

// Standalone synthetic UI fixtures. No application server, credentials, or live endpoints.
export default defineConfig({
  testDir: './e2e', testMatch: 'ghl.connection.spec.ts', workers: 1,
  timeout: 30000, forbidOnly: !!process.env.CI, reporter: 'list',
  use: { ...devices['Desktop Chrome'], trace: 'retain-on-failure' },
  projects: [{ name: 'desktop', use: { viewport: { width: 1280, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 } } }],
});
