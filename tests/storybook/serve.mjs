// Static server for the built Storybook (storybook-static/) on :6007,
// started by the playwright.config.ts webServer array for the
// tests/storybook harness. Node stdlib only — no serve dependency.
// Not run by hand; `npx playwright test tests/storybook` manages it.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'storybook-static',
);
const port = Number(process.env.PORT ?? 6007);

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

const server = createServer((request, response) => {
  const pathname = decodeURIComponent(
    new URL(request.url ?? '/', 'http://127.0.0.1').pathname,
  );
  let filePath = path.normalize(path.join(root, `.${pathname}`));
  if (!filePath.startsWith(root)) {
    response.writeHead(403).end('Forbidden');
    return;
  }
  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  if (!existsSync(filePath)) {
    response
      .writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      .end(
        `Not found: ${pathname} (has Storybook been built? run \`npx storybook build\`)`,
      );
    return;
  }
  response.writeHead(200, {
    'content-type':
      mimeTypes[path.extname(filePath)] ?? 'application/octet-stream',
  });
  createReadStream(filePath).pipe(response);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`storybook-static serving on http://127.0.0.1:${port}`);
});
