'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

async function createLoginUi(port = 8786) {
  const token = crypto.randomBytes(32).toString('hex');
  let step = null;
  let pending = null;
  let sequence = 0;
  let notice = '';
  let status = 'waiting';
  let appUrl = null;
  let delivery = null;
  let qr = null;
  let qrEnabled = false;
  const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  function json(res, code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (!allowedHosts.includes(req.headers.host)) return json(res, 403, { error: 'Вход разрешён только на этом ноутбуке.' });
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Чужой источник запроса.' });
    try {
      if (req.url.startsWith('/api/')) {
        if (req.headers['x-radar-token'] !== token) return json(res, 403, { error: 'Обнови страницу входа.' });
        if (req.method === 'GET' && req.url === '/api/state') return json(res, 200, { step, notice, status, appUrl, delivery, qr });
        if (req.method === 'POST' && req.url === '/api/answer') {
          let raw = '';
          for await (const chunk of req) { raw += chunk; if (raw.length > 8192) return json(res, 413, { error: 'Слишком большой ввод.' }); }
          const body = JSON.parse(raw);
          if (!pending || body.id !== step?.id) return json(res, 409, { error: 'Этот шаг уже завершён. Обнови состояние страницы.' });
          if (typeof body.value !== 'string' || body.value.length > 1024 || !body.value.trim()) return json(res, 400, { error: 'Заполни поле перед продолжением.' });
          if (step.kind === 'method' && !['qr', 'phone'].includes(body.value)) return json(res, 400, { error: 'Выбери вход по QR или номеру телефона.' });
          qrEnabled = step.kind === 'method' && body.value === 'qr';
          const resolve = pending;
          pending = null; step = null; notice = ''; status = 'working';
          json(res, 200, { ok: true });
          resolve(body.value.trim());
          return;
        }
        return json(res, 404, { error: 'Неизвестная команда.' });
      }
      if (req.method !== 'GET') return json(res, 405, { error: 'Метод не поддерживается.' });
      const files = { '/': ['login.html', 'text/html'], '/login.js': ['login.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
      const item = files[req.url];
      if (!item) return json(res, 404, { error: 'Страница не найдена.' });
      const content = fs.readFileSync(path.join(__dirname, 'public', item[0]), 'utf8').replace('__RADAR_TOKEN__', token);
      res.writeHead(200, { 'Content-Type': `${item[1]}; charset=utf-8` }); res.end(content);
    } catch { json(res, 400, { error: 'Не удалось обработать ввод. Повтори попытку.' }); }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  function ask(label, hidden = false, kind = 'input') {
    if (pending) throw new Error('LOGIN_PROMPT_BUSY');
    qrEnabled = false; qr = null;
    step = { id: ++sequence, label, hidden, kind }; status = 'waiting';
    return new Promise(resolve => { pending = resolve; });
  }
  return {
    ask,
    chooseMethod() { delivery = null; return ask('Выбери способ входа', false, 'method'); },
    showQr(dataUrl, expires) {
      if (!qrEnabled || pending || ['ready', 'error'].includes(status)) return;
      qr = { image: dataUrl, expires: Number(expires) * 1000 };
      status = 'qr'; notice = 'Открой Telegram на телефоне и отсканируй этот QR-код для входа.';
    },
    report(message) { notice = message; },
    setDelivery(event) { delivery = event; },
    finish(url = 'http://127.0.0.1:8787') { step = null; qr = null; qrEnabled = false; status = 'ready'; appUrl = url; notice = 'Вход выполнен. Приложение готово.'; },
    fail(message) { notice = message; status = 'error'; step = null; qr = null; qrEnabled = false; },
    close() { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); }
  };
}
module.exports = { createLoginUi };
