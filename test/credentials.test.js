const { test } = require('node:test');
const assert = require('node:assert/strict');
const { collectCredentials, validConfig, describeError } = require('../credentials');

test('empty or malformed API values retry locally instead of exiting', async () => {
  const hash = 'a'.repeat(32);
  const answers = ['', 'not-a-number', '12345', '', 'invalid', hash];
  const reports = [];
  const labels = [];
  const config = await collectCredentials(async (label, hidden) => {
    labels.push({ label, hidden }); return answers.shift();
  }, text => reports.push(text));
  assert.deepEqual(config, { apiId: 12345, apiHash: hash });
  assert.equal(answers.length, 0);
  assert.ok(reports.some(text => text.includes('API ID не введён')));
  assert.ok(reports.some(text => text.includes('API hash не введён')));
  assert.ok(reports.some(text => text.includes('введено 7 символов')));
  assert.ok(labels.filter(item => item.label.startsWith('API hash')).every(item => item.hidden));
  assert.equal(reports.join('\n').includes(hash), false);
});

test('saved API config is validated without exposing its values', () => {
  assert.ok(validConfig({ apiId: 42, apiHash: 'b'.repeat(32) }));
  for (const config of [null, {}, { apiId: '42', apiHash: 'b'.repeat(32) }, { apiId: 42, apiHash: '' }, { apiId: 0, apiHash: 'b'.repeat(32) }]) assert.equal(validConfig(config), false);
});

test('startup errors distinguish API rejection, network timeout and rate limits', () => {
  assert.match(describeError({ errorMessage: 'API_ID_INVALID' }), /API ID или hash/);
  assert.match(describeError({ code: 'ETIMEDOUT' }), /время подключения/);
  assert.match(describeError({ seconds: 60 }), /60 секунд/);
  assert.match(describeError(new Error('AUTH_USER_CANCEL')), /указанной выше/);
  assert.equal(describeError(new Error('private value abcdef1234567890')).includes('abcdef1234567890'), false);
});
