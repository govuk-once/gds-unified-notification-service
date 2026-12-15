// Static-site build for the Admin Portal: pages render to plain HTML at build time via
// preact-render-to-string (no Preact ships to the browser), islands hydrate selectively.
// See packages/portal-frontend/README.md for the rationale.
import esbuild from 'esbuild';
import { h } from 'preact';
import type { FunctionComponent } from 'preact';
import { renderToStaticMarkup } from 'preact-render-to-string';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Copies src to outDir under a content-hashed filename (e.g. portal.css → portal-a1b2c3d4.css)
// and returns the hashed basename. Used for CSS files so immutable caching is safe.
function copyHashed(src: string, outDir: string): string {
  const content = readFileSync(src);
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 8);
  const srcBasename = basename(src);
  const dot = srcBasename.indexOf('.');
  const hashedName =
    dot === -1 ? `${srcBasename}-${hash}` : `${srcBasename.slice(0, dot)}-${hash}${srcBasename.slice(dot)}`;
  cpSync(src, join(outDir, hashedName));
  return hashedName;
}

const HERE = import.meta.dirname;
const OUT = resolve(HERE, '../../dist/portal-frontend');
const GOVUK = dirname(fileURLToPath(import.meta.resolve('govuk-frontend')));

const main = async () => {
  if (existsSync(OUT)) {
    rmSync(OUT, { recursive: true });
  }
  mkdirSync(OUT, { recursive: true });

  // Bundle JS first so we know the content-hashed entry filename before rendering HTML.
  // entryNames: '[name]-[hash]' ensures the browser treats each deploy as a fresh resource —
  // immutable caching is only safe when the filename changes with the content.
  await esbuild.build({
    entryPoints: [join(HERE, 'src/client.ts')],
    bundle: true,
    minify: true,
    format: 'esm',
    splitting: true,
    outdir: join(OUT, 'assets'),
    target: 'es2022',
    entryNames: '[name]-[hash]',
    define: {
      __COGNITO_DOMAIN__: JSON.stringify(process.env.COGNITO_DOMAIN ?? ''),
      __CLIENT_ID__: JSON.stringify(process.env.CLIENT_ID ?? ''),
    },
  });

  // Locate the generated entry file so HTML pages can reference the correct hashed path.
  const [clientFile] = globSync('client-*.js', { cwd: join(OUT, 'assets') });
  if (!clientFile) {
    console.error('esbuild did not produce a client-*.js entry file');
    process.exit(1);
  }
  process.env.PORTAL_CLIENT_SCRIPT = `/assets/${clientFile}`;

  // Hash CSS filenames before rendering pages so Template can embed the correct paths.
  // govuk-frontend fonts/images are already content-addressed in their filenames; copy as-is.
  cpSync(join(GOVUK, 'assets'), join(OUT, 'assets'), { recursive: true });
  process.env.GOVUK_STYLESHEET = `/assets/${copyHashed(join(GOVUK, 'govuk-frontend.min.css'), join(OUT, 'assets'))}`;
  process.env.PORTAL_STYLESHEET = `/assets/${copyHashed(join(HERE, 'src/styles/portal.css'), join(OUT, 'assets'))}`;

  // Render each page to static HTML. A page file default-exports a Preact component with no props;
  // its initial render (useState's initial value, no useEffect) is what ships as the file on disk.
  const pageFiles = globSync('src/pages/**/*.tsx', { cwd: HERE }).sort((a, b) => a.localeCompare(b));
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

  console.log(`\nBuilt ${pageFiles.length} page(s) to ${relative(resolve(HERE, '../..'), OUT)}`);
};

await main();
