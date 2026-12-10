const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveDataDir, initializeStorage } = require('../storage');

test('Windows login data lives outside the extracted app and supports an explicit data directory', () => {
  const options = { platform: 'win32', home: '/home/test', env: { APPDATA: '/roaming' } };
  assert.equal(resolveDataDir('/app1', options), path.join('/roaming', 'RadarMonitor'));
  assert.equal(resolveDataDir('/app2', options), resolveDataDir('/app1', options));
  assert.equal(resolveDataDir('/app', { demo: true, env: {} }), path.join('/app', 'data'));
  assert.equal(resolveDataDir('/app', { ...options, env: { RADAR_DATA_DIR: '/explicit-data' } }), path.resolve('/explicit-data'));
});

test('legacy login migrates once; another extracted archive and deleting a session never overwrite or restore it', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-storage-'));
  try {
    const app = path.join(temp, 'app1');
    const second = path.join(temp, 'app2');
    const saved = path.join(temp, 'persistent');
    for (const root of [app, second]) fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.writeFileSync(path.join(app, 'data', 'config.json'), '{"apiId":42}');
    fs.writeFileSync(path.join(app, 'data', 'session.txt'), 'synthetic-session-a');
    fs.writeFileSync(path.join(app, 'data', 'results.json'), '[]');
    assert.deepEqual(initializeStorage(app, saved), ['config.json', 'session.txt', 'results.json']);
    assert.equal(fs.readFileSync(path.join(saved, 'session.txt'), 'utf8'), 'synthetic-session-a');
    assert.ok(fs.existsSync(path.join(app, 'data', 'session.txt')), 'legacy copy is retained');
    fs.writeFileSync(path.join(second, 'data', 'session.txt'), 'synthetic-session-b');
    assert.deepEqual(initializeStorage(second, saved), []);
    assert.equal(fs.readFileSync(path.join(saved, 'session.txt'), 'utf8'), 'synthetic-session-a');
    fs.unlinkSync(path.join(saved, 'session.txt'));
    initializeStorage(app, saved);
    assert.equal(fs.existsSync(path.join(saved, 'session.txt')), false, 'intentional logout must not resurrect old sessions');
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('an existing persistent account is never mixed with another legacy account', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-storage-'));
  try {
    const app = path.join(temp, 'app');
    const saved = path.join(temp, 'persistent');
    fs.mkdirSync(path.join(app, 'data'), { recursive: true }); fs.mkdirSync(saved);
    fs.writeFileSync(path.join(saved, 'config.json'), '{"apiId":1}');
    fs.writeFileSync(path.join(saved, 'session.txt'), 'existing-session');
    fs.writeFileSync(path.join(app, 'data', 'session.txt'), 'other-session');
    assert.deepEqual(initializeStorage(app, saved), []);
    assert.equal(fs.readFileSync(path.join(saved, 'session.txt'), 'utf8'), 'existing-session');
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});
