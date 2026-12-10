'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const net = require('node:net');
const { spawnSync, spawn } = require('node:child_process');
const { resolveDataDir, initializeStorage } = require('./storage');

function validateSource(source) {
  if (!source?.repository) return null;
  if (!/^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i.test(source.repository)) throw new Error('Неверный адрес репозитория обновлений.');
  if (!/^[a-z0-9_.\/-]+$/i.test(source.branch || 'main') || (source.branch || '').includes('..')) throw new Error('Неверная ветка обновлений.');
  return { repository: source.repository, branch: source.branch || 'main' };
}
function git(args, cwd, quiet = false) {
  return spawnSync(process.platform === 'win32' ? 'git.exe' : 'git', args, {
    cwd, stdio: quiet ? 'pipe' : 'inherit', timeout: 60000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  });
}
function installDirectory() {
  const parent = process.platform === 'win32' ? process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Caches') : process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  return path.join(parent, 'RadarMonitor', 'app');
}
function updateCheckout(directory, source, runGit = git) {
  const url = `https://github.com/${source.repository}.git`;
  fs.mkdirSync(path.dirname(directory), { recursive: true });
  if (!fs.existsSync(path.join(directory, '.git'))) {
    if (fs.existsSync(directory) && fs.readdirSync(directory).length) throw new Error('Папка установки занята другими файлами. Обновление не применено.');
    if (runGit(['clone', '--depth', '1', '--branch', source.branch, '--', url, directory], path.dirname(directory)).status !== 0) throw new Error('Не удалось скачать Radar Monitor с GitHub.');
    return true;
  }
  const origin = runGit(['remote', 'get-url', 'origin'], directory, true);
  if (origin.status !== 0 || origin.stdout.toString().trim().toLowerCase() !== url.toLowerCase()) throw new Error('Источник установленной программы отличается. Чужие файлы не изменены.');
  const branch = runGit(['branch', '--show-current'], directory, true);
  if (branch.status !== 0 || branch.stdout.toString().trim() !== source.branch) throw new Error('Ветка установленной программы отличается от источника обновлений.');
  return runGit(['pull', '--ff-only', 'origin', source.branch], directory).status === 0;
}
function installDependencies(directory) {
  const lock = fs.readFileSync(path.join(directory, 'package-lock.json'));
  const digest = crypto.createHash('sha256').update(lock).digest('hex');
  const marker = path.join(directory, 'node_modules', '.radar-dependencies');
  if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === digest) return;
  console.log('Устанавливаю зависимости. Подожди…');
  const command = process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : 'npm';
  const args = process.platform === 'win32' ? ['/d', '/s', '/c', 'npm.cmd ci --no-audit --no-fund'] : ['ci', '--no-audit', '--no-fund'];
  const result = spawnSync(command, args, { cwd: directory, stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Не удалось установить зависимости. Проверь сообщение npm выше.');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, digest);
}
async function portBusy(port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let done = false;
    const finish = value => { if (!done) { done = true; socket.destroy(); resolve(value); } };
    socket.once('connect', () => finish(true)); socket.once('error', () => finish(false));
    socket.setTimeout(800, () => finish(false));
  });
}
async function main() {
  const root = __dirname;
  const demo = process.argv.includes('--demo');
  const dataDir = resolveDataDir(root, { demo });
  const copied = initializeStorage(root, dataDir);
  if (copied.length) console.log('Сохранённые данные перенесены в постоянную папку Radar Monitor.');
  if (await portBusy(Number(process.env.PORT || 8787)) || (!demo && await portBusy(8786))) {
    console.log('Программа уже запущена или её порт занят. Закрой предыдущее окно перед обновлением.'); return;
  }
  let directory = root;
  const source = validateSource(JSON.parse(fs.readFileSync(path.join(root, 'update-source.json'), 'utf8')));
  if (source && !demo) {
    if (git(['--version'], root, true).status !== 0) {
      console.log('Для автообновления установи Git: https://git-scm.com/download/win');
      console.log('Пока запускаю локальную версию.');
    } else {
      console.log('Проверяю обновления Radar Monitor…');
      try {
        const candidate = installDirectory();
        const updated = updateCheckout(candidate, source);
        directory = candidate;
        if (!updated) console.log('Обновление не применилось. Запускаю сохранённую установленную версию.');
      } catch (error) {
        console.log(error.message);
        console.log('Источник обновлений пока недоступен. Запускаю локальную версию.');
      }
    }
  } else if (!demo) console.log('Источник автообновления пока не подключён. Запускаю локальную версию.');
  installDependencies(directory);
  const child = spawn(process.execPath, ['server.js', ...process.argv.slice(2)], { cwd: directory,
    stdio: 'inherit', env: { ...process.env, RADAR_DATA_DIR: dataDir } });
  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');
  process.once('SIGINT', interrupt); process.once('SIGTERM', terminate);
  child.on('error', () => { console.error('Не удалось запустить программу.'); process.exitCode = 1; });
  child.on('exit', code => {
    process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', terminate);
    process.exitCode = code || 0;
  });
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { validateSource, updateCheckout, installDependencies };
