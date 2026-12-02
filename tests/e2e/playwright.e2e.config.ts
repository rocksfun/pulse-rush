import { defineConfig, devices } from '@playwright/test';

const rawBaseUrl = process.env.BASE_URL || 'http://127.0.0.1:4173';
// Normalize with trailing slash so relative './' navigation preserves subpath deployments (e.g., /pulse-rush/).
const BASE_URL = rawBaseUrl.endsWith('/') ? rawBaseUrl : `${rawBaseUrl}/`;
const isExternalBaseUrl = Boolean(process.env.BASE_URL);

export default defineConfig({
  testDir: '.',
  testMatch: /tier[1-5]_.*\.spec\.ts$/,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : 2,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: '../../playwright-report-e2e' }],
  ],
  use: {
    baseURL: BASE_URL,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'mobile-chromium',
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        hasTouch: true,
        isMobile: true,
      },
    },
    ...(process.env.E2E_WEBKIT
      ? [
          {
            name: 'mobile-webkit',
            use: {
              ...devices['iPhone 13'],
              browserName: 'webkit' as const,
            },
          },
        ]
      : []),
  ],
  webServer: isExternalBaseUrl
    ? undefined
    : {
        command: 'npm run build && npx vite preview --host 127.0.0.1 --port 4173 --strictPort',
        cwd: new URL('../..', import.meta.url).pathname,
        url: 'http://127.0.0.1:4173',
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
