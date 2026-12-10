'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function resolveDataDir(root, { platform = process.platform, env = process.env, home = os.homedir(), demo = false } = {}) {
  if (env.RADAR_DATA_DIR) return path.resolve(env.RADAR_DATA_DIR);
  if (demo) return path.join(root, 'data');
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'RadarMonitor');
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'RadarMonitor');
  return path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'radar-monitor');
}

function initializeStorage(root, dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const legacy = path.join(root, 'data');
  const marker = path.join(dataDir, 'storage-v1.json');
  if (path.resolve(legacy) === path.resolve(dataDir) || fs.existsSync(marker)) return [];
  const accountExists = ['config.json', 'session.txt'].some(name => fs.existsSync(path.join(dataDir, name)));
  const copied = [];
  if (!accountExists) {
    for (const name of ['config.json', 'session.txt', 'results.json']) {
      const source = path.join(legacy, name);
      const destination = path.join(dataDir, name);
      if (fs.existsSync(source) && !fs.existsSync(destination)) {
        fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
        fs.chmodSync(destination, 0o600);
        copied.push(name);
      }
    }
  }
  fs.writeFileSync(marker, JSON.stringify({ migratedAt: new Date().toISOString() }), { mode: 0o600 });
  return copied;
}
module.exports = { resolveDataDir, initializeStorage };
