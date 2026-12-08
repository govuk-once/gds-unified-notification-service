// Visual regression config for the statically generated portal pages. `pnpm run test:visual`
// builds the site then diffs a full-page screenshot of every dist/portal-frontend/**/*.html
// against the baselines committed in tests/visual/__screenshots__.
//
// Baselines are stored without an OS suffix (snapshotPathTemplate strips {platform}) so they can
// be regenerated locally on any OS. Trade-off: if CI and local rendering diverge (font hinting etc.)
// regenerate baselines in CI rather than loosening maxDiffPixelRatio.
import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: './tests/visual',
  snapshotPathTemplate: '{testDir}/{testFileName}-snapshots/{arg}-{projectName}{ext}',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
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
