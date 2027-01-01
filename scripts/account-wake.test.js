import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

test('a cold Render account request wakes from the browser and forwards the sign-in once', async t => {
  const upstream = 'https://account-test.onrender.com';
  const health = upstream + '/api/care/v1/health';
  const outgoing = [];
  let ready = false;
  process.env.CROP_CARE_API_URL = upstream;
  process.env.VERCEL = '1';
  const { handleRequest } = await import('../server.mjs');
  const server = createServer(handleRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (target, options = {}) => {
    const url = String(target);
    if (url.startsWith('./')) return originalFetch(new URL(url, origin), options);
    outgoing.push({ url, options });
    if (url === health && options.mode === 'no-cors') {
      assert.equal(options.credentials, 'omit');
      assert.equal(options.referrerPolicy, 'no-referrer');
      assert.equal(options.body, undefined);
      assert.equal(options.headers, undefined);
      ready = true;
      return new Response();
    }
    if (url === health) return Response.json({ status:'ok' }, { status:ready ? 200 : 503 });
    if (url.endsWith('/phone/login')) return Response.json({ key:'test-session' });
    return new Response('upstream unavailable', { status:502 });
  });
  globalThis.location = { search:'' };
  globalThis.indexedDB = { open:() => ({}) };
  const { api } = await import('../care-store.js');
  const body = JSON.stringify({ phone:'test-phone', passphrase:'test phrase' });

  assert.deepEqual(await api('phone/login', null, { method:'POST', body }), { key:'test-session' });
  assert.deepEqual(outgoing.map(({ url }) => url), [
    health, health, health, upstream + '/api/care/v1/phone/login'
  ]);
  assert.equal(outgoing[3].options.body.toString(), body);
  await assert.rejects(api('sync', 'test-session', {
    method:'POST', body:'{"events":[]}'
  }), { status:503 });
  assert.equal(outgoing.filter(({ url }) => url.endsWith('/sync')).length, 1);
  assert.equal(outgoing.filter(({ options }) => options.mode === 'no-cors').length, 1);
});
