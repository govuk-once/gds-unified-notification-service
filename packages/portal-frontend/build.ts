// Static-site build for the Admin Portal: pages render to plain HTML at build time via
// preact-render-to-string (no Preact ships to the browser), islands hydrate selectively.
// See packages/portal-frontend/README.md for the rationale.
import esbuild from 'esbuild';
import { h } from 'preact';
import type { FunctionComponent } from 'preact';
import { renderToStaticMarkup } from 'preact-render-to-string';
import { cpSync, existsSync, globSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = import.meta.dirname;
const OUT = resolve(HERE, '../../dist/portal-frontend');
const GOVUK = dirname(fileURLToPath(import.meta.resolve('govuk-frontend')));

const main = async () => {
  if (existsSync(OUT)) {
    rmSync(OUT, { recursive: true });
  }
  mkdirSync(OUT, { recursive: true });

  // Render each page to static HTML. A page file default-exports a Preact component with no props;
  // its initial render (useState's initial value, no useEffect) is what ships as the file on disk.
  const pageFiles = globSync('src/pages/**/*.tsx', { cwd: HERE }).sort();
  if (pageFiles.length === 0) {
    console.error('No page files found under src/pages/**/*.tsx');
    process.exit(1);
  }
  await Promise.all(
    pageFiles.map(async (file) => {
      const { default: Page } = (await import(join(HERE, file))) as {
        default: FunctionComponent<Record<string, never>>;
      };
      const outPath = join(OUT, relative('src/pages', file).replace(/\.tsx$/, '.html'));
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, '<!DOCTYPE html>' + renderToStaticMarkup(h(Page, {})));
      console.log(`  rendered ${relative(OUT, outPath)}`);
    })
  );

  // Bundle the browser entry (govuk-frontend component init + island hydration loader).
  // Islands are dynamically imported in client.ts, so splitting keeps each one its own chunk —
  // a page with no island loads none of this.
  await esbuild.build({
    entryPoints: [join(HERE, 'src/client.ts')],
    bundle: true,
    minify: true,
    format: 'esm',
    splitting: true,
    outdir: join(OUT, 'assets'),
    target: 'es2022',
    define: {
      __COGNITO_DOMAIN__: JSON.stringify(process.env.COGNITO_DOMAIN ?? ''),
      __CLIENT_ID__: JSON.stringify(process.env.CLIENT_ID ?? ''),
    },
  });

  // Copy govuk-frontend's compiled CSS + static assets (fonts, images), then this package's own
  // small addition on top of it, alongside the bundle.
  cpSync(join(GOVUK, 'govuk-frontend.min.css'), join(OUT, 'assets/govuk-frontend.min.css'));
  cpSync(join(GOVUK, 'assets'), join(OUT, 'assets'), { recursive: true });
  cpSync(join(HERE, 'src/styles/portal.css'), join(OUT, 'assets/portal.css'));

  console.log(`\nBuilt ${pageFiles.length} page(s) to ${relative(resolve(HERE, '../..'), OUT)}`);
};

await main();
