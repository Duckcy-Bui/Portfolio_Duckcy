import { defineConfig, devices } from '@playwright/test';

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  // Runner CI chậm đã làm nhiều ca vượt 30 s (cả lúc dựng context), nên CI được 60 s; máy cục bộ giữ 30 s.
  timeout: process.env.CI ? 60_000 : 30_000,
  expect: { timeout: 5_000 },
  outputDir: 'artifacts/playwright-results',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'artifacts/playwright-report', open: 'never' }],
    ['json', { outputFile: 'artifacts/playwright.json' }],
  ],
  use: {
    baseURL: 'http://127.0.0.1:4321',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    { name: 'desktop-chromium', testIgnore: '**/room-release.spec.ts', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } } },
    { name: 'mobile-chromium', testIgnore: '**/room-release.spec.ts', use: { ...devices['Pixel 7'] } },
    {
      name: 'release-chromium',
      testMatch: '**/room-release.spec.ts',
      use: {
        ...devices['Desktop Chrome'],
        baseURL: 'http://127.0.0.1:4322',
        launchOptions: {
          ...(executablePath ? { executablePath } : {}),
          args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
        },
      },
    },
  ],
  webServer: [
    {
      command: 'npm run build:e2e && ROOM_TEST_HOOKS_BUILD=1 npm run preview -- --host 127.0.0.1 --port 4321 --ignore-lock',
      url: 'http://127.0.0.1:4321',
      timeout: 60_000,
    },
    {
      command: 'ROOM_TEST_HOOKS_BUILD=0 npm run preview -- --host 127.0.0.1 --port 4322 --ignore-lock',
      url: 'http://127.0.0.1:4322',
      timeout: 30_000,
    },
  ],
});
