import assert from 'node:assert/strict';
import test from 'node:test';
import { mountFarmChat } from '../farm-chat.js';
import { farmChatText } from '../farm-chat-copy.js';

function mountScanner(t, language, responses, {
  attachPhoto = true,
  checkAvailability = () => Response.json({ available: true }),
} = {}) {
  const submitters = new Map();
  const connectionEvents = new Map();
  const elements = new Map();
  const element = () => ({
    value: '',
    children: [],
    dataset: {},
    append(...children) { this.children.push(...children); },
    addEventListener(name, handler) { if (name === 'submit') submitters.set(name, handler); },
    setAttribute() {},
    scrollIntoView() {},
  });
  const get = selector => {
    if (!elements.has(selector)) elements.set(selector, element());
    return elements.get(selector);
  };
  function browserGlobal(name, value) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  const jpeg = 'data:image/jpeg;base64,/9j/2Q==';
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    if (options.method !== 'POST') return checkAvailability();
    requests.push(JSON.parse(options.body));
    const status = responses.shift();
    assert.ok(status, 'Unexpected extra submission');
    return Response.json(status === 200 ? { answer: 'Check soil moisture.' } : {}, { status });
  });
  browserGlobal('document', {
    querySelector: get,
    createElement: tag => tag === 'canvas' ? {
      getContext: () => ({ fillRect() {}, drawImage() {} }),
      toDataURL: () => jpeg,
    } : element(),
  });
  browserGlobal('window', { addEventListener: (name, handler) => connectionEvents.set(name, handler) });
  const network = { onLine: true };
  browserGlobal('navigator', network);
  const requests = [];
  const scanner = mountFarmChat({}, () => language, undefined, () => 'potato');
  const question = get('#farm-question');
  question.value = language === 'hi' ? 'पत्ते पर धब्बे क्यों हैं?' : 'What could cause these leaf spots?';
  if (attachPhoto) scanner.setPhoto({ naturalWidth: 500, naturalHeight: 500 });
  const ask = async () => {
    await new Promise(resolve => setImmediate(resolve));
    await submitters.get('submit')({ preventDefault() {}, submitter: get('#farm-chat-online') });
  };
  return {
    ask, requests, question, jpeg, transcript: get('#farm-chat-turns'),
    notice: get('#farm-chat-status'), online: get('#farm-chat-online'),
    setPhoto: scanner.setPhoto,
    setConnected(connected) {
      network.onLine = connected;
      connectionEvents.get(connected ? 'online' : 'offline')();
    },
  };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('the startup check recovers from gateway errors and preserves the draft and photo', async t => {
  const timers = [];
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => timers.push({ callback, delay }));
  const statuses = [502, 503, 200];
  const scanner = mountScanner(t, 'hi', [200], {
    checkAvailability: () => Response.json({ available: true }, { status: statuses.shift() }),
  });
  const draft = scanner.question.value;
  for (const expectedDelay of [1500, 4000]) {
    await flush();
    assert.equal(scanner.online.hidden, true);
    const { callback, delay } = timers.shift();
    assert.equal(delay, expectedDelay);
    callback();
  }
  await flush();
  assert.equal(scanner.online.hidden, false);
  assert.equal(scanner.question.value, draft);
  assert.equal(timers.length, 0);
  await scanner.ask();
  assert.equal(scanner.requests[0].image, scanner.jpeg);
  assert.equal(scanner.requests[0].crop, 'potato');
  assert.equal(scanner.requests[0].turns[0].text, draft);
});

test('going offline stops pending startup retries and reconnecting checks again', async t => {
  const timers = [];
  t.mock.method(globalThis, 'setTimeout', callback => timers.push(callback));
  const statuses = [504, 200];
  const scanner = mountScanner(t, 'en', [], {
    checkAvailability: () => Response.json({ available: true }, { status: statuses.shift() }),
  });
  await flush();
  scanner.setConnected(false);
  timers.shift()();
  await flush();
  assert.deepEqual(statuses, [200]);
  assert.equal(scanner.online.hidden, true);
  scanner.setConnected(true);
  await flush();
  assert.equal(scanner.online.hidden, false);
  assert.equal(timers.length, 0);
});

test('an explicitly disabled online service does not schedule another check', async t => {
  const schedule = t.mock.method(globalThis, 'setTimeout');
  const scanner = mountScanner(t, 'en', [], {
    checkAvailability: () => Response.json({ available: false }),
  });
  await flush();
  assert.equal(scanner.online.hidden, true);
  assert.equal(schedule.mock.callCount(), 0);
});

test('a draft waits for its selected photo to load before submitting', async t => {
  const scanner = mountScanner(t, 'en', [200], { attachPhoto: false });
  const draft = scanner.question.value;
  scanner.setPhoto(null, { loading: true });
  await scanner.ask();
  assert.equal(scanner.online.disabled, true);
  assert.equal(scanner.requests.length, 0);
  assert.equal(scanner.question.value, draft);

  scanner.setPhoto({ naturalWidth: 500, naturalHeight: 500 });
  await scanner.ask();
  assert.equal(scanner.requests[0].image, scanner.jpeg);
  assert.equal(scanner.requests[0].turns[0].text, draft);
});

test('Ask online retries a 502 exactly once with the same photo and question', async t => {
  const scanner = mountScanner(t, 'en', [502, 200]);
  const question = scanner.question.value;
  await scanner.ask();
  assert.equal(scanner.requests.length, 2);
  assert.deepEqual(scanner.requests[0], scanner.requests[1]);
  assert.equal(scanner.requests[1].image, scanner.jpeg);
  assert.equal(scanner.requests[1].crop, 'potato');
  assert.deepEqual(scanner.requests[1].turns, [{ role: 'user', text: question }]);
  assert.equal(scanner.transcript.children.length, 2);
  assert.equal(scanner.question.value, '');
});

for (const language of ['en', 'hi']) {
  test('two 502 responses keep the photo and question with a message in ' + language, async t => {
    const scanner = mountScanner(t, language, [502, 502, 200]);
    const question = scanner.question.value;
    await scanner.ask();
    assert.equal(scanner.requests.length, 2);
    assert.equal(scanner.question.value, question);
    assert.equal(scanner.notice.textContent, farmChatText('onlineFailed', language));
    assert.equal(scanner.transcript.children.length, 0);
    await scanner.ask();
    assert.deepEqual(scanner.requests[2], scanner.requests[0]);
    assert.equal(scanner.transcript.children.length, 2);
  });
}

test('a text-only request with a non-502 error is sent once', async t => {
  const scanner = mountScanner(t, 'en', [429], { attachPhoto: false });
  const question = scanner.question.value;
  await scanner.ask();
  assert.equal(scanner.requests.length, 1);
  assert.equal(scanner.requests[0].image, undefined);
  assert.equal(scanner.question.value, question);
  assert.equal(scanner.notice.textContent, farmChatText('onlineFailed', 'en'));
});
