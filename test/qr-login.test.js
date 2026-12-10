const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TelegramClient, Api } = require('teleproto');
const { StringSession } = require('teleproto/sessions');
const { selectPhoneOrQr, createQrImage } = require('../qr-login');

test('QR choice switches actual library auth flow to QR without sending a phone code', async () => {
  const credentials = { apiId: 42, apiHash: 'b'.repeat(32) };
  const client = new TelegramClient(new StringSession(''), credentials.apiId, credentials.apiHash, {});
  client.setLogLevel('none');
  let requests = 0;
  let qrStarted = false;
  client.invoke = async () => { requests++; throw new Error('No network expected'); };
  client.signInUserWithQrCode = async (supplied, params) => {
    assert.deepEqual(supplied, credentials); qrStarted = true;
    await params.qrCode({ token: Buffer.from('synthetic-login-token'), expires: 12345 });
    return { id: 42 };
  };
  const ui = { async chooseMethod() { return 'qr'; }, report() {}, ask() { throw new Error('Phone prompt must not appear'); } };
  let qrDelivered = false;
  const result = await client.signInUser(credentials, {
    phoneNumber: () => selectPhoneOrQr(ui),
    qrCode: async info => { assert.ok(Buffer.isBuffer(info.token)); qrDelivered = true; },
    onError: () => true
  });
  assert.equal(result.id, 42);
  assert.ok(qrStarted && qrDelivered);
  assert.equal(requests, 0);
});

test('phone option preserves SendCode and SignIn through actual library auth flow', async () => {
  const credentials = { apiId: 42, apiHash: 'b'.repeat(32) };
  const client = new TelegramClient(new StringSession(''), credentials.apiId, credentials.apiHash, {});
  client.setLogLevel('none');
  const calls = [];
  client.invoke = async req => {
    calls.push(req.className);
    if (req instanceof Api.auth.SendCode) {
      assert.equal(req.phoneNumber, '+10000000000');
      return new Api.auth.SentCode({ type: new Api.auth.SentCodeTypeApp({ length: 5 }), phoneCodeHash: 'synthetic-hash' });
    }
    assert.ok(req instanceof Api.auth.SignIn);
    assert.equal(req.phoneCode, '12345');
    return new Api.auth.Authorization({ user: new Api.User({ id: 42 }) });
  };
  const ui = { async chooseMethod() { return 'phone'; }, async ask() { return '+1 (000) 000-0000'; }, report() {} };
  const result = await client.signInUser(credentials, { phoneNumber: () => selectPhoneOrQr(ui), phoneCode: async () => '12345', onError: () => true });
  assert.equal(result.id, 42);
  assert.deepEqual(calls, ['auth.SendCode', 'auth.SignIn']);
});

test('QR image is rendered locally as PNG, rejecting empty tokens', async () => {
  const image = await createQrImage(Buffer.from('synthetic-login-token'));
  assert.ok(image.startsWith('data:image/png;base64,'));
  assert.equal(Buffer.from(image.split(',')[1], 'base64').subarray(1, 4).toString(), 'PNG');
  await assert.rejects(createQrImage(Buffer.alloc(0)), /QR_TOKEN_INVALID/);
});
