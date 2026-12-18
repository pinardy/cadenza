import { defineConfig, devices } from '@playwright/test';

// No @types/node here: vite's types would bring Node's globals into the app's typecheck.
declare const process: { env: Record<string, string | undefined> };

/**
 * Browser smoke tests of the built app: `npm run build`, then `npm run e2e`.
 * Projects: desktop Chromium, and a phone (iPhone 13's screen, touch and user agent, in Chromium, the
 * one browser installed locally). CI also runs desktop Firefox and WebKit.
 */
export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:4173/' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['iPhone 13'], browserName: 'chromium' } },
    ...(process.env.CI
      ? [
          { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
          { name: 'webkit', use: { ...devices['Desktop Safari'] } },
        ]
      : []),
  ],
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173/',
    reuseExistingServer: !process.env.CI,
  },
});
