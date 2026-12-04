// Visual regression config for the statically generated portal pages. `pnpm run test:visual`
// builds the site then diffs a full-page screenshot of every dist/portal-frontend/**/*.html
// against the baselines committed in tests/visual/__screenshots__.
//
// Known limitation: pixel baselines are sensitive to the OS/font-rendering environment they were
// captured on. If CI starts flagging diffs that look like font antialiasing noise rather than a
// real visual change, run this in the same environment CI uses (e.g. the official
// mcr.microsoft.com/playwright Docker image) to regenerate baselines, rather than loosening
// maxDiffPixelRatio.
import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: './tests/visual',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
  },
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
      animations: 'disabled',
    },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `tsx tests/visual/serve.ts`,
    port: PORT,
    reuseExistingServer: !process.env.CI,
    env: { PORT: String(PORT) },
  },
});
