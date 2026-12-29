import { healthyScan } from './scan-catalog.js';

export function localDay(now = new Date()) {
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

export function addDays(day, days) {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const compareEvents = (a, b) => Date.parse(a.created) - Date.parse(b.created) || a.id.localeCompare(b.id);

export const cropDetailFields = ['crop', 'plot', 'planted', 'seed', 'region', 'soil', 'area', 'maturity', 'irrigationDays',
  'pestReviewDays', 'fertilizerOn', 'irrigated', 'latitude', 'longitude'];

export const latestForecast = cycle => cycle.log.find(entry => entry.type === 'forecast' &&
  (!cycle.locationChanged || Date.parse(entry.created) > Date.parse(cycle.locationChanged)));

export function harvestSummary(log, identifyUnit) {
  const totals = new Map();
  let count = 0;
  let incomplete = 0;
  for (const entry of log) {
    if (entry.type !== 'harvest') continue;
    count++;
    const recordedUnit = entry.unit?.trim();
    if (!Number.isFinite(entry.quantity) || !recordedUnit) {
      incomplete++;
      continue;
    }
    const unit = identifyUnit(recordedUnit);
    const key = unit || recordedUnit.normalize('NFC').toLowerCase();
    const total = totals.get(key) || { unit:unit || recordedUnit, quantity:0 };
    total.quantity += entry.quantity;
    totals.set(key, total);
  }
  return { count, incomplete, totals:[...totals.values()] };
}

export function projectLog(events) {
  const removed = new Set(events.filter(event => event.kind === 'logUndo').map(event => event.data.entry));
  const entries = new Map(events.filter(event => event.kind === 'log' && !removed.has(event.id))
    .map(event => [event.id, { ...event.data, id: event.id, cycle: event.cycle, created: event.created }]));
  const edits = events.filter(event => event.kind === 'logEdit').sort(compareEvents);
  for (const event of edits) {
    const { entry: id, ...changes } = event.data;
    const entry = entries.get(id);
    if (!entry || entry.cycle !== event.cycle) continue;
    for (const key of ['date', 'quantity', 'unit', 'final', 'moisture', 'notes']) {
      if (!Object.hasOwn(changes, key)) continue;
      const value = changes[key];
      if (value === null) delete entry[key];
      else entry[key] = value;
    }
  }
  return entries;
}

export function project(events) {
  const cycles = new Map();
  let profile;
  const sorted = [...events].sort(compareEvents);
  for (const event of sorted) {
    if (event.kind === 'profile') profile = event.data;
    if (event.kind === 'cycle') cycles.set(event.id, { id: event.id, ...event.data, log: [], reminders: [] });
  }
  const done = new Set(sorted.filter(event => event.kind === 'done').map(event => event.data.reminder));
  const reminderChanges = new Map();
  for (const event of sorted) {
    if (!['postpone','reminderDate','reminderCancel'].includes(event.kind)) continue;
    const key = event.cycle + '/' + event.data.reminder;
    if (!reminderChanges.has(key)) reminderChanges.set(key, []);
    reminderChanges.get(key).push(event);
  }
  for (const event of sorted) {
    const cycle = cycles.get(event.cycle);
    if (!cycle) continue;
    if (event.kind === 'reminder') {
      const changes = reminderChanges.get(event.cycle + '/' + event.id) || [];
      if (changes.some(change => change.kind === 'reminderCancel')) continue;
      let due = event.data.due;
      for (const change of changes) {
        if (change.kind === 'reminderDate' || Date.parse(change.data.due) > Date.parse(due)) due = change.data.due;
      }
      cycle.reminders.push({ id:event.id, ...event.data, due, rescheduled:Date.parse(due) !== Date.parse(event.data.due), done:done.has(event.id) });
    }
    if (event.kind === 'cycleEdit') {
      const changes = event.data;
      if (Object.hasOwn(changes, 'latitude') &&
          (changes.latitude !== (cycle.latitude ?? null) || changes.longitude !== (cycle.longitude ?? null))) {
        cycle.locationChanged = event.created;
      }
      for (const field of cropDetailFields) {
        if (!Object.hasOwn(changes, field)) continue;
        if (changes[field] === null) delete cycle[field];
        else cycle[field] = changes[field];
      }
    }
  }
  for (const entry of projectLog(events).values()) cycles.get(entry.cycle)?.log.push(entry);
  for (const cycle of cycles.values()) {
    cycle.log.sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created));
    cycle.reminders.sort((a, b) => Date.parse(a.due) - Date.parse(b.due));
    cycle.closed = cycle.log.some(event => event.type === 'harvest' && event.final);
  }
  return { profile, cycles: [...cycles.values()].reverse() };
}

const plantingWindows = [
  { region: /^(jaipur|जयपुर)$/i, crop: 'wheat', irrigated: true, body: 'jaipurWindow', source: 'jaipur' },
  { region: /^(dungarpur|डूंगरपुर|डूँग़रपुर)$/i, crop: 'maize', irrigated: false, body: 'dungarpurMaize', source: 'dungarpur' },
  { region: /^(fazilka|फाज़िल्का|फाजिल्का)$/i, crop: 'rice', irrigated: true, body: 'fazilkaRice', source: 'fazilka' },
  { region: /^(fazilka|फाज़िल्का|फाजिल्का)$/i, crop: 'cotton', irrigated: true, body: 'fazilkaCotton', source: 'fazilka' }
];

export function recommendations(cycle, now = new Date()) {
  const today = localDay(now);
  if (cycle.closed) return [];
  if (cycle.planted > today) {
    const window = plantingWindows.find(rule => rule.crop === cycle.crop &&
      rule.irrigated === Boolean(cycle.irrigated) && rule.region.test((cycle.region ?? '').split(',')[0].trim()));
    return [{ title: 'plantingCheck', body: window?.body || 'plantingLocal', why:window ? 'whyLocalPlanting' : 'whyPlantingUnknown',
      source: window?.source || 'planting', due: cycle.planted }];  }

  const last = type => cycle.log.find(event => event.type === type);
  const waterLast = last('irrigation');
  const observation = cycle.log.find(event => event.type === 'observation' && event.moisture && event.date >= addDays(today, -2));
  const forecast = latestForecast(cycle);
  const forecastFresh = forecast?.date === today && now.getTime() - Date.parse(forecast.created) < 12 * 3_600_000;
  let waterBody = 'waterUnknown';
  if (cycle.crop === 'rice') waterBody = 'waterRice';
  else if (observation?.moisture === 'dry') waterBody = 'waterDry';
  else if (observation?.moisture) waterBody = 'waterWet';
  else if (forecastFresh && forecast.rain > 0) waterBody = 'waterRain';
  const waterReason = {
    waterRice:'whyRiceWater', waterDry:'whySoilReading', waterWet:'whySoilReading', waterRain:'whyForecastRain'
  }[waterBody] || (waterLast ? 'whyLastWatering' : 'whyWaterFromPlanting');

  // These dates are for inspecting the field, not prescriptions to irrigate or spray.
  const waterCheck = observation?.moisture === 'dry' ? today : addDays(waterLast?.date || cycle.planted, cycle.irrigationDays || 2);
  const health = last('diagnosis');
  const recentConcern = health && health.date >= addDays(today, -7) && !healthyScan(health.condition);
  const scouting = last('scout');
  return [
    { title: 'waterCheck', body: waterBody, why:waterReason, source: 'water', due: waterCheck, previous: waterLast?.date },
    { title: 'feedCheck', body: 'feedDetail', why:cycle.fertilizerOn ? 'whyFertilizerDate' : 'whyFertilizerUnknown',
      due: cycle.fertilizerOn, previous: last('fertilizer')?.date },
    { title: recentConcern ? 'diseaseCheck' : 'pestCheck', body: recentConcern ? 'diseaseDetail' : 'pestDetail',
      why:recentConcern ? 'whyLeafReport' : scouting ? 'whyScoutingDate' : 'whyScoutFromPlanting',
      source: 'pest', due: recentConcern ? today : addDays(scouting?.date || cycle.planted, cycle.pestReviewDays || 7) },
    { title: 'harvestCheck', body: cycle.maturity ? 'harvestDetail' : 'harvestMissing',
      why:cycle.maturity ? 'whyHarvestDate' : 'whyHarvestUnknown',
      due: cycle.maturity ? addDays(cycle.planted, cycle.maturity) : undefined }
  ];
}



