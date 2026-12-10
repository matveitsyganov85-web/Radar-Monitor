'use strict';
const $ = id => document.getElementById(id);
const token = document.querySelector('meta[name="radar-token"]').content;
let activeId = null;
let sending = false;
let polling = false;
async function api(url, body) {
  const res = await fetch('/api/' + url, { method: body === undefined ? 'GET' : 'POST',
    headers: { 'X-Radar-Token': token, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const value = await res.json();
  if (!res.ok) throw new Error(value.error || 'Ошибка входа.');
  return value;
}
function showError(message) { $('error').textContent = message || ''; $('error').classList.toggle('hidden', !message); }
function fieldInfo(label) {
  if (label.startsWith('API ID')) return ['API ID', 'Скопируй число из поля App api_id на my.telegram.org.'];
  if (label.startsWith('API hash')) return ['API hash', 'Вставь 32 символа из App api_hash. Символы скрыты, но поле принимает ввод.'];
  if (label.startsWith('Номер')) return ['Номер телефона Telegram', 'Введи номер с кодом страны, например +7…'];
  if (label.startsWith('Пароль')) return ['Пароль двухэтапной проверки', 'Это твой пароль Telegram, если включена двухэтапная проверка.'];
  if (label.startsWith('Код из')) return ['Код из письма Telegram', 'Введи код из письма на свою почту.'];
  if (label.startsWith('Код входа')) return ['Код входа Telegram', 'Проверь служебный чат Telegram и введи полученный код.'];
  return [label, 'Заполни поле и нажми «Продолжить».'];
}
async function refresh() {
  if (polling) return;
  polling = true;
  try {
    const state = await api('state');
    $('notice').textContent = state.notice || (state.step ? 'Введи данные для следующего шага.' : 'Подключаюсь к Telegram. Подожди…');
    $('delivery').textContent = state.delivery?.text || '';
    $('delivery').classList.toggle('hidden', !state.delivery);
    const methodChoice = state.step?.kind === 'method';
    $('login-form').classList.toggle('hidden', !state.step || methodChoice);
    $('method-choice').classList.toggle('hidden', !methodChoice);
    $('choose-qr').disabled = sending; $('choose-phone').disabled = sending;
    $('qr-section').classList.toggle('hidden', !state.qr);
    if (state.qr) {
      const seconds = Math.max(0, Math.ceil((state.qr.expires - Date.now()) / 1000));
      if (seconds && /^data:image\/png;base64,/.test(state.qr.image)) {
        if ($('qr-image').getAttribute('src') !== state.qr.image) $('qr-image').src = state.qr.image;
        $('qr-image').classList.remove('hidden');
      } else { $('qr-image').removeAttribute('src'); $('qr-image').classList.add('hidden'); }
      $('qr-expiry').textContent = seconds ? `QR-код действует ещё ${seconds} сек.` : 'Обновляю QR-код. Подожди…';
    } else $('qr-image').removeAttribute('src');
    $('ready').classList.toggle('hidden', state.status !== 'ready');
    if (/^http:\/\/127\.0\.0\.1:\d+$/.test(state.appUrl || '')) $('app-link').href = state.appUrl;
    if (state.step && activeId !== state.step.id) {
      activeId = state.step.id;
      if (!methodChoice) {
      const [label, hint] = fieldInfo(state.step.label);
      $('field-label').textContent = label;
      $('field-hint').textContent = state.step.label.startsWith('Код входа') && state.delivery?.phase === 'confirmed' ? state.delivery.text : hint;
      $('value').value = ''; $('value').type = state.step.hidden ? 'password' : 'text';
      $('value').inputMode = label === 'API ID' ? 'numeric' : label.startsWith('Номер') ? 'tel' : 'text';
      $('value').disabled = false; $('submit').disabled = false;
      $('value').focus();
      } else $('value').value = '';
    }
    if (!state.step) { activeId = null; $('value').value = ''; }
    if (state.status === 'error') showError(state.notice);
  } catch (error) { showError('Страница входа недоступна. Проверь окно программы: ' + error.message); }
  finally { polling = false; }
}
async function sendAnswer(value) {
  if (sending || activeId === null) return;
  sending = true; $('submit').disabled = true; showError('');
  $('choose-qr').disabled = true; $('choose-phone').disabled = true;
  const id = activeId;
  try {
    await api('answer', { id, value });
    $('value').value = '';
    if (activeId === id) { activeId = null; $('login-form').classList.add('hidden'); }
    await refresh();
  } catch (error) { showError(error.message); }
  finally { sending = false; $('submit').disabled = false; $('choose-qr').disabled = false; $('choose-phone').disabled = false; }
}
$('login-form').addEventListener('submit', event => {
  event.preventDefault();
  sendAnswer($('value').value);
});
$('choose-qr').addEventListener('click', () => sendAnswer('qr'));
$('choose-phone').addEventListener('click', () => sendAnswer('phone'));
refresh();
setInterval(refresh, 800);
