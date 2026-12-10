'use strict';
const { describeError } = require('./credentials');

function describeDelivery(result) {
  if (result?.className === 'auth.SentCodeSuccess') return { method: 'authorized', text: 'Telegram подтвердил вход без ввода кода.' };
  if (result?.className === 'auth.SentCodePaymentRequired') return { method: 'payment', text: 'Telegram требует платное подтверждение входа, поддерживаемое официальным приложением.' };
  const type = result?.type?.className;
  const types = {
    'auth.SentCodeTypeApp': ['app', 'Telegram подтвердил запрос кода. Способ доставки: служебное сообщение в Telegram на уже авторизованных устройствах.'],
    'auth.SentCodeTypeSms': ['sms', 'Telegram подтвердил запрос кода. Способ доставки: SMS на введённый номер.'],
    'auth.SentCodeTypeFirebaseSms': ['firebase', 'Telegram выбрал Firebase SMS. Этот способ входа требует официального мобильного приложения.'],
    'auth.SentCodeTypeCall': ['call', 'Telegram подтвердил запрос кода. Способ доставки: телефонный звонок.'],
    'auth.SentCodeTypeFlashCall': ['flashCall', 'Telegram выбрал звонок-сброс. Код определяется по номеру входящего звонка.'],
    'auth.SentCodeTypeMissedCall': ['missedCall', 'Telegram выбрал пропущенный звонок. Проверь журнал звонков.'],
    'auth.SentCodeTypeFragmentSms': ['fragment', 'Telegram выбрал получение кода через Fragment. Обычное сообщение в Telegram в этом режиме не ожидается.'],
    'auth.SentCodeTypeEmailCode': ['email', 'Telegram подтвердил запрос кода. Способ доставки: настроенная почта для входа.'],
    'auth.SentCodeTypeSetUpEmailRequired': ['emailSetup', 'Telegram сначала требует добавить и подтвердить почту для входа.'],
    'auth.SentCodeTypeSmsWord': ['smsWord', 'Telegram отправляет SMS со словом для подтверждения.'],
    'auth.SentCodeTypeSmsPhrase': ['smsPhrase', 'Telegram отправляет SMS с фразой для подтверждения.']
  };
  const [method, text] = types[type] || ['unknown', 'Telegram ответил на запрос, но вернул неизвестный способ подтверждения входа.'];
  return { method, text, codeLength: Number.isInteger(result?.type?.length) ? result.type.length : null };
}

function observeCodeRequests(client, report, timeoutMs = 30000) {
  const original = client.invoke;
  let attempt = 0;
  client.invoke = async function(request, ...args) {
    if (!['auth.SendCode', 'auth.ResendCode'].includes(request?.className)) return original.call(this, request, ...args);
    const number = ++attempt;
    const startedAt = Date.now();
    report({ phase: 'requesting', attempt: number, startedAt,
      text: `Начат вызов ${request.className === 'auth.SendCode' ? 'auth.sendCode' : 'auth.resendCode'} (попытка ${number}). Ожидаю ответ Telegram.` });
    const timer = setTimeout(() => report({ phase: 'waiting', attempt: number, startedAt,
      text: 'Telegram пока не ответил на запрос кода. Подтверждения отправки ещё нет. Проверь подключение и не перезапускай вход многократно.' }), timeoutMs);
    timer.unref?.();
    try {
      const result = await original.call(this, request, ...args);
      report({ phase: 'confirmed', attempt: number, startedAt, receivedAt: Date.now(), ...describeDelivery(result) });
      return result;
    } catch (error) {
      report({ phase: 'error', attempt: number, startedAt, text: `Запрос кода завершился ошибкой: ${describeError(error)}` });
      throw error;
    } finally { clearTimeout(timer); }
  };
}
module.exports = { observeCodeRequests, describeDelivery };
