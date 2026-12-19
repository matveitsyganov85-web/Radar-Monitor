'use strict';

const cache = new Map();
const giftPath = /^\/nft\/[a-z0-9]+-\d+$/i;

function decodeMeta(value) {
  return value.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[0-9a-f]+);/gi, entity => {
    const named = { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' };
    if (entity in named) return named[entity];
    const code = entity.startsWith('&#x') ? parseInt(entity.slice(3), 16) : parseInt(entity.slice(2), 10);
    return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

function parseGiftPreview(html) {
  const meta = name => decodeMeta(html.match(new RegExp('<meta\\s+property="og:' + name + '"\\s+content="([^"]*)"','i'))?.[1] || '');
  const image = meta('image');
  if (!/^https:\/\/cdn\d+\.telesco\.pe\/file\/[a-z0-9_./-]+$/i.test(image)) return null;
  return { title: meta('title'), description: meta('description'), image };
}

async function giftPreview(slug, fetchPage = fetch) {
  if (!giftPath.test('/nft/' + slug)) return null;
  const key = slug.toLowerCase();
  const existing = cache.get(key);
  if (existing && existing.expires > Date.now()) return existing.promise;
  const entry = { expires: Date.now() + 3600000 };
  entry.promise = (async () => {
    try {
      const response = await fetchPage('https://t.me/nft/' + slug, { redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (!response.ok) return null;
      const preview = parseGiftPreview(await response.text());
      return preview && { ...preview, fallbackImage: 'https://nft.fragment.com/gift/' + key + '.webp' };
    } catch { return null; }
  })();
  cache.set(key, entry);
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  const value = await entry.promise;
  if (!value) entry.expires = Date.now() + 60000;
  return value;
}

module.exports = { giftPreview, parseGiftPreview };
