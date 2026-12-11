'use strict';
const { matchMessage, messageLink, extractGiftLinks } = require('./filter');

function exactMessageKey(item) {
  const text = item.text ?? item.message ?? '';
  // Keep different gift targets distinct when Telegram hides the URL behind
  // identical visible text. Do not normalize whitespace, case or punctuation.
  const visible = new Set(extractGiftLinks({ message: text }).map(url => url.toLowerCase()));
  const urls = [...new Set((item.linkEntities || item.entities || []).flatMap(entity => entity.url
    ? extractGiftLinks({ entities: [entity] }).map(url => url.toLowerCase()) : []).filter(url => !visible.has(url)))].sort();
  return JSON.stringify([text, urls]);
}

class SearchEngine {
  constructor(client, chats, save) {
    this.client = client;
    this.chats = chats;
    this.save = save;
    this.results = [];
    this.keys = new Set();
    this.textKeys = new Set();
    this.job = null;
    this.timer = null;
  }
  add(message, chat, options, job) {
    if (job.cancelled) return;
    const match = matchMessage(message, options);
    const key = `${chat.id}:${message.id}`;
    const textKey = exactMessageKey(message);
    if (!match || this.keys.has(key) || this.textKeys.has(textKey)) return;
    this.keys.add(key);
    this.textKeys.add(textKey);
    const result = { key, id: message.id, chatId: chat.id, chat: chat.title,
      date: Number(message.date) * 1000, text: message.message || '', url: messageLink(chat, message.id),
      linkEntities: (message.entities || []).filter(entity => entity.url).map(entity => ({ url: entity.url, offset: entity.offset, length: entity.length })), ...match };
    let lo = 0, hi = this.results.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (this.results[mid].date >= result.date) lo = mid + 1; else hi = mid; }
    this.results.splice(lo, 0, result);
    if (this.results.length > 5000) {
      const removed = this.results.pop(); this.keys.delete(removed.key); this.textKeys.delete(exactMessageKey(removed));
    }
    job.found++;
    this.save(this.results);
  }
  busy() { return this.job && ['running', 'stopping'].includes(this.job.status); }
  start(options) {
    if (this.busy()) throw new Error('Сначала останови текущий поиск.');
    const selected = this.chats.filter(chat => options.chatIds.includes(chat.id));
    if (!selected.length) throw new Error('Выбери хотя бы один чат.');
    const job = { status: 'running', kind: options.kind, startedAt: Date.now(), scanned: 0, found: 0,
      currentChat: '', completedChats: 0, totalChats: selected.length, cancelled: false, warnings: [] };
    this.job = job;
    if (options.kind === 'live') {
      const { NewMessage } = require('teleproto/events');
      const byId = new Map(selected.map(chat => [chat.id, chat]));
      job.handler = event => {
        if (job.cancelled || Number(event.message.date) < Math.floor(job.startedAt / 1000)) return;
        const chat = byId.get(event.chatId?.toString());
        if (!chat) return;
        job.scanned++;
        this.add(event.message, chat, options, job);
      };
      job.builder = new NewMessage({});
      this.client.addEventHandler(job.handler, job.builder);
      job.endsAt = Date.now() + options.minutes * 60000;
      this.timer = setTimeout(() => this.stop(), options.minutes * 60000);
    } else {
      this.scan(selected, options, job).catch(() => {
        job.status = 'error'; job.warnings.push('Не удалось завершить поиск. Проверь подключение к Telegram.');
      });
    }
    return this.state();
  }
  async scan(selected, options, job) {
    try {
      for (const chat of selected) {
        if (job.cancelled) break;
        job.currentChat = chat.title;
        let count = 0;
        try {
          for await (const message of this.client.iterMessages(chat.entity, {
            offsetDate: Math.floor(options.to / 1000) + 1, limit: options.maxPerChat + 1, waitTime: 1
          })) {
            if (job.cancelled) break;
            const date = Number(message.date) * 1000;
            if (date < options.from) break;
            if (date > options.to) continue;
            if (count >= options.maxPerChat) {
              job.warnings.push(`${chat.title}: достигнут лимит ${options.maxPerChat} сообщений. Проверена только часть периода.`);
              break;
            }
            count++; job.scanned++;
            this.add(message, chat, options, job);
          }
          if (!job.cancelled) job.completedChats++;
        } catch (error) {
          if (job.cancelled) break;
          if (error.seconds || /FLOOD_WAIT/.test(error.errorMessage || '')) {
            job.warnings.push(`Telegram ограничил запросы. Повтори поиск через ${error.seconds || '?'} секунд.`);
            job.status = 'error'; return;
          }
          job.warnings.push(`${chat.title}: не удалось прочитать историю. Проверь доступ к чату и подключение.`);
        }
      }
      job.status = job.cancelled ? 'stopped' : job.warnings.length ? 'partial' : 'done';
    } finally { job.finishedAt = Date.now(); }
  }
  stop() {
    const job = this.job;
    if (!this.busy()) return;
    job.cancelled = true;
    clearTimeout(this.timer);
    if (job.handler) {
      this.client.removeEventHandler(job.handler, job.builder);
      job.status = 'stopped'; job.finishedAt = Date.now();
    } else job.status = 'stopping';
  }
  clear() {
    this.results = []; this.keys.clear(); this.textKeys.clear();
    if (this.job) this.job.found = 0;
    this.save([]);
  }
  restoreResults(rows) {
    this.results = []; this.keys.clear(); this.textKeys.clear();
    for (const row of rows) {
      const identity = exactMessageKey(row);
      if (this.keys.has(row.key) || this.textKeys.has(identity)) continue;
      this.results.push(row); this.keys.add(row.key); this.textKeys.add(identity);
      if (this.results.length === 5000) break;
    }
  }
  state() {
    if (!this.job) return null;
    const { handler, builder, cancelled, ...state } = this.job;
    return state;
  }
}
module.exports = { SearchEngine, exactMessageKey };
