const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Api } = require('teleproto');
const { observeCodeRequests, describeDelivery } = require('../auth-diagnostics');

function request() { return new Api.auth.SendCode({ phoneNumber: '+10000000000', apiId: 42, apiHash: 'b'.repeat(32), settings: new Api.CodeSettings({}) }); }

test('real SendCode request reaches invoke once; confirmation waits for Telegram response', async () => {
  const events = [];
  let resolve;
  let calls = 0;
  let observed;
  const client = { invoke(req) { calls++; observed = req; return new Promise(done => { resolve = done; }); } };
  observeCodeRequests(client, event => events.push(event));
  const req = request();
  const pending = client.invoke(req);
  assert.equal(calls, 1);
  assert.equal(observed, req);
  assert.equal(events.length, 1);
  assert.equal(events[0].phase, 'requesting');
  const response = new Api.auth.SentCode({ type: new Api.auth.SentCodeTypeApp({ length: 5 }), phoneCodeHash: 'private-test-phone-code-hash' });
  resolve(response);
  assert.equal(await pending, response);
  assert.equal(events[1].phase, 'confirmed');
  assert.equal(events[1].method, 'app');
  assert.equal(events[1].codeLength, 5);
  for (const secret of [req.phoneNumber, req.apiHash, response.phoneCodeHash]) assert.equal(JSON.stringify(events).includes(secret), false);
});

test('request failure is preserved and never reported as confirmed', async () => {
  const events = [];
  const error = Object.assign(new Error(), { errorMessage: 'API_ID_INVALID' });
  const client = { async invoke() { throw error; } };
  observeCodeRequests(client, event => events.push(event));
  await assert.rejects(client.invoke(request()), candidate => candidate === error);
  assert.deepEqual(events.map(event => event.phase), ['requesting', 'error']);
  assert.match(events[1].text, /API_ID_INVALID/);
});

test('delivery information follows Telegram type instead of assuming app or SMS', () => {
  assert.equal(describeDelivery({ type: new Api.auth.SentCodeTypeSms({ length: 5 }) }).method, 'sms');
  assert.equal(describeDelivery({ type: { className: 'auth.SentCodeTypeEmailCode' } }).method, 'email');
  assert.equal(describeDelivery({ type: { className: 'auth.SentCodeTypeFirebaseSms' } }).method, 'firebase');
  assert.equal(describeDelivery({ type: { className: 'future-type' } }).method, 'unknown');
});

test('slow response is shown as waiting, without sending an extra code request', async () => {
  const { setTimeout: delay } = require('node:timers/promises');
  const events = [];
  let resolve;
  let calls = 0;
  const client = { invoke() { calls++; return new Promise(done => { resolve = done; }); } };
  observeCodeRequests(client, event => events.push(event), 1);
  const pending = client.invoke(request());
  await delay(10);
  assert.deepEqual(events.map(event => event.phase), ['requesting', 'waiting']);
  assert.equal(calls, 1);
  resolve({ type: new Api.auth.SentCodeTypeApp({ length: 5 }) });
  await pending;
  assert.equal(events.at(-1).phase, 'confirmed');
});
