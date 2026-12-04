// One visual snapshot per statically generated page — the suite walks dist/portal-frontend
// itself rather than a hardcoded list, so a new src/pages/*.tsx file gets covered automatically
// on the next `pnpm run test:visual:update`, with no test file changes needed.
import { expect, test } from '@playwright/test';
import { globSync } from 'node:fs';
import { resolve } from 'node:path';

const HERE = import.meta.dirname;
const OUT = resolve(HERE, '../../../../dist/portal-frontend');
const htmlFiles = globSync('**/*.html', { cwd: OUT }).sort();

test.describe('portal pages — visual snapshot', () => {
  for (const htmlFile of htmlFiles) {
    const snapshotName = htmlFile.replace(/\//g, '__').replace(/\.html$/, '.png');

    test(`${htmlFile} matches baseline`, async ({ page }) => {
      await page.goto(`/${htmlFile}`);
      await expect(page).toHaveScreenshot(snapshotName, { fullPage: true });
    });
  }
});
