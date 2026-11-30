/**
 * Run elem-math/stackalign-tests.html in Chromium and exit non-zero on failure.
 *
 * Requires Playwright (CI installs it; locally: npm install -D playwright
 * then npx playwright install chromium).
 *
 * Usage from the repository root:
 *   node elem-math/run-stackalign-tests.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = '/elem-math/stackalign-tests.html';
// Playwright is a rollup/devDependency; resolve it from there (this file lives under elem-math/).
const requireFromRollup = createRequire(path.join(ROOT, 'rollup', 'package.json'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

function contentType(filePath) {
  return MIME[path.extname(filePath)] || 'application/octet-stream';
}

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const filePath = path.normalize(path.join(ROOT, urlPath));
      if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': contentType(filePath) });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port });
    });
    server.on('error', reject);
  });
}

async function main() {
  let chromium;
  try {
    ({ chromium } = requireFromRollup('playwright'));
  } catch {
    console.error('Playwright is not installed. From rollup/: npm install -D playwright');
    console.error('Then: npx playwright install chromium');
    process.exit(1);
  }

  const { server, port } = await startServer();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(msg.text());
      }
    });

    await page.goto(`http://127.0.0.1:${port}${PAGE}`, { waitUntil: 'networkidle' });
    const result = await page.waitForFunction(() => window.__STACKALIGN_RESULT__, null, { timeout: 30000 })
      .then((handle) => handle.jsonValue());

    console.log(`stackalign: ${result.nPassed} of ${result.nTotal} passed`);
    if (errors.length) {
      console.error('Page errors:');
      for (const err of errors) {
        console.error(err);
      }
    }
    if (result.nFailed > 0 || errors.length) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
