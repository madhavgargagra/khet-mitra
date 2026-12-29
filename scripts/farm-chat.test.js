import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createFarmChat } from '../farm-chat-api.mjs';

const image = 'data:image/jpeg;base64,' +
  readFileSync(new URL('../sample.jpg', import.meta.url)).toString('base64');
const turns = [{ role: 'user', text: 'Why are the leaves yellow?' }];

async function usingServer(t, options) {
  const server = createServer(createFarmChat({ geminiKey: '', ...options }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port;
  return (body, headers = {}) => fetch(url, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body)
  });
}

test('photo chat reports its availability without leaking credentials', async t => {
  const request = await usingServer(t, { key: '' });
  assert.deepEqual(await (await request()).json(), { available: false });
  const response = await request({ image, turns, language: 'en' });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'disabled' });
});

test('the latest crop photo, language and prior turns reach the vision model', async t => {
  let sent;
  const request = await usingServer(t, {
    key: 'test-key',
    fetcher: async (url, options) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      sent = JSON.parse(options.body);
      return Response.json({ status: 'completed', output: [
        { type: 'message', content: [{ type: 'output_text', text: 'Check the soil moisture.' }] }
      ] });
    }
  });
  const history = [...turns, { role: 'assistant', text: 'Which crop is it?' }, { role: 'user', text: 'It is maize.' }];
  const response = await request({ image, turns: history, language: 'pa' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { answer: 'Check the soil moisture.' });
  assert.equal(sent.store, false);
  assert.match(sent.instructions, /\(pa\)/);
  assert.deepEqual(sent.input[1], { role: 'assistant', content: 'Which crop is it?' });
  assert.deepEqual(sent.input[2].content, [
    { type: 'input_image', image_url: image, detail: 'auto' },
    { type: 'input_text', text: 'It is maize.' }
  ]);
});

test('invalid uploads and cross-origin requests do not call the provider', async t => {
  let calls = 0;
  const request = await usingServer(t, { key: 'test-key', fetcher: () => { calls++; } });
  assert.equal((await request({ image, turns, language: 'en' }, { Origin: 'https://example.org' })).status, 403);
  assert.equal((await request({ image: 'https://example.org/file.jpg', turns, language: 'en' })).status, 400);
  assert.equal((await request({ image, turns: [{ role: 'system', text: 'hello' }], language: 'en' })).status, 400);
  assert.equal((await request({ image, turns, crop: 'unrecognized crop', language: 'en' })).status, 400);
  assert.equal((await request({ image: 'x'.repeat(910_000), turns, language: 'en' })).status, 413);
  assert.equal(calls, 0);
});

test('Gemini receives an optional JPEG, the requested language and prior online turns', async t => {
  const sent = [];
  const request = await usingServer(t, {
    geminiKey: 'gemini-fixture',
    fetcher: async (url, options) => {
      assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
      assert.equal(options.headers['x-goog-api-key'], 'gemini-fixture');
      sent.push(JSON.parse(options.body));
      return Response.json({ candidates: [{ finishReason: 'STOP', content: {
        parts: [{ thought: true, text: 'internal' }, { text: 'मिट्टी की नमी देखें।' }]
      } }] });
    },
  });
  assert.deepEqual(await (await request()).json(), { available: true });
  const textReply = await request({ language: 'en', turns });
  assert.equal(textReply.status, 200);
  assert.match(sent[0].systemInstruction.parts[0].text, /\(en\)/);
  assert.deepEqual(sent[0].contents[0].parts, [{ text: turns[0].text }]);

  const history = [...turns, { role: 'assistant', text: 'Which crop?' }, { role: 'user', text: 'यह आलू है।' }];
  const photoReply = await request({ language: 'hi', image, turns: history });
  assert.equal(photoReply.status, 200);
  assert.deepEqual(await photoReply.json(), { answer: 'मिट्टी की नमी देखें।' });
  assert.match(sent[1].systemInstruction.parts[0].text, /\(hi\)/);
  assert.equal(sent[1].contents[1].role, 'model');
  assert.deepEqual(sent[1].contents[2].parts, [
    { inlineData: { mimeType: 'image/jpeg', data: image.split(',')[1] } },
    { text: 'यह आलू है।' },
  ]);
});

test('Gemini receives localized crop context and separate text-only instructions', async t => {
  const sent = [];
  const request = await usingServer(t, {
    geminiKey: 'gemini-fixture',
    fetcher: async (_url, options) => {
      sent.push(JSON.parse(options.body));
      return Response.json({ candidates: [{ finishReason: 'STOP', content: {
        parts: [{ text: 'Check the soil.' }]
      } }] });
    },
  });
  for (const [language, cropName] of [['en', 'Potato'], ['hi', 'आलू']]) {
    assert.equal((await request({ language, turns, image, crop: 'potato' })).status, 200);
    const photo = sent.at(-1);
    const photoInstructions = photo.systemInstruction.parts[0].text;
    assert.ok(photoInstructions.includes('The farmer selected this crop: ' + cropName));
    assert.match(photoInstructions, /Do not ask the farmer which crop it is/);
    assert.match(photoInstructions, /A photo is attached/);

    assert.equal((await request({ language, turns })).status, 200);
    const text = sent.at(-1);
    const textInstructions = text.systemInstruction.parts[0].text;
    assert.match(textInstructions, /No photo was supplied/);
    assert.match(textInstructions, /Do not claim to see, inspect, or observe/);
    assert.doesNotMatch(textInstructions, /Distinguish what the photo shows/);
    assert.deepEqual(text.contents, [{ role: 'user', parts: [{ text: turns[0].text }] }]);
  }
});

test('Gemini quota errors are returned without exposing upstream details', async t => {
  const request = await usingServer(t, {
    geminiKey: 'gemini-fixture',
    fetcher: async () => Response.json({ error: 'upstream details' }, { status: 429 }),
  });
  const response = await request({ language: 'en', turns });
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { error: 'busy' });
});
