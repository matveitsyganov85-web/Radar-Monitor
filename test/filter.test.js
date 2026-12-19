const { test } = require('node:test');
const assert = require('node:assert/strict');
const { matchMessage, extractGiftLinks, messageLink, matchSavedResult, MAX_MESSAGE_LENGTH } = require('../filter');

test('links: plain, hidden, mixed case and deduplication', () => {
  assert.deepEqual(extractGiftLinks({ message: 't.me/nft/BigYear-26697 и https://T.ME/nft/bigyear-26697',
    entities: [{ url: 'https://t.me/nft/MirageLamp-17417' }] }), ['https://t.me/nft/bigyear-26697', 'https://t.me/nft/MirageLamp-17417']);
});
test('sale announcements without links, including user wording', () => {
  for (const text of ['Продам NFT подарки с профиля', 'Продаю подарки из своего профиля', 'продам гифты с профиля', 'продам нфт в профиле']) {
    assert.ok(matchMessage({ message: text }, { mode: 'sale' }), text);
  }
  assert.equal(matchMessage({ message: 'Продам ноутбук' }, { mode: 'sale' }), null);
  assert.equal(matchMessage({ message: 'Куплю NFT подарки' }, { mode: 'sale' }), null);
  assert.equal(matchMessage({ message: 'Подарок уже продан' }, { mode: 'sale' }), null);
});
test('sale-only mode excludes links without sale, mixed keeps them', () => {
  const message = { message: 't.me/nft/FreshSocks-60191' };
  assert.equal(matchMessage(message, { mode: 'sale' }), null);
  assert.ok(matchMessage(message, { mode: 'mixed' }));
  assert.ok(matchMessage(message, { mode: 'links' }));
});
test('extra words use OR and include hidden gift URL', () => {
  const message = { message: 'Продам подарок', entities: [{ url: 'https://t.me/nft/BigYear-26697' }] };
  assert.ok(matchMessage(message, { keywords: ['PEPE', 'bigyear'] }));
  assert.equal(matchMessage(message, { keywords: ['Pepe'] }), null);
});
test('links for public channels, private supergroups, basic groups', () => {
  assert.equal(messageLink({ id: '-100123', username: 'testchat' }, 12), 'https://t.me/testchat/12');
  assert.equal(messageLink({ id: '-100123' }, 12), 'https://t.me/c/123/12');
  assert.equal(messageLink({ id: '-123' }, 12), null);
});

test('excludes the supplied services ad, even when it contains a gift link', () => {
  const text = `• @Dilorov — TG Services📈
• 📱 ТГ-аккаунты: США, РФ и др.
• ⭐️ Звезды & 🎁 Подарки: по 1.5₽
• 👽 Крипта & NFT: скупка/продажа
• Связь: @Dilorov/@DilorovSpam_bot
ВСЕ ПОДРОБНОСТИ В КАНАЛЕ В ПРОФИЛЕ`;
  for (const mode of ['sale', 'mixed', 'links']) {
    assert.equal(matchMessage({ message: text }, { mode }), null);
    assert.equal(matchMessage({ message: text + '\nhttps://t.me/nft/BigYear-26697' }, { mode }), null);
  }
});

test('excludes supplied bulk buying, usernames and purchase bonus promotion', () => {
  const text = `⚡Продам NFT подарки, цена указана на фото!
⚡ Куплю любые ваши NFT подарки чуть ниже флора.
⚡Иду только гарантов чата, а так же имею репутацию 900+ отзывов, могу продать за крипту.
Всех жду в лс @tryyyxis
•Куплю нфт юзы по 600₽ (много) с большими ставками дороже!
•За каждую (покупку/продажу ) дарю мишку! 🧸`;
  assert.equal(matchMessage({ message: text }), null);
});

test('long listings are excluded and short generic no-link offers no longer qualify', () => {
  const text = 'Продам NFT подарки, цена указана на фото!\n'
    + 'Иду через гаранта чата, имею репутацию 900+ отзывов. Связь @seller.\n'
    + Array.from({ length: 60 }, (_, i) => `BigYear #${i + 1} — 50 GRAM, торг уместен.`).join('\n');
  assert.ok(text.length > 2000);
  assert.equal(matchMessage({ message: text }, { mode: 'sale' }), null);
  assert.equal(matchMessage({ message: 'Продам подарки с профиля. Куплю любые ваши подарки ниже флора.' }), null);
});


test('only short linked sales, bare gift links or explicit gift profile sales qualify', () => {
  for (const text of [
    'продам кепку https://t.me/nft/DurovsCap-3510',
    'Продаю https://t.me/nft/BigYear-26697 за 50 GRAM. Писать @seller',
    'https://t.me/nft/BigYear-26697',
    '🎁 https://t.me/nft/BigYear-26697',
    'Продаю все подарки с профиля, цена договорная. @seller'
  ]) assert.ok(matchMessage({ message: text }), text);
  for (const text of [
    'Продам подарки, цена на фото',
    'Подарок продаётся за 50 GRAM',
    'Посмотри https://t.me/nft/BigYear-26697',
    'Куплю https://t.me/nft/BigYear-26697',
    'Обменяю https://t.me/nft/BigYear-26697'
  ]) assert.equal(matchMessage({ message: text }), null, text);
});

test('excludes the new services, bulk purchase, usernames and mixed-profile examples', () => {
  const messages = [
    `⚡️НЕ ЗНАЕШЬ ГДЕ КУПИТЬ ЗВЕЗДЫ ДЕШЕВО?
🌟ТОГДА ТЕБЕ В @GalaxyStoreStarBot, ВЕДЬ ТАМ САМЫЙ ДЕШЕВЫЙ КУРС НА ЗВЕЗДЫ
❤️‍🔥ТАКЖЕ МЫ ПРОДАЕМ PREMIUM НА ЛЮБОЙ СРОК И УДАЛЕННЫЕ ПОДАРКИ!
✅ПРИНИМАЕМ В ЛЮБОЙ ВАЛЮТЕ.
@GalaxyStoreStarBot
А ТАКЖЕ Я СКУПАЮ НФТ ПОДАРКИ / ЮЗЕРНЕЙМЫ - @xcgan`,
    `⭐️СКУПАЮ подарки нфт
❗️СКУПАЮ ТОН. КУРС 70,могу в больших обьемах
❗️Скупаю абсолютно любые подарки по 350-400
❗️Скупаю аккаунты с 2-5 уровнями рейтинга
Не покупаю аккаунты с скам базой
Также продам ⭐️ по курсу 1.6₽ от 100
По курсу 1.55 от 1000. Писать: @maklerunn`,
    'В продаже nft username от 1000₽. Сделка через гаранта. @huvaf 104 gram - 3500₽',
    'скупаю подарки/теги/$ и тон',
    'продам/обменяю анонку, подарки, юзы и адреса со скринов',
    `Продаю профили.
@apolloncats,5×🐈‍⬛,3×🧪,1×🎁 неулучш
@apollon7lvl,7⃣,1×🎁 и много других профилей
продам кепку https://t.me/nft/DurovsCap-3510
КУПЛЮ ГИФТЫ С НОМЕРОМ 1106 ВЫШЕ ФЛОРА`,
    'куплю профили с высоким рейтингом/неулучшенными гифтами/каналы. Плачу за нахождение профилей'
  ];
  for (const mode of ['mixed', 'sale', 'links']) {
    for (const text of messages) assert.equal(matchMessage({ message: text }, { mode }), null, text);
  }
  assert.equal(matchMessage({ message: 'Продаю подарки с профиля, куплю гифты выше флора' }), null);
});

test('shortness limit is applied to messages containing real gift links too', () => {
  const text = 'Продам https://t.me/nft/BigYear-26697 ';
  assert.ok(matchMessage({ message: text + 'а'.repeat(MAX_MESSAGE_LENGTH - text.length) }));
  assert.equal(matchMessage({ message: text + 'а'.repeat(MAX_MESSAGE_LENGTH + 1 - text.length) }), null);
});

test('hidden gift links and stored results retain the same strict rules', () => {
  const message = { message: '🎁 Подарок', entities: [{ url: 'https://t.me/nft/BigYear-26697', offset: 3, length: 7 }] };
  assert.ok(matchMessage(message));
  assert.ok(matchSavedResult({ text: message.message, linkEntities: message.entities }));
  assert.ok(matchSavedResult({ text: 'Продам подарок', links: ['https://t.me/nft/BigYear-26697'] }));
  assert.equal(matchSavedResult({ text: 'Куплю подарок', links: ['https://t.me/nft/BigYear-26697'] }), null);
  assert.equal(matchSavedResult({ text: 'Продаю подарки', links: [] }), null);
});

test('gift links with currency-only captions qualify, including the reported missed message', () => {
  const links = 'https://t.me/nft/TimelessBook-41799\n\nhttps://t.me/nft/LolPop-146635\n';
  for (const caption of ['тонн/руб', 'TON / RUB', 'тон / ₽', 'GRAM / USDT', '₽ / тон']) {
    const text = links + caption;
    assert.ok(matchMessage({ message: text }), caption);
    assert.ok(matchMessage({ message: text }, { mode: 'links' }), caption);
    assert.ok(matchMessage({ message: text }, { mode: 'sale' }), caption);
    assert.ok(matchSavedResult({ text }), caption);
  }
  assert.equal(matchMessage({ message: links + 'скупаю за тон/руб' }), null);
  assert.equal(matchMessage({ message: links + 'не знаешь где купить звезды дешево' }), null);
  assert.equal(matchMessage({ message: links + 'посмотри эту коллекцию' }), null);
});

test('reported SurgeBoard currency caption passes sale mode without admitting bare links or buying', () => {
  const link = 't.me/nft/SurgeBoard-23736';
  for (const mode of ['mixed', 'sale', 'links']) assert.ok(matchMessage({ message: link + ' \n₽ / тон' }, { mode }));
  assert.equal(matchMessage({ message: link }, { mode: 'sale' }), null);
  assert.equal(matchMessage({ message: 'Куплю ' + link + ' ₽ / тон' }, { mode: 'sale' }), null);
});

test('gift links with HTTPS, without scheme, Markdown wrappers and Telegram text entities are accepted', () => {
  const https = 'https://t.me/nft/TimelessBook-41799';
  for (const text of [https, 't.me/nft/TimelessBook-41799', `[${https}](${https})`, `Продаю ${https}`]) {
    const result = matchMessage({ message: text });
    assert.ok(result, text);
    assert.deepEqual(result.links, [https]);
  }
  assert.ok(matchMessage({ message: 'Подарок', entities: [{ url: https, offset: 0, length: 7 }] }));
  assert.equal(matchMessage({ message: 'https://t.me/nft/' }), null, 'a bare directory URL does not identify a gift');
});

test('short offers-in-DM captions with a gift link qualify without opening buying or ad filters', () => {
  const link = 'https://t.me/nft/MythMask-136563';
  for (const caption of ['предлог в лс.', 'предлаг в лс', 'предлагайте в лс', 'предложения в личку', 'офферы в лс']) {
    for (const mode of ['mixed', 'sale', 'links']) assert.ok(matchMessage({ message: caption + ' ' + link }, { mode }), caption);
  }
  assert.equal(matchMessage({ message: 'предлог в лс.' }), null);
  assert.equal(matchMessage({ message: 'Куплю подарок, предложения в лс ' + link }), null);
  assert.equal(matchMessage({ message: 'Предложения в лс, продаю аккаунты ' + link }), null);
});


test('English sell offers listings qualify with the gift URL', () => {
  const link = 'https://t.me/nft/SwissWatch-2371';
  for (const caption of ['sell offers', 'SELL offers', 'sell', 'selling', 'for sale', 'WTS']) {
    for (const mode of ['mixed', 'sale', 'links']) assert.ok(matchMessage({ message: caption + ' \n\n' + link }, { mode }), caption);
  }
  assert.equal(matchMessage({ message: 'sell offers' }), null);
  assert.equal(matchMessage({ message: 'buying and sell offers ' + link }), null);
  assert.equal(matchMessage({ message: 'reseller ' + link }), null);
});

test('seller asking who wants to buy qualifies, while buyer requests stay excluded', () => {
  const link = 'https://t.me/nft/HolidayDrink-90745';
  for (const mode of ['mixed', 'sale', 'links']) assert.ok(matchMessage({ message: link + '\n\nЕсть кто хочет купить?' }, { mode }));
  assert.ok(matchMessage({ message: 'Кто желает купить? ' + link }));
  assert.equal(matchMessage({ message: 'Есть кто хочет купить?' }), null);
  assert.equal(matchMessage({ message: 'Хочу купить ' + link }), null);
  assert.equal(matchMessage({ message: 'Куплю подарок, есть кто хочет купить? ' + link }), null);
});

test('a linked gift offered for gift rows or usernames qualifies without admitting unrelated goods', () => {
  const link = 'https://t.me/nft/SwissWatch-9878';
  const text = link + '\n170т / обменяю на гифты/строки гифтов/юзы';
  for (const mode of ['mixed', 'sale', 'links']) assert.ok(matchMessage({ message: text }, { mode }));
  assert.ok(matchSavedResult({ text }));
  assert.ok(matchMessage({ message: link + '\nОбменяю на подарки или юзернеймы.' }));
  for (const value of [
    '170т / обменяю на гифты/строки гифтов/юзы',
    'Продаю юзы ' + text,
    'Куплю ' + text,
    link + ' обменяю на гифты/юзы, продаю аккаунты',
    'продам/обменяю анонку, подарки, юзы и адреса со скринов ' + link
  ]) assert.equal(matchMessage({ message: value }), null, value);
});

test('short fast-sale and below-floor captions qualify only with gift links', () => {
  const link = 't.me/nft/DiamondRing-12105';
  for (const caption of ['тоны, флор, фаст ниже', 'ФАСТ', 'фастом', 'ниже флора', 'ниже флор', 'по флору', 'ПО ФЛОРУ']) {
    const text = caption + '\n' + link;
    for (const mode of ['mixed', 'sale', 'links']) assert.ok(matchMessage({ message: text }, { mode }), caption);
    assert.ok(matchSavedResult({ text }), caption);
  }
  for (const text of ['тоны, флор, фаст ниже', 'Какой флор? ' + link,
    'Куплю фаст ниже ' + link, 'Продаю аккаунты фаст ' + link,
    'продаю юзы ниже флора ' + link, 'завтрак ' + link]) {
    assert.equal(matchMessage({ message: text }), null, text);
  }
});

test('reported SnoopCigar floor-price listing passes while purchase requests stay excluded', () => {
  const text = 'по флору\nt.me/nft/SnoopCigar-107471';
  assert.deepEqual(matchMessage({ message: text }).links, ['https://t.me/nft/SnoopCigar-107471']);
  assert.equal(matchMessage({ message: 'по флору' }), null);
  assert.equal(matchMessage({ message: 'Куплю ' + text }), null);
});

test('Cyrillic sell slang qualifies with a gift link and keeps buyer and goods exclusions', () => {
  const link = 't.me/nft/LovePotion-22485';
  for (const caption of ['Селл цену пред', 'селл', 'СЕЛЛ']) {
    const text = caption + ' ' + link;
    for (const mode of ['mixed', 'sale', 'links']) assert.ok(matchMessage({ message: text }, { mode }), caption);
    assert.ok(matchSavedResult({ text }), caption);
  }
  for (const text of ['Селл цену пред', 'Куплю, селл ' + link, 'селл юзы ' + link, 'расселл ' + link]) {
    assert.equal(matchMessage({ message: text }), null, text);
  }
});

test('seller invites to buy their own NFTs, with or without a gift link', () => {
  const text = 'Купите мои нфт с ценой договаримся';
  assert.ok(matchMessage({ message: text }));
  assert.ok(matchMessage({ message: text }, { mode: 'sale' }));
  assert.ok(matchSavedResult({ text }));
  assert.equal(matchMessage({ message: text }, { mode: 'links' }), null);
  assert.ok(matchMessage({ message: text + ' t.me/nft/LovePotion-22485' }, { mode: 'links' }));
  for (const value of ['Куплю нфт с ценой договоримся', 'Купите мои юзы', 'Купите мои нфт, продаю аккаунты']) {
    assert.equal(matchMessage({ message: value }), null);
  }
});

test('gift folder profile links qualify for short sale and exchange listings', () => {
  const url = 'https://t.me/rosysettt/c/1';
  for (const link of [url, 't.me/rosysettt/c/1', url + '/', '[' + url + '](' + url + ')']) {
    for (const caption of ['Продам/обменяю', 'Обменяю', 'Продаю']) {
      const text = link + '\n' + caption;
      for (const mode of ['mixed', 'sale', 'links']) assert.deepEqual(matchMessage({ message: text }, { mode }).links, [url]);
      assert.ok(matchSavedResult({ text }));
    }
  }
  assert.ok(matchMessage({ message: 'Продам папку', entities: [{ url, offset: 7, length: 5 }] }));
  for (const text of ['Продам https://t.me/c/123456/1', 'Продам https://t.me/rosysettt/1',
    'Продам https://t.me/rosysettt/c/1/2', 'Куплю ' + url, 'Продаю аккаунты ' + url]) {
    assert.equal(matchMessage({ message: text }), null, text);
  }
});

test('keeps independently priced gifts with a trailing username sale', () => {
  const gifts = [
    'https://t.me/nft/SwissWatch-9878 - 165 тон',
    'https://t.me/nft/MoodPack-169295 - 14 тон',
    'https://t.me/nft/EasterEgg-15007 - 12 тон'
  ];
  const usernames = 'сейл юзы с профиля по 10 тон';
  const text = [...gifts, usernames].join('\n');
  for (const mode of ['mixed', 'sale', 'links']) {
    assert.equal(matchMessage({ message: text }, { mode }).links.length, 3);
    assert.equal(matchMessage({ message: usernames }, { mode }), null);
    assert.equal(matchMessage({ message: 't.me/nft/SwissWatch-9878\n' + usernames }, { mode }), null);
    assert.equal(matchMessage({ message: 'Куплю ' + text }, { mode }), null);
  }
  assert.equal(matchSavedResult({ text }).links.length, 3);
});

test('collecting offers for NFTs with floor or last offer qualifies without a link', () => {
  const text = 'Собираю офферы на нфт\nМонохром\nФлор 215\nласт оффер 205';
  for (const mode of ['mixed', 'sale']) assert.equal(matchMessage({ message: text }, { mode }).reason, 'Предложения по подарку');
  assert.ok(matchSavedResult({ text }));
  assert.equal(matchMessage({ message: text }, { mode: 'links' }), null);
  assert.ok(matchMessage({ message: text + '\nhttps://t.me/nft/SwissWatch-9878' }, { mode: 'links' }));
  assert.ok(matchMessage({ message: 'Собираю офферы на NFT\nФлор: 215' }));
  assert.ok(matchMessage({ message: 'Собираю офферы на подарок\nласт оффер 205' }));
  for (const value of ['Собираю офферы на юзы\nФлор 215', 'Куплю ' + text, text + '\nпродаю аккаунты', 'Собираю офферы на нфт']) {
    assert.equal(matchMessage({ message: value }), null, value);
  }
});

test('priced gift caption with floor and marketplace terms qualifies', () => {
  const text = 'https://t.me/nft/SwissWatch-144\n163тон,(флор 160)\nТолько мркт';
  for (const mode of ['mixed', 'sale', 'links']) {
    assert.ok(matchMessage({ message: text }, { mode }));
    assert.ok(matchMessage({ message: text.replace('https:', 'https\\:').replace(/\n/g, '\\\n') }, { mode }));
  }
  assert.ok(matchSavedResult({ text }));
  assert.equal(matchMessage({ message: 'Куплю ' + text }), null);
  assert.equal(matchMessage({ message: text + '\nПродаю аккаунты' }), null);
});

test('multiple priced gifts and offers per gift pass even just above the general length limit', () => {
  const text = 'https://t.me/nft/FinePen-29273\n14 тон, 13.7 если звезды ваши\n\nhttps://t.me/nft/UFCStrike-39767\n30 тон, без торга, бч/выведу в тг вам\n\nhttps://t.me/nft/SpringBasket-86701\nhttps://t.me/nft/IonicDryer-5305\nпредлог за каждый';
  assert.ok(text.length > MAX_MESSAGE_LENGTH);
  for (const mode of ['mixed', 'sale', 'links']) assert.equal(matchMessage({ message: text }, { mode }).links.length, 4);
  const markdown = text.replace(/https:\/\/t\.me\/nft\/[a-z0-9]+-\d+/gi, url => '[**' + url + '**](' + url + ')').split('\n').map(line => line && '**' + line + '**').join('\\\n');
  assert.equal(matchMessage({ message: markdown }).links.length, 4);
  assert.ok(matchSavedResult({ text }));
  assert.equal(matchMessage({ message: text + '\nКуплю подарки' }), null);
  assert.equal(matchMessage({ message: text + '\nРеклама услуг' }), null);
});
