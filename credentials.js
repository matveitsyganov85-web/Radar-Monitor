'use strict';

function validConfig(config) {
  return !!config && Number.isSafeInteger(config.apiId) && config.apiId > 0
    && typeof config.apiHash === 'string' && /^[a-f0-9]{32}$/i.test(config.apiHash);
}

async function collectCredentials(ask, report = console.log) {
  let apiId;
  for (;;) {
    const raw = await ask('API ID (число): ');
    if (/^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0) {
      apiId = Number(raw); break;
    }
    report(raw ? 'API ID должен содержать только цифры. Скопируй именно App api_id.' : 'API ID не введён. Введи число и нажми Enter.');
  }
  report('API ID принят.');
  for (;;) {
    const apiHash = await ask('API hash (скрытый ввод; вставь и нажми Enter): ', true);
    if (/^[a-f0-9]{32}$/i.test(apiHash)) {
      report('API hash принят: 32 символа. Проверяю подключение к Telegram…');
      return { apiId, apiHash };
    }
    report(!apiHash ? 'API hash не введён. Вставь App api_hash. При вводе символы не видны.'
      : `Формат API hash неверный: введено ${apiHash.length} символов, нужно 32 — цифры и буквы a–f. Скопируй только App api_hash, без кавычек.`);
  }
}

function describeError(error) {
  const raw = error?.errorMessage || error?.code || error?.message || '';
  const code = /^[A-Z][A-Z0-9_]{1,79}$/.test(raw) ? raw : '';
  if (Number.isFinite(error?.seconds) && error.seconds > 0) return `Telegram ограничил попытки. Подожди ${error.seconds} секунд перед повторным входом.`;
  const messages = {
    API_ID_INVALID: 'Telegram отклонил API ID или hash. Проверь пару App api_id / App api_hash на my.telegram.org.',
    API_ID_PUBLISHED_FLOOD: 'Telegram ограничил использование этих API-данных. Проверь приложение на my.telegram.org.',
    PHONE_NUMBER_INVALID: 'Номер телефона неверный. Вводи его с кодом страны, например +7…',
    PHONE_NUMBER_BANNED: 'Telegram заблокировал вход для этого номера.',
    PHONE_CODE_INVALID: 'Неверный код входа Telegram. Введи актуальный код.',
    PHONE_CODE_EMPTY: 'Код входа не введён.',
    PHONE_CODE_EXPIRED: 'Код входа истёк. Перезапусти программу для нового входа.',
    PASSWORD_HASH_INVALID: 'Неверный пароль двухэтапной проверки Telegram.',
    EMAIL_CODE_INVALID: 'Неверный код из письма Telegram.',
    SESSION_REVOKED: 'Сеанс Telegram отозван. Закрой программу, открой постоянную папку Radar Monitor и удали только session.txt и войди заново.',
    AUTH_KEY_UNREGISTERED: 'Сеанс Telegram недействителен. Закрой программу, открой постоянную папку Radar Monitor и удали только session.txt и войди заново.',
    AUTH_USER_CANCEL: 'Вход остановлен после ошибки, указанной выше.',
    AUTH_TOKEN_EXPIRED: 'QR-код истёк. Дождись обновления QR-кода и отсканируй новый.',
    AUTH_TOKEN_INVALID: 'Telegram отклонил QR-код. Перезапусти программу и отсканируй новый код.',
    INPUT_CLOSED: 'Ввод из окна закрыт. Запусти start-windows.cmd заново.',
    ECONNRESET: 'Соединение с Telegram разорвано. Проверь интернет и доступ к Telegram.',
    ECONNREFUSED: 'Не удалось подключиться к серверу. Проверь доступ к Telegram.',
    ETIMEDOUT: 'Истекло время подключения к Telegram. Проверь интернет; если Telegram блокируется, попробуй системный VPN.',
    TIMEOUT: 'Истекло время ожидания Telegram. Проверь подключение; если Telegram блокируется, попробуй системный VPN.',
    ENOTFOUND: 'Не удалось определить адрес сервера. Проверь интернет и DNS.',
    EAI_AGAIN: 'Временно не работает определение адреса сервера. Проверь интернет и повтори запуск.',
    EACCES: 'Не хватает прав для чтения или записи файлов приложения. Перемести папку в Документы.',
    EPERM: 'Windows запретила работу с файлом приложения. Проверь права на папку и не запускай из ZIP.',
    ENOSPC: 'На диске закончилось место.',
    MODULE_NOT_FOUND: 'Не найдена зависимость программы. Закрой окно, удали node_modules и снова открой start-windows.cmd.'
  };
  if (messages[code]) return `${messages[code]} [${code}]`;
  const name = /^[A-Za-z][A-Za-z0-9_]{1,79}$/.test(error?.name || '') ? error.name : 'Error';
  return `Не удалось завершить этот шаг. Код: ${code || name}. Скопируй название шага и эту строку ошибки; API hash и код входа не присылай.`;
}

module.exports = { collectCredentials, validConfig, describeError };
