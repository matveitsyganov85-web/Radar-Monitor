'use strict';
const { matchMessage, messageLink, extractGiftLinks, stripGiftLinks, hasProfileSale } = require('./filter');
const { createHash } = require('node:crypto');
const deletionKey = item => createHash('sha256').update(exactMessageKey(item)).digest('hex');
const literalDeletionKey = item => createHash('sha256').update('literal:' + exactMessageKey(item, true)).digest('hex');
const normalizedDeletionKey = item => createHash('sha256').update('normalized:' + normalizedMessageKey(item)).digest('hex');
const normalizedLiteralDeletionKey = item => createHash('sha256').update('normalized-literal:' + normalizedMessageKey(item, true)).digest('hex');

function isProfileListing(item) {
  const text = item.text ?? item.message ?? '';
  return hasProfileSale(text) && !(item.links || extractGiftLinks({ message: text, entities: item.linkEntities || item.entities })).length;
}

function normalizedMessageKey(item, literal = false) {
  const [body, urls, ...scope] = JSON.parse(exactMessageKey(item, literal));
  return JSON.stringify([body.normalize('NFC').replace(/[\u200b\u2060\ufeff\ufe0e\ufe0f]/gu, '')
    .replace(/\s+/gu, ' ').trim().toLowerCase(), urls, ...scope]);
}

function exactMessageKey(item, literal = false) {
  const text = item.text ?? item.message ?? '';
  const entities = item.linkEntities || item.entities || [];
  const urls = [...new Set([...extractGiftLinks({ message: text, entities }), ...(item.links || [])].map(url => url.toLowerCase()))].sort();
  // A profile-only sale refers to gifts owned by the sender. Concrete gift
  // links already identify the goods and must remain deduplicated globally.
  const scope = !urls.length && hasProfileSale(text) && item.senderId != null
    ? [String(item.senderId)] : [];
  if (literal) return JSON.stringify([text, urls, ...scope]);
  let body = text;
  for (const entity of entities.filter(entity => entity.url && Number.isInteger(entity.offset) && Number.isInteger(entity.length)
    && extractGiftLinks({ entities: [entity] }).length).sort((a, b) => b.offset - a.offset)) {
    body = body.slice(0, entity.offset) + body.slice(entity.offset + entity.length);
  }
  body = stripGiftLinks(body);
  const letters = { a: 'а', c: 'с', e: 'е', o: 'о', p: 'р', x: 'х', y: 'у' };
  body = body.split(/\r?\n/).filter(line => {
    const signature = line.toLowerCase().replace(/[aceopxy]/g, char => letters[char]);
    if (/^[\s\p{P}\p{S}]*(?:отправлено|передано|рассылка)\s+(?:с\s+помощью|через)\s+@\S+\s*$/u.test(signature)) return false;
    return line.trim().toLowerCase() !== 'курс' && !/^[\s\p{P}\p{S}]*$/u.test(line);
  }).join('\n').trim();
  if (urls.length && /^(?:продам(?:\s+(?:нфт|nft|подарки?|гифты?))?|прода[её]тся|продаю(?:\s+(?:нфт|nft|подарки?|гифты?))?)[.!\s]*$/iu.test(body)) body = '';
  return JSON.stringify([body, urls, ...scope]);
}

class SearchEngine {
  constructor(client, chats, save, { deleted = [], saveDeleted = () => {} } = {}) {
    this.client = client;
    this.chats = chats;
    this.save = save;
    this.deleted = new Set(deleted.filter(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)));
    this.saveDeleted = saveDeleted;
    this.results = [];
    this.resultJobs = new Map();
    this.keys = new Set();
    this.textKeys = new Set();
    this.literalKeys = new Set();
    this.sessionProfileKeys = new Set();
    this.job = null;
    this.timer = null;
  }
  add(message, chat, options, job) {
    if (job.cancelled) return;
    const match = matchMessage(message, options);
    const key = `${chat.id}:${message.id}`;
    if (!match) return;
    const textKey = normalizedMessageKey(message);
    const literalKey = normalizedMessageKey(message, true);
    const profile = isProfileListing(message);
    if (this.keys.has(key) || (profile
      ? this.sessionProfileKeys.has('text:' + textKey) || this.sessionProfileKeys.has('literal:' + literalKey)
      : this.textKeys.has(textKey) || this.literalKeys.has(literalKey) || this.wasDeleted(message))) return;
    this.keys.add(key);
    if (profile) {
      this.sessionProfileKeys.add('text:' + textKey);
      this.sessionProfileKeys.add('literal:' + literalKey);
    } else {
      this.textKeys.add(textKey);
      this.literalKeys.add(literalKey);
    }
    const result = { key, id: message.id, chatId: chat.id, chat: chat.title,
      senderId: message.senderId == null ? null : String(message.senderId),
      date: Number(message.date) * 1000, text: message.message || '', url: messageLink(chat, message.id),
      linkEntities: (message.entities || []).filter(entity => entity.url).map(entity => ({ url: entity.url, offset: entity.offset, length: entity.length })), ...match };
    let lo = 0, hi = this.results.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (this.results[mid].date >= result.date) lo = mid + 1; else hi = mid; }
    this.results.splice(lo, 0, result);
    if (this.results.length > 5000) {
      this.archive([this.results[this.results.length - 1]]);
      const removed = this.results.pop(); this.keys.delete(removed.key); this.textKeys.delete(normalizedMessageKey(removed));
      this.literalKeys.delete(normalizedMessageKey(removed, true));
      this.resultJobs.delete(removed.key);
    }
    job.found++;
    this.resultJobs.set(key, job);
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
  archive(rows) {
    const deleted = new Set(this.deleted);
    for (const row of rows) {
      if (isProfileListing(row)) {
        this.sessionProfileKeys.add('text:' + normalizedMessageKey(row));
        this.sessionProfileKeys.add('literal:' + normalizedMessageKey(row, true));
        continue;
      }
      deleted.add(deletionKey(row));
      deleted.add(literalDeletionKey(row));
      deleted.add(normalizedDeletionKey(row));
      deleted.add(normalizedLiteralDeletionKey(row));
    }
    if (deleted.size !== this.deleted.size) {
      this.saveDeleted([...deleted]);
      this.deleted = deleted;
    }
  }
  wasDeleted(row) {
    return this.deleted.has(deletionKey(row)) || this.deleted.has(literalDeletionKey(row))
      || this.deleted.has(normalizedDeletionKey(row)) || this.deleted.has(normalizedLiteralDeletionKey(row));
  }
  clear() {
    this.archive(this.results);
    this.results = []; this.keys.clear(); this.textKeys.clear(); this.literalKeys.clear();
    this.resultJobs.clear();
    if (this.job) this.job.found = 0;
    this.save([]);
  }
  remove(key) {
    const index = this.results.findIndex(row => row.key === key);
    if (index < 0) return false;
    this.archive([this.results[index]]);
    const [row] = this.results.splice(index, 1);
    const job = this.resultJobs.get(row.key);
    if (job) job.found = Math.max(0, job.found - 1);
    this.resultJobs.delete(row.key);
    // Concrete listings stay archived across restarts; profile listings only for this session.
    this.save(this.results);
    return true;
  }
  restoreResults(rows) {
    this.results = []; this.keys.clear(); this.textKeys.clear(); this.literalKeys.clear();
    this.resultJobs.clear();
    for (const row of rows) {
      const identity = normalizedMessageKey(row);
      const literalKey = normalizedMessageKey(row, true);
      const profile = isProfileListing(row);
      if (this.keys.has(row.key) || (!profile && (this.textKeys.has(identity) || this.literalKeys.has(literalKey) || this.wasDeleted(row)))) continue;
      this.results.push(row); this.keys.add(row.key);
      if (!profile) { this.textKeys.add(identity); this.literalKeys.add(literalKey); }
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
