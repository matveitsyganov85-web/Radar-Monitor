'use strict';

const giftPattern = /(?:https?\\?:\/\/)?(?:www\.)?t\.me\/(nft\/[a-z0-9]+-\d+|[a-z][a-z0-9_]{3,31}\/c\/[1-9]\d*)\b\/?(?![\w/])/gi;
const salePattern = /(?<!\p{L})(?:продам|продаю|продаем|прода[её]тся|продаются|купите|в\s+продаже|селл|wts|sell|selling|for\s+sale)(?!\p{L})/iu;
const contextPattern = /(?:подар|гифт|\bnfts?\b|\bgifts?\b)/iu;
const MAX_MESSAGE_LENGTH = 200;
const buyingPattern = /(?<!\p{L})(?:куплю|покупаю|покупаем|скупаю|скупаем|скупка|выкуплю|выкупаю|wtb|buying)(?!\p{L})/iu;
const unrelatedGoods = /(?<!\p{L})(?:юз(?:ы|а|ов)?|юзернейм\p{L}*|юзернем\p{L}*|usernames?|теги|тегов|анонк\p{L}*|адреса|адресов|аккаунты|аккаунтов|профили|профилей)(?!\p{L})/iu;
const unrelatedOffer = /(?<!\p{L})(?:продам|продаю|продаем|продажа|в\s+продаже)\s+(?:(?:свои?|мои?|любые|готовые|новые)\s+)?(?:профил[ьи]|аккаунт\p{L}*|premium|премиум|звезд\p{L}*)(?!\p{L})/iu;
const paymentCurrencyPattern = /(?<!\p{L})(?:тон(?:н|ы|а|ах)?|ton|gram|грам(?:м)?|руб(?:ли|лях|лей|ля)?|rub|usdt|юсдт|usd)(?!\p{L})/giu;

function hasProfileSale(text) {
  return salePattern.test(text) && /(?<!\p{L})(?:подар\p{L}*|гифт\p{L}*|нфт|nfts?|gifts?)(?!\p{L})[\s\S]{0,70}(?<!\p{L})(?:(?:с|из)\s+(?:(?:моего|своего)\s+)?профил[яь]|в\s+(?:(?:моём|моем|своём|своем)\s+)?профиле)(?!\p{L})/iu.test(text);
}

function stripGiftLinks(text) { return text.replace(giftPattern, ''); }

function isBareGiftLink(message) {
  let rest = message.message || '';
  // Telegram text-link offsets and JS string offsets both use UTF-16 units.
  const entities = (message.entities || []).filter(entity => entity.url && Number.isInteger(entity.offset)
    && Number.isInteger(entity.length) && extractGiftLinks({ entities: [entity] }).length).sort((a, b) => b.offset - a.offset);
  for (const entity of entities) rest = rest.slice(0, entity.offset) + rest.slice(entity.offset + entity.length);
  rest = stripGiftLinks(rest);
  // Currency-only captions still describe the linked gifts, without requiring
  // a sale verb: for example, two gift links followed by "тонн/руб".
  rest = rest.replace(paymentCurrencyPattern, '');
  return /^[\s\p{P}\p{S}]*$/u.test(rest);
}

function isMassAdvertisement(text) {
  const normalized = text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/gu, ' ');
  const services = /(?:\btg\s+services\b|(?:тг|telegram|телеграм)[\s-]*услуги|услуги\s+(?:в\s+)?телеграм)/iu.test(normalized);
  const accounts = /(?:(?:тг|tg|telegram|телеграм)[\s-]*аккаунт|аккаунт.{0,30}(?:сша|рф|стран|номер))/iu.test(normalized);
  const stars = /(?:звезд|\bstars\b)/iu.test(normalized);
  const usernames = /(?:(?:нфт|nft)\s+юз|(?:куплю|продам|скупаю|скупка|продажа).{0,60}(?:юзы|юзернейм|юзернем|usernames?))/iu.test(normalized);
  const bulkBuying = /(?:куплю|скупаю|скупка).{0,45}(?:любые|ваши|все|оптом|много).{0,30}(?:подар|гифт|nft|нфт)/iu.test(normalized);
  const bonus = /(?:за\s+кажд\p{L}*.{0,70}(?:покупк|продаж).{0,50}(?:дарю|бонус|подарок)|(?:дарю|бонус).{0,50}за\s+кажд)/iu.test(normalized);
  const profileAd = /(?:подробности.{0,40}(?:канал|профил)|(?:все|всё).{0,30}канале.{0,30}профил)/iu.test(normalized);
  const cryptoServices = /(?:крипт|crypto).{0,20}(?:nft|нфт).{0,20}(?:скупк|продаж)/iu.test(normalized);
  // Combine independent advertising signals. Photos, reputation and a contact username alone do not mark a listing
  // as an advertisement. The separate short-message limit is applied below.
  return (services && (accounts || stars || usernames || cryptoServices || profileAd))
    || (accounts && (stars || usernames || cryptoServices))
    || (usernames && contextPattern.test(normalized) && (bulkBuying || bonus))
    || (bonus && (bulkBuying || usernames || services || profileAd));
}

function extractGiftLinks(message) {
  const text = message.message || '';
  const entityUrls = (message.entities || []).map(entity => entity.url || '').join(' ');
  const links = [...(text + ' ' + entityUrls).matchAll(giftPattern)].map(match => `https://t.me/${match[1]}`);
  return [...new Map(links.map(url => [url.toLowerCase(), url])).values()];
}

const usernameSaleLine = /^(?:сейл|селл|sell|продам|продаю)\s+(?:юзы|юзернеймы|usernames?)\s+(?:с|из)\s+профиля\s+по\s+/iu;
const pricedLine = new RegExp(String.raw`^\s*[-–—:=]?\s*\d+(?:[.,]\d+)?\s*(?:${paymentCurrencyPattern.source}|[₽$€])\s*[.!]?\s*$`, 'iu');
const pricedGiftCaption = new RegExp(String.raw`^\s*[-–—:=]?\s*\d+(?:[.,]\d+)?\s*(?:${paymentCurrencyPattern.source}|[₽$€])(?:[\s,\\]*\(?\s*(?:флор|floor)\s*[:=–—-]?\s*\d+(?:[.,]\d+)?\s*\)?)?(?:[\s,\\]*(?:только\s+)?(?:мркт|mrkt|маркет))?[\s.!\\]*$`, 'iu');

function hasPricedGiftsWithUsernameSale(text) {
  const lines = text.trim().split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  const lastLine = lines.pop() || '';
  if (!usernameSaleLine.test(lastLine) || !pricedLine.test(lastLine.replace(usernameSaleLine, ''))) return false;
  return lines.length > 0 && lines.every(line =>
    extractGiftLinks({ message: line }).some(url => /^https:\/\/t\.me\/nft\//i.test(url))
    && pricedLine.test(stripGiftLinks(line)));
}

const multiGiftTerms = new RegExp(String.raw`^\d+(?:[.,]\d+)?\s*(?:${paymentCurrencyPattern.source}|[₽$€])(?:\s*,\s*(?:\d+(?:[.,]\d+)?\s+если\s+зв[её]зды\s+ваши|без\s+торга|бч\s*\/\s*выведу\s+в\s+тг\s+вам))*[.!]?$`, 'iu');
const perGiftOffers = /^(?:предлог(?:и)?|предлагайте|предлы?|офферы|предложения)\s+за\s+каждый[.!]?$/iu;

function hasMultipleGiftTerms(text) {
  // Telegram text entities do not contain Markdown wrappers, but pasted
  // listings may still include them.
  const lines = text.replace(/&#x20;|&nbsp;/gi, ' ').split(/\r?\n/u);
  const gifts = new Set();
  let pending = false;
  for (const raw of lines) {
    const line = raw.replace(/[*\\]/g, '').trim();
    if (!line) continue;
    const links = extractGiftLinks({ message: line });
    if (links.length) {
      if (links.some(url => !/^https:\/\/t\.me\/nft\//i.test(url))) return false;
      links.forEach(url => gifts.add(url.toLowerCase()));
      pending = true;
    }
    const caption = stripGiftLinks(line).replace(/[\[\]()]/g, '').trim();
    if (!caption && links.length) continue;
    if (!pending || !(multiGiftTerms.test(caption) || perGiftOffers.test(caption))) return false;
    pending = false;
  }
  return gifts.size >= 2 && !pending;
}

function matchMessage(message, options = {}) {
  const text = message.message || '';
  // A linked gift can be offered for gift rows or usernames as payment.
  // Only exempt a complete, explicitly named exchange target list at the end.
  const exchangeTargets = /(?<!\p{L})обменяю\s+на\s+(?:гифты|подарки|строк[иу]\s+(?:гифтов|подарков))(?:(?:\s*[/,;]\s*|\s+или\s+)(?:гифты|подарки|строк[иу]\s+(?:гифтов|подарков)|юзы|юзернеймы|теги))*[\s.!]*$/iu;
  const exchange = exchangeTargets.test(text);
  const offeredGoods = exchange ? text.replace(exchangeTargets, '') : text;
  const pricedGifts = hasPricedGiftsWithUsernameSale(text);
  const multiGiftSale = text.length <= 500 && hasMultipleGiftTerms(text);
  if ((Array.from(text).length > MAX_MESSAGE_LENGTH && !multiGiftSale) || isMassAdvertisement(text)
    || buyingPattern.test(text) || (unrelatedGoods.test(offeredGoods) && !pricedGifts) || unrelatedOffer.test(text)) return null;
  const links = extractGiftLinks(message);
  const sale = salePattern.test(text);
  const quickSale = /(?<!\p{L})(?:фаст(?:ом)?|ниже\s+флор[а]?|по\s+флору)(?!\p{L})/iu.test(text);
  const buyerInvite = /(?<!\p{L})кто(?:-нибудь)?\s+(?:хочет|желает)\s+купить(?!\p{L})/iu.test(text);
  const offers = /(?<!\p{L})(?:предлог|предлаг|предлагай(?:те)?|предложени[яе]|предлы?|оффер[ыа]?)[\s,.:;—-]*(?:в\s*)?(?:лс|личк[ауе]|личные\s+сообщения)(?!\p{L})/iu.test(text);
  const profileSale = hasProfileSale(text);
  const ownedGiftSale = /(?<!\p{L})купите\s+мои\s+(?:нфт|nfts?|подарки|гифты)(?!\p{L})/iu.test(text);
  const collectingGiftOffers = /(?<!\p{L})собираю\s+офферы\s+на\s+(?:нфт|nfts?|подар\p{L}*|гифт\p{L}*)(?!\p{L})/iu.test(text)
    && /(?<!\p{L})(?:флор|floor|ласт\s+оффер|last\s+offer)\s*[:=–—-]?\s*\d+(?:[.,]\d+)?/iu.test(text);
  const folderExchange = links.some(url => /\/c\/\d+$/.test(url)) && /(?<!\p{L})обменяю(?!\p{L})/iu.test(text);
  const caption = stripGiftLinks(text);
  const priceWithTerms = links.some(url => /^https:\/\/t\.me\/nft\//i.test(url)) && pricedGiftCaption.test(caption.replace(/\\(?=\r?\n)/g, ''));
  const linkedSale = links.length > 0 && (pricedGifts || sale || offers || buyerInvite || exchange || quickSale || folderExchange || collectingGiftOffers || priceWithTerms || multiGiftSale);
  const bareLink = links.length > 0 && isBareGiftLink(message);
  const currencyCaption = bareLink && (caption.match(paymentCurrencyPattern) !== null || /[₽$€]/u.test(caption));
  const mode = options.mode || 'mixed';
  const matched = mode === 'links' ? linkedSale || bareLink : mode === 'sale' ? linkedSale || profileSale || ownedGiftSale || collectingGiftOffers || currencyCaption : linkedSale || bareLink || profileSale || ownedGiftSale || collectingGiftOffers;
  const keywords = (options.keywords || []).map(word => word.trim().toLowerCase()).filter(Boolean);
  if (!matched || (keywords.length && !keywords.some(word => (text + ' ' + links.join(' ')).toLowerCase().includes(word)))) return null;
  return { links, reason: collectingGiftOffers ? 'Предложения по подарку' : linkedSale ? offers && !sale ? 'Предложения по подарку' : 'Продажа подарка по ссылке' : profileSale ? 'Продажа подарков с профиля' : ownedGiftSale ? 'Продажа своих подарков' : 'Ссылка на подарок' };
}

function matchSavedResult(item) {
  return matchMessage({ message: item.text || '', entities: item.linkEntities || (item.links || []).map(url => ({ url })) });
}

function messageLink(chat, messageId) {
  if (chat.username) return `https://t.me/${chat.username}/${messageId}`;
  if (String(chat.id).startsWith('-100')) return `https://t.me/c/${String(chat.id).slice(4)}/${messageId}`;
  return null;
}

module.exports = { extractGiftLinks, stripGiftLinks, matchMessage, messageLink, isMassAdvertisement, matchSavedResult, hasProfileSale, MAX_MESSAGE_LENGTH };
