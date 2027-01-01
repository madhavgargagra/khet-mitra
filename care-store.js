import { addDays, localDay, projectLog } from './care-rules.js';
import { planDiaryImport } from './care-import.js';

export const sampleMode = new URLSearchParams(location.search).get('sample') === '1';
export const sampleCycle = 'sample-wheat-field';

const database = new Promise((resolve, reject) => {
  const request = indexedDB.open(sampleMode ? 'leafcheck-care-sample' : 'leafcheck-care', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('events', { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function transaction(mode, operation) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('events', mode);
    const request = operation(transaction.objectStore('events'));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

export const allEvents = () => transaction('readonly', store => store.getAll());
export const saveEvents = (events) => transaction('readwrite', store => {
  for (const event of events) store.put(event);
});

export const saveDraftEvent = event => transaction('readwrite', store => {
  const existing = store.get(event.id);
  existing.onsuccess = () => {
    if (!existing.result) store.add(event);
  };
});

async function addLogEvent(event, canAdd) {
  let added = false;
  await transaction('readwrite', store => {
    const existing = store.getAll();
    existing.onsuccess = () => {
      if (!canAdd(projectLog(existing.result))) return;
      store.add(event);
      added = true;
    };
  });
  return added;
}

export const addWateringOnce = event => addLogEvent(event, entries => ![...entries.values()].some(entry =>
  entry.cycle === event.cycle && entry.type === 'irrigation' && entry.date === event.data.date));

export const addDiaryChange = event => addLogEvent(event, entries => entries.get(event.data.entry)?.cycle === event.cycle);

export const clearEvents = () => transaction('readwrite', store => store.clear());

export async function importDiary(incoming, preview) {
  if (sampleMode) throw new Error('The sample diary cannot import records');
  let result;
  await transaction('readwrite', store => {
    const request = store.getAll();
    request.onsuccess = () => {
      let plan;
      try {
        plan = planDiaryImport(incoming, request.result);
      } catch {
        result = { invalid:true };
        return;
      }
      const changed = plan.duplicates !== preview.duplicates || plan.keptProfiles !== preview.keptProfiles ||
        plan.additions.length !== preview.additions.length ||
        plan.additions.some((event, index) => event.id !== preview.additions[index].id);
      result = { plan, changed };
      if (!changed) for (const event of plan.additions) store.add(event);
    };
  });
  return result;
}

function writeSampleRecords(store) {
  const today = localDay();
  const planted = addDays(today, -24);
  const watered = addDays(today, -3);
  store.add({ id:sampleCycle, kind:'cycle', created:planted + 'T06:00:00Z',
    data:{ crop:'wheat', plot:'North field', planted } });
  store.add({ id:crypto.randomUUID(), cycle:sampleCycle, kind:'log', created:watered + 'T06:00:00Z',
    data:{ type:'irrigation', date:watered, quantity:12, unit:'L' } });
}

export async function seedSampleFarm() {
  if (!sampleMode) return;
  await transaction('readwrite', store => {
    const count = store.count();
    count.onsuccess = () => {
      if (!count.result) writeSampleRecords(store);
    };
  });
}

export async function resetSampleFarm() {
  if (!sampleMode) throw new Error('Reset is only available in the sample farm');
  await transaction('readwrite', store => {
    store.clear();
    writeSampleRecords(store);
  });
}

export async function api(path, key, options = {}) {
  if (sampleMode) throw new Error('The sample diary is local');
  const headers = { ...options.headers };
  if (key) headers.Authorization = 'Bearer ' + key;
  if (options.body) headers['Content-Type'] = 'application/json';
  const send = () => fetch('./api/care/v1/' + path, {
    ...options, headers, cache: 'no-store', signal: AbortSignal.timeout(75_000)
  });
  let response = await send();
  let detail = response.ok ? null : await response.json().catch(() => null);
  if (response.status === 503 && typeof detail?.wakeUrl === 'string' && ['phone/login', 'sync'].includes(path)) {
    let wake;
    try { wake = new URL(detail.wakeUrl); } catch { /* Ignore malformed wake URLs. */ }
    if (wake?.protocol === 'https:' && wake.hostname.endsWith('.onrender.com') && !wake.port &&
        !wake.username && !wake.password && !wake.search && !wake.hash && wake.pathname === '/api/care/v1/health') {
      const deadline = Date.now() + 70_000;
      // Render can wake from the browser's network even if the Vercel proxy cannot reach it.
      await fetch(wake.href, {
        mode:'no-cors', credentials:'omit', cache:'no-store', redirect:'error',
        referrerPolicy:'no-referrer', signal:AbortSignal.timeout(65_000)
      }).catch(() => {});
      let delay = 0;
      do {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        response = await send();
        detail = response.ok ? null : await response.json().catch(() => null);
        delay = delay ? Math.min(8_000, delay * 2) : 2_000;
        // A repeated POST is safe only if the proxy says the preceding POST was held.
      } while (response.status === 503 && detail?.wakeUrl === wake.href && Date.now() + delay < deadline);
    }
  }
  if (!response.ok) {
    const error = new Error('Crop Care API: ' + response.status);
    error.status = response.status;
    if (typeof detail?.detail === 'string') error.detail = detail.detail;
    throw error;
  }
  return response.json();
}
