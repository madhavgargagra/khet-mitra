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
  const response = await fetch('./api/care/v1/' + path, {
    ...options, headers, cache: 'no-store', signal: AbortSignal.timeout(125_000)
  });
  if (!response.ok) {
    const error = new Error('Crop Care API: ' + response.status);
    error.status = response.status;
    const detail = await response.json().catch(() => null);
    if (typeof detail?.detail === 'string') error.detail = detail.detail;
    throw error;
  }
  return response.json();
}
