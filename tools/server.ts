export {};
'use strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const root = join(__dirname, '..', '..');
const publicDir = join(root, 'public');
const html = readFileSync(join(publicDir, 'index.html'), 'utf8');
const shellAssets = [...html.matchAll(/(?:src|href)="((?:(?:src|vendor)\/(?:[\w-]+\/)*[\w.-]+\.js|[\w-]+\.css))"/g)];
const assets = new Map<string, readonly [string, string]>([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/vendor/katex/katex.min.js', ['vendor/katex/katex.min.js', 'text/javascript; charset=utf-8']],
  ['/vendor/katex/katex.min.css', ['vendor/katex/katex.min.css', 'text/css; charset=utf-8']],
  ['/vendor/mermaid/mermaid.min.js', ['vendor/mermaid/mermaid.min.js', 'text/javascript; charset=utf-8']],
]);
assets.set('/public/markdown-preview-pro.model.json', ['markdown-preview-pro.model.json', 'application/json; charset=utf-8']);
assets.set('/markdown-preview-pro.model.json', ['markdown-preview-pro.model.json', 'application/json; charset=utf-8']);
for (const [,file] of shellAssets) {
  const type = file.endsWith('.css') ? 'text/css' : 'text/javascript';
  assets.set('/' + file, [file, type + '; charset=utf-8']);
}
for (const file of ['DOMPurify-LICENSE', 'katex/KaTeX-LICENSE', 'mermaid/Mermaid-LICENSE'])
  assets.set('/vendor/' + file, ['vendor/' + file, 'text/plain; charset=utf-8']);
// KaTeX font files are enumerated from the generated vendor folder so the allowlist stays exact.
try {
  for (const font of readdirSync(join(publicDir, 'vendor/katex/fonts')).filter(name => name.endsWith('.woff2')))
    assets.set('/vendor/katex/fonts/' + font, ['vendor/katex/fonts/' + font, 'font/woff2']);
} catch { /* Fonts are optional until the first build creates them. */ }
const config = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')) as {
  headers: Array<{source:string; headers:Array<{key:string;value:string}>}>;
};
function deliveryHeaders() {
  const group = config.headers.find(group => group.source === '/(.*)');
  if (!group) throw new Error('Missing static delivery headers');
  return group.headers;
}
const headers = deliveryHeaders();
function createAppServer() {
  return createServer(async (request, response) => {
    for (const {key,value} of headers) response.setHeader(key, value);
    response.setHeader('Cache-Control', 'no-store');
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(request.headers.host || '')) {
      response.writeHead(403).end('Forbidden host'); return;
    }
    if (!['GET', 'HEAD'].includes(request.method || '')) {
      response.setHeader('Allow', 'GET, HEAD'); response.writeHead(405).end(); return;
    }
    let asset;
    try { asset = assets.get(new URL(request.url || '/', 'http://localhost').pathname); }
    catch { response.writeHead(400).end(); return; }
    if (!asset) { response.writeHead(404).end('Not found'); return; }
    try {
      const bytes = await readFile(join(publicDir, asset[0]));
      response.setHeader('Content-Type', asset[1]);
      response.writeHead(200).end(request.method === 'HEAD' ? undefined : bytes);
    } catch { response.writeHead(500).end('Asset unavailable. Run npm run build.'); }
  });
}
module.exports = { createAppServer };
if (require.main === module) {
  const port = Number(process.env.PORT || 4175);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT.');
  const server = createAppServer();
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  server.on('error', (error:NodeJS.ErrnoException) => {
    process.stderr.write(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. An older copy of the server is probably still running: stop it (Ctrl+C in its terminal) and start again, or set PORT to another number.\n` : 'Cannot start the local server. Check PORT.\n');
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => process.stdout.write(`http://127.0.0.1:${port}\n`));
}
