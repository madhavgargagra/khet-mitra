import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { openChrome, waitFor } from './qa-chrome.mjs';

const origin = new URL(process.argv[2] || 'https://khet-mitra-rho.vercel.app').origin;
const syncUrl = origin + '/api/care/v1/sync';
const phrase = 'Disposable smoke diary ' + randomUUID();
const testPhone = () => '+1' + ['202', '212', '415', '617', '703', '818'][randomInt(6)] +
  '55501' + String(randomInt(100)).padStart(2, '0');
let phone = testPhone();
let backupKey;
const chrome = await openChrome();
const labels = {
  en:{ loading:'Backing up your diary…', pending:'Backup pending while offline.', done:'Backup up to date' },
  hi:{ loading:'आपकी डायरी का बैकअप हो रहा है…', pending:'बैकअप बाकी है।', done:'बैकअप पूरा है' }
};
const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone:'Asia/Kolkata', year:'numeric', month:'2-digit', day:'2-digit'
});
const today = dateFormat.format(new Date());
const yesterday = dateFormat.format(Date.now() - 86_400_000);

const visible = (page, selector) => page.evaluate(s => !!document.querySelector(s)?.getClientRects().length, selector);
const text = (page, selector) => page.evaluate(s => document.querySelector(s)?.textContent || '', selector);
const storage = (page, name) => page.evaluate(k => localStorage.getItem('leafcheck-care-' + k), name);
const diary = page => page.evaluate(() => import(location.origin + '/care-store.js').then(store => store.allEvents()));
const offline = (page, value) => page.send('Network.emulateNetworkConditions', {
  offline:value, latency:0, downloadThroughput:-1, uploadThroughput:-1
});

async function click(page, selector) {
  await waitFor(() => visible(page, selector), selector);
  await page.evaluate(s => document.querySelector(s).click(), selector);
}

async function fill(page, selector, value) {
  await page.evaluate((s, v) => {
    const input = document.querySelector(s);
    input.value = v;
    input.dispatchEvent(new Event('input', { bubbles:true }));
    input.dispatchEvent(new Event('change', { bubbles:true }));
  }, selector, value);
}

async function onboard(lang) {
  const page = await chrome.tab();
  await page.send('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:1, mobile:true });
  await page.send('Emulation.setTimezoneOverride', { timezoneId:'Asia/Kolkata' });
  await page.send('Page.navigate', { url:origin + '/' });
  await click(page, '[name=setup-language][value=' + lang + ']');
  await click(page, '#save-setup-language');
  await waitFor(() => visible(page, '#setup-text-size'), 'text size');
  await fill(page, '#setup-text-size', '4');
  await click(page, '#save-setup-text-size');
  await waitFor(() => visible(page, '#edit-phone'), 'phone entry');
  assert.equal(await page.evaluate(() => document.documentElement.lang), lang);
  return page;
}

async function formResult(page) {
  return waitFor(async () => {
    const key = await storage(page, 'key');
    const error = await text(page, '#editor-error');
    return (key || error) && { key, error };
  }, 'account response', 130_000);
}

async function signIn(lang) {
  const page = await onboard(lang);
  await fill(page, '#edit-phone', phone);
  await fill(page, '#edit-passphrase', phrase);
  const started = Date.now();
  await click(page, '#save');
  const result = await formResult(page);
  assert.ok(result.key, lang + ' sign-in failed: ' + result.error);
  await waitFor(() => visible(page, '#care-workspace'), 'restored workspace', 130_000);
  console.log(lang + ' sign-in passed in ' + ((Date.now() - started) / 1000).toFixed(1) + 's');
  return page;
}

async function queueWatering(page, lang, amount) {
  const previous = await waitFor(() => storage(page, 'last-backup'), 'initial backup time');
  await waitFor(() => page.evaluate(() => !!navigator.serviceWorker.controller), 'offline diary cache');
  await click(page, '[data-workspace-link=plant]');
  await offline(page, true);
  await waitFor(() => page.evaluate(() => !navigator.onLine), 'offline Chrome');
  await click(page, '#water-shortcut');
  await click(page, '.date-choice:nth-child(' + (lang === 'en' ? 2 : 1) + ')');
  await fill(page, '#edit-quantity', String(amount));
  await fill(page, '#edit-unit', 'L');
  await click(page, '#save');
  const entry = await waitFor(() => diary(page).then(rows => rows.find(row => row.data.quantity === amount)), 'offline watering');
  assert.equal(entry.data.date, lang === 'en' ? yesterday : today);
  await click(page, '[data-workspace-link=diary]');
  const oldPage = await page.evaluate(() => performance.timeOrigin);
  await page.send('Page.reload');
  await waitFor(() => page.evaluate(old => performance.timeOrigin !== old && document.readyState === 'complete', oldPage), 'offline page reload');
  await waitFor(() => text(page, '#entries').then(value => value.includes(String(amount))), 'visible watering after offline reload');
  assert.ok((await text(page, '#workspace-status')).includes(labels[lang].pending));
  console.log(lang + ' diary reopened offline with its pending watering');
  return { entry, previous };
}

async function interruptBackup(page, lang, { entry, previous }) {
  let firstReply;
  const failed = new Set();
  const stop = page.onEvent((method, event) => {
    if (method === 'Fetch.requestPaused') firstReply = event;
    if (method === 'Network.loadingFailed') failed.add(event.requestId);
  });
  await page.send('Fetch.enable', { patterns:[{ urlPattern:syncUrl, requestStage:'Response' }] });
  try {
    await offline(page, false);
    await waitFor(() => text(page, '#backup-progress').then(value => value === labels[lang].loading), 'backup progress');
    const reply = await waitFor(() => firstReply, 'server reply before losing internet', 130_000);
    assert.equal(reply.responseStatusCode, 200);
    const body = await page.send('Fetch.getResponseBody', { requestId:reply.requestId });
    const confirmed = JSON.parse(body.base64Encoded ? Buffer.from(body.body, 'base64').toString('utf8') : body.body);
    assert.equal(confirmed.events.filter(event => event.id === entry.id).length, 1);
    await offline(page, true);
    await page.send('Fetch.failRequest', { requestId:reply.requestId, errorReason:'InternetDisconnected' });
    await waitFor(() => failed.has(reply.networkId), 'Chrome losing the server reply');
    await waitFor(() => text(page, '#workspace-status').then(value => value.includes(labels[lang].pending)), 'offline pending badge');
    assert.equal(await storage(page, 'last-backup'), previous);
    assert.equal(await text(page, '#backup-progress'), '');
    const pending = (await diary(page)).find(row => row.id === entry.id);
    assert.ok(pending && !pending.synced);
  } finally {
    await page.send('Fetch.disable');
    stop();
  }
  await offline(page, false);
  await waitFor(async () => (await diary(page)).find(row => row.id === entry.id)?.synced &&
    await text(page, '#workspace-status') === labels[lang].done &&
    await text(page, '#backup-progress') === '', 'automatic retry and completion', 140_000);
  const response = await fetch(syncUrl, {
    method:'POST', headers:{ Authorization:'Bearer ' + backupKey, 'Content-Type':'application/json' },
    body:'{"cursor":0,"events":[]}', signal:AbortSignal.timeout(125_000)
  });
  assert.equal(response.status, 200);
  const { events, more } = await response.json();
  assert.equal(more, false);
  const matching = events.filter(row => row.kind === 'log' && row.data.quantity === entry.data.quantity);
  assert.deepEqual(matching.map(row => [row.id, row.data.date, row.data.unit]), [[entry.id, entry.data.date, 'L']]);
  console.log(lang + ' backup went pending after interruption, retried automatically, and saved exactly once');
}

try {
  const setup = await onboard('en');
  await click(setup, '#setup-phone-create');
  await fill(setup, '#edit-name', 'Disposable smoke diary');
  await fill(setup, '#edit-passphrase', phrase);
  for (let attempt = 0; attempt < 4 && !backupKey; attempt++) {
    await fill(setup, '#edit-phone', phone);
    await click(setup, '#save');
    const result = await formResult(setup);
    backupKey = result.key;
    if (!backupKey) {
      assert.match(result.error, /already set up/i);
      phone = testPhone();
    }
  }
  assert.ok(backupKey, 'Unable to create a disposable diary');
  await waitFor(() => visible(setup, '#care-workspace'), 'new workspace', 130_000);
  await click(setup, '#field [data-open=cycle]');
  await fill(setup, '#edit-crop', 'maize');
  await fill(setup, '#edit-plot', 'Smoke test field');
  await fill(setup, '#edit-planted', yesterday);
  await click(setup, '#save');
  await waitFor(() => diary(setup).then(rows => rows.some(row => row.kind === 'cycle' && row.synced)), 'starting crop backup', 130_000);
  for (const [lang, quantity] of [['en', 36], ['hi', 65]]) {
    const page = await signIn(lang);
    await interruptBackup(page, lang, await queueWatering(page, lang, quantity));
  }
  console.log('Live smoke test passed');
} finally {
  try {
    if (backupKey) {
      const response = await fetch(origin + '/api/care/v1/account', {
        method:'DELETE', headers:{ Authorization:'Bearer ' + backupKey }, signal:AbortSignal.timeout(125_000)
      });
      assert.equal(response.status, 200, 'Disposable diary cleanup failed');
      console.log('Disposable diary removed');
    }
  } finally {
    await chrome.close();
  }
}
