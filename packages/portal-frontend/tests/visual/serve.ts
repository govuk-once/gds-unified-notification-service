// Minimal static file server for dist/portal-frontend, used only as playwright.config.ts's
// webServer — the build output is plain static files, so this avoids pulling in a dependency
// like `serve` just to host them for the visual test run.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, '../../../../dist/portal-frontend');
const PORT = Number(process.env.PORT ?? 4173);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

createServer((req, res) => {
  const requestedPath = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
  const relativePath = requestedPath.endsWith('/') ? `${requestedPath}index.html` : requestedPath;
  const filePath = resolve(join(ROOT, relativePath));

  if (!filePath.startsWith(ROOT + sep)) {
    res.writeHead(404).end('Not found');
    return;
  }

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404).end('Not found');
    return;
  }

  res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
  createReadStream(filePath).pipe(res);
}).listen(PORT, () => console.log(`Serving ${ROOT} on http://localhost:${PORT}`));
