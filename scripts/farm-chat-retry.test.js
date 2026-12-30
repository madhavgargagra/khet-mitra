import assert from 'node:assert/strict';
import test from 'node:test';
import { mountFarmChat } from '../farm-chat.js';
import { farmChatText } from '../farm-chat-copy.js';

function mountScanner(t, language, responses, { attachPhoto = true } = {}) {
  const submitters = new Map();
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
    if (options.method !== 'POST') return Response.json({ available: true });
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
  browserGlobal('window', { addEventListener() {} });
  browserGlobal('navigator', { onLine: true });
  const requests = [];
  const scanner = mountFarmChat({}, () => language, undefined, () => 'potato');
  const question = get('#farm-question');
  question.value = language === 'hi' ? 'पत्ते पर धब्बे क्यों हैं?' : 'What could cause these leaf spots?';
  if (attachPhoto) scanner.setPhoto({ naturalWidth: 500, naturalHeight: 500 });
  const ask = async () => {
    await new Promise(resolve => setImmediate(resolve));
    await submitters.get('submit')({ preventDefault() {}, submitter: get('#farm-chat-online') });
  };
  return { ask, requests, question, jpeg, transcript: get('#farm-chat-turns'), notice: get('#farm-chat-status') };
}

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
