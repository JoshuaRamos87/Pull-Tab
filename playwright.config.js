import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const candidateChromePaths = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
].filter(Boolean);

const executablePath = candidateChromePaths.find((p) => fs.existsSync(p));

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : 3,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [['list']],
  use: {
    headless: true,
    acceptDownloads: true,
    viewport: { width: 1280, height: 800 },
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    ...(executablePath
      ? {
          launchOptions: {
            executablePath,
          },
        }
      : {}),
  },
});
