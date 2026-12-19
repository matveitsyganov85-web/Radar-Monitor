'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { createLoginUi } = require('./login-ui');
const { observeCodeRequests } = require('./auth-diagnostics');
const { selectPhoneOrQr, createQrImage } = require('./qr-login');
const { matchSavedResult } = require('./filter');
const { giftPreview } = require('./gift-preview');
const { collectCredentials, validConfig, describeError } = require('./credentials');
const { SearchEngine } = require('./engine');
const { allowedHost, allowedOrigin, authorized } = require('./access');
const { resolveDataDir, initializeStorage } = require('./storage');

const root = __dirname;
const demo = process.argv.includes('--demo');
const dataDir = resolveDataDir(root, { demo });
const remote = process.argv.includes('--remote');
const remotePassword = remote ? crypto.randomBytes(18).toString('base64url') : null;
const port = Number(process.env.PORT || 8787);
const token = crypto.randomBytes(32).toString('hex');
let startupStage = 'подготовка папки приложения';
let loginUi = null;
let loginCloseTimer = null;

function writePrivate(name, content) {
  const file = path.join(dataDir, name);
  const temp = file + '.tmp';
  fs.writeFileSync(temp, content, { mode: 0o600 });
  fs.renameSync(temp, file);
}
async function authenticate() {
  const { TelegramClient } = require('teleproto');
  const { StringSession } = require('teleproto/sessions');
  const configPath = path.join(dataDir, 'config.json');
  startupStage = 'открытие страницы входа на порту 8786';
  loginUi = await createLoginUi();
  console.log('\nДля входа открой в браузере: http://127.0.0.1:8786');
  console.log('Данные вводятся на этой странице. В консоли ничего вводить не нужно.\n');
  const ask = (label, hidden) => loginUi.ask(label, hidden);
  let config;
  if (fs.existsSync(configPath)) {
    try { config = JSON.parse(fs.readFileSync(configPath, 'utf8')); }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    if (!validConfig(config)) console.log('Сохранённые данные API имеют неверный формат. Введи их заново.');
  }
  if (!validConfig(config)) {
    console.log('\nПервый вход. Данные вводятся только на этом компьютере.');
    config = await collectCredentials(ask, message => { console.log(message); loginUi.report(message); });
  }
  startupStage = 'загрузка сохранённого сеанса Telegram';
  const sessionPath = path.join(dataDir, 'session.txt');
  const session = fs.existsSync(sessionPath) ? fs.readFileSync(sessionPath, 'utf8').trim() : '';
  const client = new TelegramClient(new StringSession(session), config.apiId, config.apiHash, {
    connectionRetries: 5, requestRetries: 1, floodSleepThreshold: 0, autoReconnect: true
  });
  client.setLogLevel('none');
  observeCodeRequests(client, event => { console.log(event.text); loginUi.setDelivery(event); });
  startupStage = 'подключение и вход в Telegram';
  await client.start({
    phoneNumber: () => selectPhoneOrQr(loginUi),
    qrCode: async ({ token, expires }) => { loginUi.showQr(await createQrImage(token), expires); },
    phoneCode: () => ask('Код входа Telegram (скрытый ввод): ', true),
    password: () => ask('Пароль двухэтапной проверки (скрытый ввод): ', true),
    emailAddress: () => ask('Telegram запросил email для входа: '),
    emailVerification: async () => ({ type: 'code', code: await ask('Код из письма Telegram (скрытый ввод): ', true) }),
    onError: error => {
      console.error(describeError(error));
      loginUi.report(describeError(error));
      if (error.seconds) return true;
      if (/^(PHONE_CODE_INVALID|PHONE_CODE_EMPTY|PASSWORD_HASH_INVALID|EMAIL_CODE_INVALID|PHONE_NUMBER_INVALID)$/.test(error.errorMessage || '')) {
        return false;
      }
      return true;
    }
  });
  startupStage = 'сохранение сеанса на ноутбуке';
  writePrivate('config.json', JSON.stringify(config));
  writePrivate('session.txt', client.session.save());
  return client;
}

async function loadChats(client) {
  const chats = [];
  console.log('Загружаю список групп и каналов…');
  for await (const dialog of client.iterDialogs({})) {
    if (dialog.isGroup || dialog.isChannel) chats.push({ id: dialog.id.toString(), title: dialog.title || 'Без названия',
      username: dialog.entity.username || null, entity: dialog.inputEntity });
  }
  return chats.sort((a, b) => a.title.localeCompare(b.title, 'ru'));
}
function validateOptions(body) {
  if (!['history', 'live'].includes(body.kind) || !['mixed', 'sale', 'links'].includes(body.mode)) throw new Error('Неверный режим поиска.');
  if (!Array.isArray(body.chatIds) || body.chatIds.length > 100 || !body.chatIds.every(id => typeof id === 'string')) throw new Error('Выбери не более 100 чатов.');
  if (!Array.isArray(body.keywords) || body.keywords.length > 30 || !body.keywords.every(x => typeof x === 'string' && x.length <= 100)) throw new Error('Допустимо до 30 ключевых слов по 100 символов.');
  if (body.kind === 'history' && (!Number.isFinite(body.from) || !Number.isFinite(body.to) || body.from >= body.to || body.to > Date.now() + 60000)) throw new Error('Проверь начало и конец периода. Конец не должен быть в будущем.');
  if (body.kind === 'live' && (!Number.isInteger(body.minutes) || body.minutes < 1 || body.minutes > 1440)) throw new Error('Укажи длительность от 1 до 1440 минут.');
  const maxPerChat = Number(body.maxPerChat ?? 10000);
  if (!Number.isInteger(maxPerChat) || maxPerChat < 100 || maxPerChat > 100000) throw new Error('Лимит должен быть от 100 до 100000 сообщений на чат.');
  return { ...body, maxPerChat };
}
async function bodyJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 32768) throw new Error('Слишком большой запрос.');
  }
  return JSON.parse(body || '{}');
}
function send(res, status, value) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); }

async function main() {
  const migrated = initializeStorage(root, dataDir);
  if (migrated.length) console.log('Сохранённые данные перенесены в постоянную папку Radar Monitor.');
  let client;
  let chats;
  if (demo) {
    chats = [{ id: '-1001234567890', title: 'Демонстрационный чат', username: null, entity: {} }];
    client = { connected: true, async *iterMessages() {
      yield { id: 1, date: Math.floor(Date.now() / 1000) - 60, message: 'Продам NFT подарок с профиля: https://t.me/nft/BigYear-26697' };
    }, addEventHandler() {}, removeEventHandler() {}, async disconnect() {} };
  } else {
    startupStage = 'ввод данных API';
    client = await authenticate();
    startupStage = 'загрузка списка чатов';
    chats = await loadChats(client);
  }
  let saveTimer;
  const resultsName = demo ? 'demo-results.json' : 'results.json';
  const deletedName = demo ? 'demo-deleted-results.json' : 'deleted-results.json';
  let deleted = [];
  try {
    const file = path.join(dataDir, deletedName);
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(saved)) throw new Error('Invalid deleted results');
      deleted = saved;
    }
  } catch { console.log('Не удалось прочитать список удалённых объявлений.'); }
  let pendingResults;
  const flush = () => { if (pendingResults) { writePrivate(resultsName, JSON.stringify(pendingResults)); pendingResults = null; } };
  const engine = new SearchEngine(client, chats, results => {
    pendingResults = results;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { flush(); } catch { console.error('Не удалось сохранить результаты на диск.'); } }, 300);
  }, { deleted, saveDeleted: values => writePrivate(deletedName, JSON.stringify(values)) });
  try {
    const file = path.join(dataDir, resultsName);
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      engine.restoreResults(saved.filter(item => matchSavedResult(item)));
      if (engine.results.length !== saved.length) writePrivate(resultsName, JSON.stringify(engine.results));
    }
  } catch { console.log('Не удалось прочитать сохранённые результаты.'); }
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: https://*.telesco.pe https://nft.fragment.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (!allowedHost(req.headers.host, port, remote)) return send(res, 403, { error: 'Этот адрес доступа не разрешён.' });
    if (!allowedOrigin(req.headers.origin, req.headers.host, port, remote)) return send(res, 403, { error: 'Чужой источник запроса.' });
    if (remote && !authorized(req.headers.authorization, remotePassword)) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Radar Monitor", charset="UTF-8"');
      return send(res, 401, { error: 'Введи логин и пароль из окна программы.' });
    }
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    try {
      if (url.pathname.startsWith('/api/')) {
        if (req.headers['x-radar-token'] !== token) return send(res, 403, { error: 'Обнови страницу приложения.' });
        if (req.method === 'GET' && url.pathname === '/api/gift-preview') {
          return send(res, 200, await giftPreview(url.searchParams.get('slug') || ''));
        }
        if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, {
          job: engine.state(), demo, connected: !!client.connected,
          chats: chats.map(({ entity, ...chat }) => chat), count: engine.results.length
        });
        if (req.method === 'GET' && url.pathname === '/api/results') {
          const offset = Math.max(0, Math.min(5000, Number(url.searchParams.get('offset')) || 0));
          const growth = url.searchParams.has('previousTotal')
            ? Math.max(0, engine.results.length - (Number(url.searchParams.get('previousTotal')) || 0)) : 0;
          const limit = Math.max(1, Math.min(5000, (Number(url.searchParams.get('limit')) || 100) + growth));
          return send(res, 200, { results: engine.results.slice(offset, offset + limit), total: engine.results.length });
        }
        if (req.method === 'POST' && url.pathname === '/api/start') {
          const options = validateOptions(await bodyJson(req));
          if (demo && options.kind === 'live') throw new Error('В демо доступен поиск за период. Для новых сообщений подключи Telegram.');
          if (!client.connected) throw new Error('Нет подключения к Telegram. Подожди восстановления соединения.');
          return send(res, 200, { job: engine.start(options) });
        }
        if (req.method === 'POST' && url.pathname === '/api/stop') { engine.stop(); return send(res, 200, { job: engine.state() }); }
        if (req.method === 'POST' && url.pathname === '/api/clear') { engine.clear(); return send(res, 200, { ok: true }); }
        if (req.method === 'POST' && url.pathname === '/api/remove') {
          const body = await bodyJson(req);
          if (typeof body.key !== 'string' || body.key.length > 100) throw new Error('Неверный идентификатор сообщения.');
          const removed = engine.remove(body.key);
          return send(res, 200, { removed, count: engine.results.length, job: engine.state() });
        }
        return send(res, 404, { error: 'Неизвестная команда.' });
      }
      if (req.method !== 'GET') return send(res, 405, { error: 'Метод не поддерживается.' });
      const files = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/results-view.js': ['results-view.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
      const file = files[url.pathname];
      if (!file) return send(res, 404, { error: 'Страница не найдена.' });
      let content = fs.readFileSync(path.join(root, 'public', file[0]), 'utf8');
      if (file[0] === 'index.html') content = content.replace('__RADAR_TOKEN__', token);
      res.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8` }); res.end(content);
    } catch (error) { send(res, 400, { error: error instanceof SyntaxError ? 'Неверный формат запроса.' : error.message }); }
  });
  server.on('error', () => { console.error(`Не удалось открыть порт ${port}. Закрой другую копию приложения.`); client.disconnect().finally(() => process.exit(1)); });
  server.listen(port, '127.0.0.1', () => {
    console.log(`\nRadar Monitor${demo ? ' · ДЕМО' : ''}\nОткрой http://127.0.0.1:${port}\nДля остановки программы нажми Ctrl+C.\n`);
    if (remote) console.log(`Доступ с телефона включён. Логин: radar\nПароль: ${remotePassword}\nПароль сменится при следующем запуске. Инструкция по туннелю — в README.md.\n`);
    if (loginUi) { loginUi.finish(`http://127.0.0.1:${port}`); loginCloseTimer = setTimeout(() => loginUi.close(), 5 * 60000); }
  });
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    engine.stop(); clearTimeout(saveTimer);
    clearTimeout(loginCloseTimer);
    if (loginUi) await loginUi.close();
    try { flush(); } catch { console.error('Не удалось сохранить результаты.'); }
    server.close();
    await client.disconnect(); process.exit(0);
  };
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
}
if (require.main === module) main().catch(error => {
  console.error(`\nНе удалось запустить Radar. Шаг: ${startupStage}.`);
  console.error(describeError(error));
  if (loginUi) loginUi.close().finally(() => process.exit(1));
  else process.exit(1);
});
module.exports = { validateOptions };
