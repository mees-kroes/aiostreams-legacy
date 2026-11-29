// Serves a staged app folder on 127.0.0.1 for the browser checks. Harness only:
// it answers the TV's `$WEBAPIS/webapis/webapis.js` with tizen-stub.js, so the app
// picks its TV layout on a desktop browser. Nothing here goes into the package.
// Usage: node serve.mjs <folder> [port]   (port 0 or none = any free port)
// Prints "serving http://127.0.0.1:<port>/" once it listens.
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const STUB_FILE = fileURLToPath(new URL('./tizen-stub.js', import.meta.url));
const WEBAPIS_PATH = '/$WEBAPIS/webapis/webapis.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wgsl': 'text/plain; charset=utf-8',
};

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

/** The file under `root` for a request path, or null when it would leave `root`. */
function fileFor(root, urlPath) {
  let path;
  try {
    path = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (path.includes('\0')) return null;
  if (path.endsWith('/')) path += 'index.html';
  const file = resolve(join(root, path));
  if (file !== root && !file.startsWith(root + sep)) return null;
  return file;
}

function handle(root, req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD')
    return send(res, 405, 'text/plain', 'method not allowed');
  const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
  if (decodeURIComponent(urlPath) === WEBAPIS_PATH)
    return send(res, 200, TYPES['.js'], readFileSync(STUB_FILE));
  const file = fileFor(root, urlPath);
  if (!file) return send(res, 400, 'text/plain', 'bad path');
  let stats;
  try {
    stats = statSync(file);
  } catch {
    return send(res, 404, 'text/plain', 'not found');
  }
  if (!stats.isFile()) return send(res, 404, 'text/plain', 'not found');
  const type = TYPES[extname(file).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stats.size,
    'Cache-Control': 'no-store',
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

function main() {
  const folder = process.argv[2];
  const port = Number(process.argv[3] || 0);
  if (!folder) {
    console.error('Usage: node serve.mjs <folder> [port]');
    process.exit(2);
  }
  const root = resolve(folder);
  const server = createServer((req, res) => handle(root, req, res));
  server.listen(port, '127.0.0.1', () => {
    console.log(`serving http://127.0.0.1:${server.address().port}/`);
  });
}

main();
