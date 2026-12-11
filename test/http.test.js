const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
function rawStatus(port, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: '/api/state', headers }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject); req.end();
  });
}

test('HTTP: private tunnel access, CSRF, history result, clear', async () => {
  const port = 18789;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-http-'));
  const child = spawn(process.execPath, ['server.js', '--demo', '--remote'], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), RADAR_DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 100 && !/Пароль: ([\w-]+)/.test(output); i++) await delay(50);
    const password = output.match(/Пароль: ([\w-]+)/)?.[1];
    assert.ok(password, 'server ready');
    const headers = { Authorization: 'Basic ' + Buffer.from(`radar:${password}`).toString('base64') };
    assert.equal((await fetch(base)).status, 401);
    const page = await fetch(base, { headers });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes('src="/results-view.js"'));
    assert.equal((await fetch(base + '/results-view.js', { headers })).status, 200);
    const token = html.match(/name="radar-token" content="([a-f0-9]+)"/)?.[1];
    assert.ok(token);
    assert.equal((await fetch(base + '/api/state', { headers })).status, 403);
    Object.assign(headers, { 'X-Radar-Token': token, 'Content-Type': 'application/json' });
    assert.equal((await fetch(base + '/api/state', { headers: { ...headers, Origin: 'https://evil.example' } })).status, 403);
    assert.equal(await rawStatus(port, { ...headers, Host: 'test.trycloudflare.com', Origin: 'https://test.trycloudflare.com' }), 200);
    assert.equal(await rawStatus(port, { ...headers, Host: 'evil.example' }), 403);
    const state = await (await fetch(base + '/api/state', { headers })).json();
    await fetch(base + '/api/clear', { method: 'POST', headers, body: '{}' });
    const options = { chatIds: [state.chats[0].id], kind: 'history', mode: 'mixed', keywords: [], from: Date.now() - 86400000, to: Date.now(), maxPerChat: 100 };
    const start = await fetch(base + '/api/start', { method: 'POST', headers, body: JSON.stringify(options) });
    assert.equal(start.status, 200);
    let status;
    for (let i = 0; i < 20; i++) {
      status = await (await fetch(base + '/api/state', { headers })).json();
      if (status.job.status === 'done') break;
      await delay(10);
    }
    assert.equal(status.job.status, 'done');
    const results = await (await fetch(base + '/api/results', { headers })).json();
    assert.equal(results.total, 1);
    assert.equal(results.results[0].links[0], 'https://t.me/nft/BigYear-26697');
    const removed = await fetch(base + '/api/remove', { method: 'POST', headers, body: JSON.stringify({ key: results.results[0].key }) });
    const removal = await removed.json();
    assert.equal(removal.removed, true);
    assert.equal(removal.count, 0);
    assert.equal(removal.job.found, 0);
    assert.equal((await (await fetch(base + '/api/state', { headers })).json()).job.found, 0);
    assert.equal((await (await fetch(base + '/api/results', { headers })).json()).total, 0);
    await fetch(base + '/api/clear', { method: 'POST', headers, body: '{}' });
    assert.equal((await (await fetch(base + '/api/results', { headers })).json()).total, 0);
  } finally {
    const exited = new Promise(resolve => child.once('exit', resolve));
    if (child.exitCode === null) { child.kill('SIGTERM'); await exited; }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
