import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import https from 'node:https';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';

test('cold Render sign-in waits for a plain health request and forwards the sign-in once', async t => {
  const upstream = 'https://account-test.onrender.com';
  const health = upstream + '/api/care/v1/health';
  const outgoing = [];
  let checks = 0;
  process.env.CROP_CARE_API_URL = upstream;
  process.env.VERCEL = '1';
  t.mock.method(https, 'get', (url, options, callback) => {
    assert.equal(url, health);
    assert.deepEqual(options.headers, { Accept:'*/*' });
    checks++;
    const upstreamResponse = new PassThrough();
    upstreamResponse.statusCode = checks === 1 ? 502 : 200;
    upstreamResponse.headers = { 'content-type': checks === 1 ? 'text/html' : 'application/json' };
    queueMicrotask(() => {
      callback(upstreamResponse);
      upstreamResponse.end();
    });
    return new EventEmitter();
  });
  const { handleRequest } = await import('../server.mjs');
  const server = createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (target, options = {}) => {
    const url = String(target);
    if (!url.startsWith(upstream)) return originalFetch(target, options);
    outgoing.push({ url, options });
    if (url.endsWith('/phone/login')) return Response.json({ key:'test-session' });
    return new Response('upstream unavailable', { status:502 });
  });
  const body = JSON.stringify({ phone:'test-phone', passphrase:'test phrase' });

  const login = await fetch(origin + '/api/care/v1/phone/login', {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body
  });
  assert.deepEqual(await login.json(), { key:'test-session' });
  assert.equal(checks, 2);
  assert.equal(outgoing.length, 1);
  assert.equal(outgoing[0].options.body.toString(), body);

  const sync = await fetch(origin + '/api/care/v1/sync', {
    method:'POST', body:'{"events":[]}'
  });
  assert.equal(sync.status, 503);
  assert.equal(checks, 2);
  assert.equal(outgoing.filter(({ url }) => url.endsWith('/sync')).length, 1);
});
