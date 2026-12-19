const { test } = require('node:test');
const assert = require('node:assert/strict');
const { giftPreview, parseGiftPreview } = require('../gift-preview');

const html = '<meta property="og:title" content="Big Year #1"><meta property="og:image" content="https://cdn4.telesco.pe/file/example.jpg"><meta property="og:description" content="Model: A &amp; B">';

test('gift previews use Telegram images and decoded metadata only', () => {
  assert.deepEqual(parseGiftPreview(html), {
    title: 'Big Year #1', image: 'https://cdn4.telesco.pe/file/example.jpg', description: 'Model: A & B'
  });
  assert.equal(parseGiftPreview(html.replace('cdn4.telesco.pe', 'example.com')), null);
});

test('preview requests validate slugs and coalesce repeated fetching', async () => {
  let calls = 0;
  const fetchPage = async url => {
    calls++;
    assert.equal(url, 'https://t.me/nft/BigYear-1');
    return { ok: true, text: async () => html };
  };
  assert.equal(await giftPreview('../anything', fetchPage), null);
  const values = await Promise.all([giftPreview('BigYear-1', fetchPage), giftPreview('BigYear-1', fetchPage)]);
  assert.equal(calls, 1);
  assert.deepEqual(values[0], values[1]);
  assert.equal(values[0].fallbackImage, 'https://nft.fragment.com/gift/bigyear-1.webp');
});
