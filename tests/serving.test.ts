export {};
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { once } = require('node:events');
const { promisify } = require('node:util');
const { createAppServer } = require('../tools/server');
const ROOT = join(__dirname, '../..');

test('every script and stylesheet that index.html loads is served by the app server and exists after a build', async () => {
  const html = readFileSync(join(ROOT, 'public/index.html'), 'utf8');
  const assets = [...html.matchAll(/(?:src|href)="((?:src|vendor)\/[^"]+|[\w-]+\.css)"/g)].map(m => m[1]);
  assert.ok(assets.length > 30, 'expected many assets, found ' + assets.length);
  const server = createAppServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const missing:string[] = [];
    assets.push('vendor/katex/katex.min.js', 'vendor/katex/katex.min.css', 'vendor/katex/KaTeX-LICENSE',
      'vendor/katex/fonts/KaTeX_Main-Regular.woff2', 'vendor/mermaid/mermaid.min.js',
      'vendor/mermaid/Mermaid-LICENSE', 'vendor/DOMPurify-LICENSE');
    for (const asset of assets) {
      const response = await fetch(base + '/' + asset);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('x-frame-options'), 'DENY');
      if (response.status !== 200) { missing.push(asset + ' -> ' + response.status); continue; }
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync(join(ROOT, 'public', asset)));
    }
    assert.deepEqual(missing, []);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('restart refuses an occupied port and keeps an unrelated Node listener reachable', { timeout:10000 }, async () => {
  const listener = spawn(process.execPath, ['-e',
    "const app=require('node:http').createServer((_,res)=>res.end('unrelated')); app.listen(0,'127.0.0.1',()=>console.log(app.address().port))"],
    { stdio:['ignore','pipe','inherit'] });
  const exit = once(listener, 'exit');
  try {
    const [output] = await once(listener.stdout, 'data');
    const port = Number(String(output).trim());
    const run = promisify(execFile);
    await assert.rejects(run(process.execPath, [join(__dirname, '../tools/restart.js')],
      { timeout:4000, env:{ ...process.env, PORT:String(port) } }), /already in use/);
    assert.equal(await (await fetch('http://127.0.0.1:' + port)).text(), 'unrelated');
  } finally { listener.kill(); await exit; }
});

test('removed features leave no script behind in the page or server', async () => {
  const html = readFileSync(join(ROOT, 'public/index.html'), 'utf8');
  assert.doesNotMatch(html, /history\.js|historyDialog|openHistory/);
  const server = createAppServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { assert.equal((await fetch('http://127.0.0.1:' + server.address().port + '/src/editor/history.js')).status, 404); }
  finally { await new Promise(resolve => server.close(resolve)); }
});
