// End-to-end tests: `npm run test:e2e`. Gemini is mocked inside the tests, so
// no API key is needed and no quota is spent.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30000,
  use: {
    baseURL: 'http://localhost:8123',
    // Optional: point at an already-installed Chromium instead of downloading one.
    launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH || undefined }
  },
  webServer: {
    command: 'node scripts/dev-server.mjs',
    env: { PORT: '8123' },
    url: 'http://localhost:8123',
    reuseExistingServer: !process.env.CI
  }
});
