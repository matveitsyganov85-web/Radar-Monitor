const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate } = require('node:timers/promises');
const { SearchEngine } = require('../engine');
const { validateOptions } = require('../server');
const chat = { id: '-100123', title: 'Тест', entity: {} };
const msg = (id, date) => ({ id, date, message: 'Продам подарок t.me/nft/BigYear-26697' });
const options = { chatIds: [chat.id], kind: 'history', mode: 'mixed', keywords: [], from: 100000, to: 200000, maxPerChat: 10000 };
async function finished(engine) { for (let i = 0; i < 100; i++) { if (!engine.busy()) return; await setImmediate(); } throw new Error('Search did not finish'); }

test('period boundaries, duplicate results and complete status', async () => {
  const client = { async *iterMessages(entity, settings) {
    assert.equal(settings.offsetDate, 201);
    for (const m of [msg(4, 201), msg(3, 200), msg(2, 100), msg(1, 99)]) yield m;
  }};
  const engine = new SearchEngine(client, [chat], () => {});
  engine.start(options); await finished(engine);
  assert.equal(engine.state().status, 'done');
  assert.deepEqual(engine.results.map(m => m.id), [3, 2]);
  assert.equal(engine.state().scanned, 2);
  engine.start(options); await finished(engine);
  assert.equal(engine.results.length, 2);
  assert.equal(engine.state().found, 0);
});
test('truncated history is explicitly partial', async () => {
  const engine = new SearchEngine({ async *iterMessages() { yield msg(3, 200); yield msg(2, 150); } }, [chat], () => {});
  engine.start({ ...options, maxPerChat: 1 }); await finished(engine);
  assert.equal(engine.state().status, 'partial');
  assert.match(engine.state().warnings[0], /часть периода/);
  assert.equal(engine.results.length, 1);
});
test('stop prevents messages arriving from an in-flight history request', async () => {
  let release;
  const engine = new SearchEngine({ async *iterMessages() {
    await new Promise(resolve => { release = resolve; }); yield msg(1, 150);
  } }, [chat], () => {});
  engine.start(options);
  assert.throws(() => engine.start(options), /останови/);
  engine.stop(); release(); await finished(engine);
  assert.equal(engine.state().status, 'stopped'); assert.equal(engine.results.length, 0);
});
test('Telegram flood limit is exposed and not silently skipped', async () => {
  const engine = new SearchEngine({ async *iterMessages() { const err = new Error(); err.seconds = 60; throw err; } }, [chat], () => {});
  engine.start(options); await finished(engine);
  assert.equal(engine.state().status, 'error'); assert.match(engine.state().warnings[0], /60 секунд/);
});
test('new messages: chosen chats only, cutoff, stop removes handler', () => {
  let handler; let removed = false;
  const client = { addEventHandler(fn) { handler = fn; }, removeEventHandler(fn) { assert.equal(handler, fn); removed = true; } };
  const engine = new SearchEngine(client, [chat], () => {});
  engine.start({ ...options, kind: 'live', minutes: 1 });
  try {
    const now = Math.floor(engine.state().startedAt / 1000);
    handler({ chatId: chat.id, message: msg(1, now - 1) });
    handler({ chatId: '-100999', message: msg(2, now) });
    handler({ chatId: chat.id, message: msg(3, now) });
    assert.equal(engine.results.length, 1);
    engine.stop();
    handler({ chatId: chat.id, message: msg(4, now) });
    assert.equal(engine.results.length, 1); assert.ok(removed);
    assert.equal(engine.state().status, 'stopped');
  } finally { engine.stop(); }
});
test('validation rejects invalid dates, future dates, timers, unlimited scans', () => {
  assert.throws(() => validateOptions({ ...options, from: null }));
  assert.throws(() => validateOptions({ ...options, to: Date.now() + 120000 }));
  assert.throws(() => validateOptions({ ...options, kind: 'live', minutes: 0 }));
  assert.throws(() => validateOptions({ ...options, maxPerChat: -1 }));
  assert.throws(() => validateOptions({ ...options, chatIds: ['a'], keywords: [1] }));
  assert.equal(validateOptions(options).maxPerChat, 10000);
});

test('clear works during live search, resets saved results and continues receiving new messages', () => {
  let handler;
  let removed = false;
  const saves = [];
  const client = { addEventHandler(fn) { handler = fn; }, removeEventHandler() { removed = true; } };
  const engine = new SearchEngine(client, [chat], rows => saves.push([...rows]));
  engine.start({ ...options, kind: 'live', minutes: 1 });
  try {
    const now = Math.floor(engine.state().startedAt / 1000);
    handler({ chatId: chat.id, message: msg(1, now) });
    assert.equal(engine.results.length, 1);
    engine.clear();
    assert.deepEqual(engine.results, []);
    assert.equal(engine.state().found, 0);
    assert.equal(engine.state().status, 'running');
    assert.deepEqual(saves.at(-1), []);
    assert.equal(removed, false);
    handler({ chatId: chat.id, message: msg(2, now) });
    assert.equal(engine.results.length, 1);
    assert.equal(engine.results[0].id, 2);
    assert.equal(engine.state().found, 1);
  } finally { engine.stop(); }
});
