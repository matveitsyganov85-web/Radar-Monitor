'use strict';
const $ = id => document.getElementById(id);
const token = document.querySelector('meta[name="radar-token"]').content;
let kind = 'history';
let state;
let selected = new Set(JSON.parse(localStorage.getItem('radar-chats') || '[]'));
let visible = 100;
let renderedFingerprint = '';
let renderVersion = 0;
let pending = false;
let clearing = false;
let renderedTotal = null;
let knownResults = new Set();
let unreadResults;
try { unreadResults = new Set(JSON.parse(localStorage.getItem('radar-unread-results') || '[]')); }
catch { unreadResults = new Set(); }
function saveUnread() {
  try { localStorage.setItem('radar-unread-results', JSON.stringify([...unreadResults].slice(-5000))); } catch {}
}
function showError(message) { $('error').textContent = message || ''; $('error').classList.toggle('hidden', !message); }
async function api(url, body) {
  const res = await fetch('/api/' + url, { method: body === undefined ? 'GET' : 'POST',
    headers: { 'X-Radar-Token': token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || 'Ошибка запроса.');
  return result;
}
function node(tag, text, className) { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (className) el.className = className; return el; }
function localDate(date) { return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
function period(hours) { const now = new Date(); $('to').value = localDate(now); $('from').value = localDate(new Date(now - hours * 3600000)); }
function saveSelected() { localStorage.setItem('radar-chats', JSON.stringify([...selected])); $('selected-count').textContent = `${selected.size} выбрано`; }
function filteredChats() { const query = $('chat-filter').value.toLowerCase(); return (state?.chats || []).filter(chat => chat.title.toLowerCase().includes(query)); }
function renderChats() {
  $('chats').replaceChildren();
  for (const chat of filteredChats()) {
    const label = node('label', undefined, 'chat');
    const input = node('input'); input.type = 'checkbox'; input.checked = selected.has(chat.id);
    input.addEventListener('change', () => { input.checked ? selected.add(chat.id) : selected.delete(chat.id); saveSelected(); });
    label.append(input, node('span', chat.title)); $('chats').append(label);
  }
  if (!$('chats').children.length) $('chats').append(node('p', 'Нет подходящих групп и каналов.', 'hint'));
  saveSelected();
}
function setKind(value) {
  kind = value;
  $('history-tab').classList.toggle('active', kind === 'history'); $('live-tab').classList.toggle('active', kind === 'live');
  $('history-fields').classList.toggle('hidden', kind !== 'history'); $('live-fields').classList.toggle('hidden', kind !== 'live');
  $('start').textContent = kind === 'history' ? 'Искать за период' : 'Начать поиск';
}
function safeLink(url, label, className) {
  const link = node('a', label, className);
  if (!/^https:\/\/t\.me\//.test(url)) return link;
  link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; return link;
}
const previewObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    previewObserver.unobserve(entry.target);
    const link = entry.target;
    api('gift-preview?slug=' + encodeURIComponent(link.dataset.gift)).then(preview => {
      if (!preview || !link.isConnected) return;
      const image = node('img'); image.alt = ''; image.loading = 'lazy'; image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => {
        if (image.src !== preview.image) image.src = preview.image;
        else image.remove();
      });
      image.src = preview.fallbackImage || preview.image;
      const details = node('span', undefined, 'gift-preview-details');
      details.append(node('strong', preview.title || link.textContent));
      if (preview.description) details.append(node('small', preview.description));
      link.classList.add('gift-preview');
      link.replaceChildren(image, details);
    }).catch(() => {});
  }
}, { rootMargin: '200px' });
function createResultCard(item) {
    const card = node('article', undefined, 'panel result');
    const top = node('div', undefined, 'result-top');
    top.append(node('strong', item.chat), node('time', new Date(item.date).toLocaleString('ru-RU')));
    if (unreadResults.has(item.key)) {
      const badge = node('button', 'Новое', 'new-result-badge');
      badge.type = 'button'; badge.setAttribute('aria-label', 'Пометить сообщение прочитанным');
      card.classList.add('result-unread'); top.append(badge);
      card.addEventListener('click', () => {
        unreadResults.delete(item.key); saveUnread();
        card.classList.remove('result-unread'); badge.remove();
      });
    }
    const remove = node('button', 'Удалить', 'link');
    remove.addEventListener('click', async event => {
      event.stopPropagation();
      remove.disabled = true; showError('');
      try {
        const response = await api('remove', { key: item.key });
        ++renderVersion;
        unreadResults.delete(item.key); saveUnread();
        card.remove(); renderedFingerprint = '';
        renderedTotal = response.count;
        $('count').textContent = response.count;
        $('found').textContent = response.job?.found || 0;
        await renderResults();
      } catch (error) { showError(error.message); remove.disabled = false; }
    });
    top.append(remove);
    card.append(top, node('div', item.reason, 'reason'), node('p', item.text));
    const gifts = node('div', undefined, 'gift-links');
    for (const url of item.links) {
      const folder = url.match(/^https:\/\/t\.me\/([^/]+)\/c\/(\d+)$/i);
      const link = safeLink(url, folder ? `Папка подарков · @${folder[1]} · ${folder[2]}` : url.split('/').pop());
      const gift = url.match(/^https:\/\/t\.me\/nft\/([a-z0-9]+-\d+)$/i);
      if (gift) { link.dataset.gift = gift[1]; previewObserver.observe(link); }
      gifts.append(link);
    }
    card.append(gifts);
    if (item.url) card.append(safeLink(item.url, 'Открыть сообщение ↗'));
    else card.append(node('small', 'Для этой группы прямая ссылка на сообщение недоступна.', 'dim'));
    return card;
}
function applyResults(items, total, fingerprint, markNew) {
  for (const item of items) {
    if (markNew && !knownResults.has(item.key)) unreadResults.add(item.key);
    knownResults.add(item.key);
  }
  saveUnread(); renderedTotal = total;
  $('count').textContent = total;
  $('more').classList.toggle('hidden', items.length >= total);
  if (renderedFingerprint === fingerprint) return;
  renderedFingerprint = fingerprint;
  RadarResults.update($('results'), items, createResultCard, 'Пока нет найденных сообщений.');
}
async function renderResults(force = false) {
  const version = ++renderVersion;
  const query = new URLSearchParams({ limit: visible });
  // Keep the older cards in view when new results arrive above them.
  if (renderedTotal !== null) query.set('previousTotal', renderedTotal);
  const { results: items, total } = await api(`results?${query}`);
  if (version !== renderVersion || clearing) return;
  if (renderedTotal !== null && total > renderedTotal) {
    visible = Math.min(5000, visible + total - renderedTotal);
  }
  const fingerprint = JSON.stringify(items.map(item => item.key));
  applyResults(items, total, fingerprint, !force && renderedTotal !== null);
}
async function refresh(force = false) {
  const next = await api('state');
  const initial = !state;
  state = next;
  if (initial) { selected = new Set([...selected].filter(id => state.chats.some(chat => chat.id === id))); renderChats(); }
  $('demo').classList.toggle('hidden', !state.demo);
  $('connection').textContent = state.demo ? 'Демонстрация' : state.connected ? 'Telegram подключён' : 'Нет связи с Telegram';
  const job = state.job;
  const busy = job && ['running', 'stopping'].includes(job.status);
  $('start').disabled = !!busy || pending || !state.connected;
  $('stop').disabled = !busy || job.status === 'stopping'; $('clear').disabled = clearing;
  const statuses = { running: 'Поиск идёт', stopping: 'Останавливаю…', stopped: 'Поиск остановлен', done: 'Поиск завершён', partial: 'Завершён с ограничениями', error: 'Поиск прерван' };
  $('status').textContent = job ? statuses[job.status] : 'Готов к поиску';
  $('scanned').textContent = (job?.scanned || 0).toLocaleString('ru-RU'); $('found').textContent = job?.found || 0;
  $('current').textContent = job?.kind === 'live' && busy ? `До ${new Date(job.endsAt).toLocaleTimeString('ru-RU')}` : job?.currentChat ? `${job.completedChats}/${job.totalChats} чатов · ${job.currentChat}` : '';
  $('warnings').replaceChildren(...(job?.warnings || []).map(text => node('li', text)));
  await renderResults(force);
}
async function act(fn, force = false) { showError(''); try { await fn(); await refresh(force); } catch (error) { showError(error.message); } }
$('history-tab').onclick = () => setKind('history'); $('live-tab').onclick = () => setKind('live');
$('chat-filter').oninput = renderChats;
$('select-all').onclick = () => { filteredChats().forEach(chat => selected.add(chat.id)); renderChats(); };
$('select-none').onclick = () => { selected.clear(); renderChats(); };
document.querySelectorAll('[data-hours]').forEach(button => button.onclick = () => {
  period(Number(button.dataset.hours)); document.querySelectorAll('[data-hours]').forEach(b => b.classList.toggle('active', b === button));
});
['from', 'to'].forEach(id => $(id).oninput = () => document.querySelectorAll('[data-hours]').forEach(b => b.classList.remove('active')));
$('start').onclick = () => act(async () => {
  pending = true; $('start').disabled = true;
  try { await api('start', { kind, chatIds: [...selected], mode: 'mixed',
    from: new Date($('from').value).getTime(), to: new Date($('to').value).getTime() + 59999, minutes: Number($('minutes').value),
    maxPerChat: Number($('limit').value), keywords: $('keywords').value.split(',').map(s => s.trim()).filter(Boolean) }); }
  finally { pending = false; $('start').disabled = false; }
});
$('stop').onclick = () => act(() => api('stop', {}));
$('clear').onclick = async () => {
  if (clearing) return;
  clearing = true; $('clear').disabled = true; $('clear').textContent = 'Очищаю…';
  ++renderVersion; showError('');
  try {
    await api('clear', {});
    visible = 100; renderedFingerprint = ''; ++renderVersion;
    unreadResults.clear(); knownResults.clear(); saveUnread(); renderedTotal = 0;
    $('count').textContent = '0'; $('found').textContent = '0'; $('more').classList.add('hidden');
    RadarResults.update($('results'), [], createResultCard, 'Пока нет найденных сообщений.');
  } catch (error) { showError(error.message); }
  finally { clearing = false; $('clear').disabled = false; $('clear').textContent = 'Очистить'; }
  try { await refresh(); } catch (error) { showError(error.message); }
};
$('more').onclick = () => act(async () => { visible += 100; }, true);
period(24);
async function poll() {
  try { await refresh(); } catch { $('connection').textContent = 'Программа недоступна'; $('start').disabled = true; showError('Проверь, что окно Radar на ноутбуке открыто.'); }
  setTimeout(poll, 2500);
}
poll();
