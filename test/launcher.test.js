const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { validateSource, updateCheckout } = require('../launcher');

test('update source accepts one GitHub repository and rejects malformed repository or branch', () => {
  assert.equal(validateSource({ repository: null }), null);
  assert.deepEqual(validateSource({ repository: 'owner/Radar-Monitor' }), { repository: 'owner/Radar-Monitor', branch: 'main' });
  for (const repository of ['../other', 'owner/repo;command', 'https://other.example/repo', '-x/repo']) assert.throws(() => validateSource({ repository }));
  assert.throws(() => validateSource({ repository: 'owner/repo', branch: '../other' }));
});

test('real Git checkout updates code, preserves separate session, refuses conflicting edits and wrong origin', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-updater-'));
  function run(args, cwd = temp) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, 'local Git fixture must succeed: ' + result.stderr);
    return result;
  }
  try {
    const remote = path.join(temp, 'remote.git');
    const writer = path.join(temp, 'writer');
    const installation = path.join(temp, 'installed');
    const session = path.join(temp, 'persistent-session.txt');
    fs.writeFileSync(session, 'synthetic-persistent-session');
    run(['init', '--bare', '--initial-branch=main', remote]);
    run(['init', '--initial-branch=main', writer]);
    run(['config', 'user.name', 'Radar Test'], writer); run(['config', 'user.email', 'radar@example.invalid'], writer);
    run(['remote', 'add', 'origin', remote], writer);
    const pushVersion = content => {
      fs.writeFileSync(path.join(writer, 'version.txt'), content);
      run(['add', 'version.txt'], writer); run(['commit', '-m', content], writer); run(['push', 'origin', 'main'], writer);
    };
    pushVersion('version-one');
    const source = { repository: 'owner/Radar-Monitor', branch: 'main' };
    const url = 'https://github.com/owner/Radar-Monitor.git';
    const localGit = (args, cwd) => spawnSync('git', ['clone', 'pull'].includes(args[0])
      ? ['-c', `url.${remote}.insteadOf=${url}`, ...args] : args, { cwd, encoding: 'utf8' });
    assert.equal(updateCheckout(installation, source, localGit), true);
    assert.equal(fs.readFileSync(path.join(installation, 'version.txt'), 'utf8'), 'version-one');
    pushVersion('version-two');
    assert.equal(updateCheckout(installation, source, localGit), true);
    assert.equal(fs.readFileSync(path.join(installation, 'version.txt'), 'utf8'), 'version-two');
    assert.equal(fs.readFileSync(session, 'utf8'), 'synthetic-persistent-session');
    fs.writeFileSync(path.join(installation, 'version.txt'), 'local-edit');
    pushVersion('version-three');
    assert.equal(updateCheckout(installation, source, localGit), false);
    assert.equal(fs.readFileSync(path.join(installation, 'version.txt'), 'utf8'), 'local-edit');
    assert.equal(fs.readFileSync(session, 'utf8'), 'synthetic-persistent-session');
    run(['remote', 'set-url', 'origin', 'https://github.com/other/project.git'], installation);
    assert.throws(() => updateCheckout(installation, source, localGit), /Источник/);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});
