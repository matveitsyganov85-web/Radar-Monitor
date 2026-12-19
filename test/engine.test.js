const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate } = require('node:timers/promises');
const { SearchEngine, exactMessageKey } = require('../engine');
const { validateOptions } = require('../server');
const chat = { id: '-100123', title: 'Тест', entity: {} };
const msg = (id, date) => ({ id, date, message: `Продам подарок t.me/nft/BigYear-${26697 + id}` });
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

test('duplicates across chats ignore spacing and case while different conditions remain', () => {
  const engine = new SearchEngine({}, [chat], () => {});
  const job = { cancelled: false, found: 0 };
  const text = 'Продам монохромный подарок https://t.me/nft/BigYear-26697';
  engine.add({ id: 1, date: 100, message: text }, chat, options, job);
  engine.add({ id: 2, date: 100, message: text }, { ...chat, id: '-100456' }, options, job);
  assert.equal(engine.results.length, 1);
  for (const [i, variant] of [text.replace('монохромный подарок', 'монохромный  подарок'), text.replace('Продам', 'продам'), text + '\nЦена 50', text.replace('26697', '26698')].entries()) {
    engine.add({ id: i + 3, date: 100, message: variant }, chat, options, job);
  }
  assert.equal(engine.results.length, 3);
  assert.equal(job.found, 3);
  engine.clear();
  engine.add({ id: 10, date: 100, message: text }, chat, options, job);
  assert.equal(engine.results.length, 0);
});

test('saved exact duplicates are removed and their text remains blocked after restart', () => {
  const engine = new SearchEngine({}, [chat], () => {});
  const text = 'https://t.me/nft/BigYear-26697';
  engine.restoreResults([
    { key: 'a:1', text, linkEntities: [], date: 200 },
    { key: 'b:2', text, linkEntities: [], date: 100 },
    { key: 'c:3', text: text + ' ', linkEntities: [], date: 100 }
  ]);
  assert.equal(engine.results.length, 1);
  engine.add({ id: 999, date: 300, message: text }, chat, options, { cancelled: false, found: 0 });
  assert.equal(engine.results.length, 1);
});

test('identical text with different hidden gift links keeps both gifts', () => {
  const engine = new SearchEngine({}, [chat], () => {});
  const job = { cancelled: false, found: 0 };
  for (const [i, number] of [26697, 26698, 26697].entries()) {
    engine.add({ id: i + 1, date: 100, message: 'Продам подарок', entities: [{ url: `https://t.me/nft/BigYear-${number}`, offset: 7, length: 7 }] }, chat, options, job);
  }
  assert.equal(engine.results.length, 2);
});

test('profile sales distinguish authors and allow new posts after restart', () => {
  let deleted = [];
  const engine = new SearchEngine({}, [chat], () => {}, { saveDeleted: values => { deleted = values; } });
  const job = { cancelled: false, found: 0 };
  const text = 'продам нфт в профиле';
  const add = (target, id, senderId, source = chat, message = text) =>
    target.add({ id, date: 150, message, senderId }, source, options, job);
  add(engine, 1, 123n);
  add(engine, 2, 456n);
  add(engine, 3, 123n, { ...chat, id: '-100456' });
  assert.equal(engine.results.length, 2);
  assert.deepEqual(engine.results.map(row => row.senderId), ['123', '456']);
  const saved = JSON.parse(JSON.stringify(engine.results));
  engine.remove(saved[0].key);
  add(engine, 4, 123n);
  assert.equal(engine.results.length, 1);
  assert.equal(deleted.length, 0);
  const restarted = new SearchEngine({}, [chat], () => {}, { deleted });
  restarted.restoreResults(saved.slice(1));
  add(restarted, 4, 123n);
  add(restarted, 5, 789n);
  add(restarted, 8, 456n);
  assert.deepEqual(restarted.results.map(row => row.senderId), ['456', '123', '789', '456']);
  add(restarted, 9, 456n);
  assert.equal(restarted.results.length, 4);
  restarted.clear();
  add(restarted, 10, 456n);
  assert.equal(restarted.results.length, 0);
  const linked = text + ' https://t.me/nft/BigYear-26697';
  add(restarted, 6, 123n, chat, linked);
  add(restarted, 7, 456n, chat, linked);
  assert.equal(restarted.results.length, 1);
});

test('reported JellyBunny duplicate ignores bot link formatting and redundant gift URL entities', () => {
  const engine = new SearchEngine({}, [chat], () => {});
  const job = { cancelled: false, found: 0 };
  const text = 'Продам монохромный подарок на мркт\n\nhttps://t.me/nft/JellyBunny-104461\nОтпpавлено с помощью @juruvus';
  const variants = [
    [],
    [{ url: 'https://t.me/juruvus?start=tracking-a' }],
    [{ url: 'https://t.me/nft/JellyBunny-104461' }, { url: 'https://t.me/juruvus?start=tracking-b' }]
  ];
  for (const [i, entities] of variants.entries()) engine.add({ id: i + 1, date: 100, message: text, entities }, { ...chat, id: String(-100123 - i) }, options, job);
  assert.equal(engine.results.length, 1);
  assert.equal(job.found, 1);
  engine.restoreResults(variants.map((linkEntities, i) => ({ key: `chat:${i}`, text, linkEntities })));
  assert.equal(engine.results.length, 1);
  engine.add({ id: 20, date: 100, message: text.replace('104461', '104462') }, chat, options, job);
  assert.equal(engine.results.length, 2);
});


test('reported broadcast variants collapse, but different gift, price and conditions remain', () => {
  const key = text => exactMessageKey({ text });
  const bunny = 'Продам монохромный подарок на мркт\n\nhttps://t.me/nft/JellyBunny-104461\n';
  assert.equal(key(bunny + 'Рассылка чеpез @axgux'), key(bunny + 'Передaно через @jruvus'));
  assert.equal(key(bunny + 'Отпpавлено с помощью @juruvus'), key(bunny));
  const socks = 'https://t.me/nft/FreshSocks-39219\n';
  assert.equal(key(socks + 'продаётся'), key(socks + 'продам нфт'));
  assert.equal(key(socks), key(socks + 'продам нфт'));
  const medal = 'https://t.me/nft/VictoryMedal-38221 |\nКрипта/тоны\nНе ниже ордера\nПисать лсt.me/tonamra\n\nПродам за 1200₽ https://t.me/nft/LibertyFigure-37516\nПисать в лс @frias';
  assert.equal(key(medal), key('Курс\n' + medal));
  assert.notEqual(key(medal), key(medal.replace('1200', '1300')));
  assert.notEqual(key(medal), key(medal.replace('Не ниже ордера', 'Только рубли')));
  assert.notEqual(key(socks), key(socks.replace('39219', '39220')));
});

test('single removal leaves other cards intact, persists it and blocks immediate repeat broadcasts', () => {
  const saves = [];
  const engine = new SearchEngine({}, [chat], rows => saves.push([...rows]));
  const job = { cancelled: false, found: 0 };
  engine.add(msg(1, 150), chat, options, job);
  engine.add(msg(2, 150), chat, options, job);
  assert.equal(engine.remove(chat.id + ':1'), true);
  assert.equal(engine.results.length, 1);
  assert.equal(engine.results[0].id, 2);
  assert.equal(job.found, 1);
  assert.equal(saves.at(-1).length, 1);
  assert.equal(engine.remove('missing'), false);
  assert.equal(job.found, 1);
  engine.add({ ...msg(1, 150), id: 3 }, chat, options, job);
  assert.equal(engine.results.length, 1);
});

test('individual deletions stay suppressed after clear, cross-chat reposts and restart', () => {
  let deleted = [];
  const engine = new SearchEngine({}, [chat], () => {}, { saveDeleted: values => { deleted = values; } });
  const job = { cancelled: false, found: 0 };
  const original = msg(1, 150);
  engine.add(original, chat, options, job);
  const saved = [...engine.results];
  assert.equal(engine.remove(saved[0].key), true);
  assert.equal(deleted.length, 4);
  assert.match(deleted[0], /^[a-f0-9]{64}$/);
  engine.clear();
  engine.add({ ...original, id: 2 }, { ...chat, id: '-100999' }, options, job);
  assert.equal(engine.results.length, 0);
  const restarted = new SearchEngine({}, [chat], () => {}, { deleted });
  restarted.restoreResults(saved);
  assert.equal(restarted.results.length, 0, 'stale saved results cannot restore a deleted listing');
  restarted.add({ ...original, id: 3 }, chat, options, job);
  assert.equal(restarted.results.length, 0);
  restarted.add({ ...original, id: 5, message: original.message.toUpperCase().replace(/ /g, '  ') }, { ...chat, id: '-100999' }, options, job);
  assert.equal(restarted.results.length, 0, 'formatting-only repost remains blocked after restart');
  restarted.add({ ...original, id: 4, message: original.message + ' Цена 50' }, chat, options, job);
  assert.equal(restarted.results.length, 1, 'different terms remain eligible');
});

test('failed deletion persistence leaves the listing and counter intact', () => {
  const engine = new SearchEngine({}, [chat], () => {}, { saveDeleted: () => { throw Error('disk error'); } });
  const job = { cancelled: false, found: 0 };
  engine.add(msg(1, 150), chat, options, job);
  assert.throws(() => engine.remove(engine.results[0].key), /disk error/);
  assert.equal(engine.results.length, 1);
  assert.equal(job.found, 1);
});

test('folder links share deduplication across plain and hidden URLs but keep separate folders', () => {
  const url = 'https://t.me/rosysettt/c/1';
  const plain = { message: 'Продам ' + url };
  const hidden = { message: 'Продам папку', entities: [{ url, offset: 7, length: 5 }] };
  assert.equal(exactMessageKey(plain), exactMessageKey(hidden));
  assert.notEqual(exactMessageKey(plain), exactMessageKey({ message: 'Продам https://t.me/rosysettt/c/2' }));
});

test('identical text and gift stay unique when the same visible label is linked differently', () => {
  const engine = new SearchEngine({}, [chat], () => {});
  const job = { cancelled: false, found: 0 };
  const text = 'Продам подарок, цена 10 TON';
  const url = 'https://t.me/nft/BigYear-26697';
  const entities = [{ url, offset: 7, length: 7 }];
  engine.add({ id: 1, date: 100, message: text, entities }, chat, options, job);
  engine.add({ id: 2, date: 101, message: text, entities: [{ url, offset: 0, length: 14 }] }, { ...chat, id: '-100456' }, options, job);
  assert.equal(engine.results.length, 1);
  assert.equal(job.found, 1);
  const first = engine.results[0];
  engine.restoreResults([first, { ...first, key: 'other:2', linkEntities: [{ url }] }]);
  assert.deepEqual(engine.results, [first]);
});

 test('clearing persists fingerprints and blocks cross-chat reposts after restart', () => {
  let deleted = [];
  const engine = new SearchEngine({}, [chat], () => {}, { saveDeleted: values => { deleted = values; } });
  const job = { cancelled: false, found: 0 };
  const original = msg(1, 150);
  engine.add(original, chat, options, job);
  const stale = [...engine.results];
  engine.clear();
  engine.add({ ...original, id: 2 }, { ...chat, id: '-100456' }, options, job);
  assert.equal(engine.results.length, 0);
  const restarted = new SearchEngine({}, [chat], () => {}, { deleted });
  restarted.restoreResults(stale);
  restarted.add({ ...original, id: 3 }, chat, options, job);
  assert.equal(restarted.results.length, 0);
  restarted.add({ ...original, id: 4, message: original.message + ' Цена 50' }, chat, options, job);
  assert.equal(restarted.results.length, 1);
});
