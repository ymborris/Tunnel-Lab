import { defineConfig, devices } from '@playwright/test';

const testOrigin = process.env.TL_TEST_ORIGIN;
const baseURL = testOrigin || 'http://127.0.0.1:3100/';
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  timeout: 35_000,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.TL_BROWSER },
    ignoreHTTPSErrors: process.env.TL_FIXTURE_TLS === '1',
  },
  ...(testOrigin ? {} : { webServer: {
    command: 'npm run dev -- --port 3100', url: baseURL, timeout: 60_000, reuseExistingServer: false,
  } }),
  projects: [
    { name: 'Desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'Android', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } } },
  ],
});
