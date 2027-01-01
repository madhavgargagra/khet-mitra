import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + server.address().port;
}

test('account proxy recovers cold reads and returns retryable JSON without replaying writes', async t => {
  let reads = 0;
  let writes = 0;
  const backend = createServer((request, response) => {
    if (request.method === 'POST') {
      writes++;
      request.resume();
    } else if (++reads === 2) {
      response.writeHead(200, { 'Content-Type':'application/json' }).end('{"status":"ok"}');
      return;
    }
    response.writeHead(502, { 'Content-Type':'text/html' }).end('<h1>Bad gateway</h1>');
  });
  t.after(() => backend.close());
  process.env.CROP_CARE_API_URL = await listen(backend);
  const { default: accountRoute } = await import('../api/crop-care.mjs');
  const server = createServer(accountRoute);
  t.after(() => server.close());
  const origin = await listen(server);

  const health = await fetch(origin + '/api/crop-care?carePreviewPath=health');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status:'ok' });
  assert.equal(reads, 2);

  const sync = await fetch(origin + '/api/crop-care?carePreviewPath=sync', {
    method:'POST',
    headers:{ 'Content-Type':'application/json', Authorization:'Bearer disposable-test' },
    body:'{"cursor":0,"events":[]}',
  });
  assert.equal(sync.status, 503);
  assert.deepEqual(await sync.json(), { detail:'Crop Care service unavailable' });
  assert.equal(writes, 1);
});
