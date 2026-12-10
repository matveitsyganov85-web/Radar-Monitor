const { test } = require('node:test');
const assert = require('node:assert/strict');
const { allowedHost, allowedOrigin, authorized } = require('../access');
test('local access rejects DNS rebinding and arbitrary hosts', () => {
  assert.ok(allowedHost('127.0.0.1:8787', 8787, false));
  assert.equal(allowedHost('evil.example', 8787, false), false);
  assert.equal(allowedHost('abcd.trycloudflare.com', 8787, false), false);
});
test('remote hosts limited to exact quick tunnel suffix, HTTPS origin only', () => {
  assert.ok(allowedHost('some-words.trycloudflare.com', 8787, true));
  assert.equal(allowedHost('some-words.trycloudflare.com.evil.com', 8787, true), false);
  assert.equal(allowedOrigin('https://evil.com', 'some-words.trycloudflare.com', 8787, true), false);
  assert.equal(allowedOrigin('http://some-words.trycloudflare.com', 'some-words.trycloudflare.com', 8787, true), false);
  assert.ok(allowedOrigin('https://some-words.trycloudflare.com', 'some-words.trycloudflare.com', 8787, true));
});
test('remote password required and checked as full credential', () => {
  const header = 'Basic ' + Buffer.from('radar:secret').toString('base64');
  assert.ok(authorized(header, 'secret'));
  assert.equal(authorized(undefined, 'secret'), false);
  assert.equal(authorized(header, 'other'), false);
});
