import assert from 'node:assert/strict';
import { test } from 'node:test';
import { harvestSummary, latestForecast, project, projectLog, recommendations } from '../care-rules.js';
import { identifyUnit } from '../care-spoken-values.js';

test('harvest totals keep units separate and omit entries without a usable amount and unit', () => {
  const log = [
    { type:'harvest', quantity:70.5, unit:'kg' },
    { type:'harvest', quantity:49.5, unit:'किलो', final:true },
    { type:'harvest', quantity:3, unit:'crates' },
    { type:'harvest', quantity:0, unit:'g' },
    { type:'harvest', quantity:7 },
    { type:'harvest', unit:'kg' },
    { type:'irrigation', quantity:10, unit:'L' },
  ];
  assert.deepEqual(harvestSummary(log, identifyUnit), {
    count:6, incomplete:2, totals:[{ unit:'kg', quantity:120 }, { unit:'crates', quantity:3 }, { unit:'g', quantity:0 }]
  });
});

test('postponing a reminder keeps its identity and never moves it back on stale sync', () => {
  const cycle = { id:'field', kind:'cycle', created:'2026-10-01T09:00:00Z',
    data:{ crop:'wheat', plot:'North', planted:'2026-10-01' } };
  const reminder = { id:'inspect', cycle:cycle.id, kind:'reminder', created:'2026-10-01T09:01:00Z',
    data:{ task:'Inspect soil', due:'2026-10-02T08:00:00Z' } };
  const postpone = { id:'later', cycle:cycle.id, kind:'postpone', created:'2026-10-02T09:00:00Z',
    data:{ reminder:reminder.id, due:'2026-10-04T08:00:00+05:30' } };
  const stale = { ...postpone, id:'stale', created:'2026-10-02T09:01:00Z',
    data:{ ...postpone.data, due:'2026-10-03T08:00:00Z' } };
  const done = { ...postpone, id:'done', kind:'done', data:{ reminder:reminder.id } };
  const [item] = project([stale, cycle, done, postpone, reminder]).cycles[0].reminders;
  assert.deepEqual(item, { id:reminder.id, task:reminder.data.task, due:postpone.data.due, rescheduled:true, done:true });
});

test('diary corrections merge in a stable order and undo survives late corrections', () => {
  const original = { id:'watering', cycle:'north', kind:'log', created:'2026-10-20T09:00:00Z',
    data:{ type:'irrigation', date:'2026-10-20', quantity:12, unit:'L', notes:'Drip' } };
  const date = { id:'date', cycle:'north', kind:'logEdit', created:'2026-10-20T09:02:00Z',
    data:{ entry:'watering', date:'2026-10-18' } };
  const amount = { id:'amount', cycle:'north', kind:'logEdit', created:'2026-10-20T09:01:00Z',
    data:{ entry:'watering', quantity:0 } };
  const clearUnit = { ...amount, id:'clear', created:'2026-10-20T09:03:00Z',
    data:{ entry:'watering', unit:null } };
  const undo = { ...clearUnit, id:'undo', kind:'logUndo', created:'2026-10-20T09:04:00Z',
    data:{ entry:'watering' } };
  const entry = projectLog([clearUnit, date, original, amount]).get('watering');
  assert.equal(entry.date, '2026-10-18');
  assert.equal(entry.quantity, 0);
  assert.equal(entry.notes, 'Drip');
  assert.equal(entry.unit, undefined);
  assert.equal(original.data.quantity, 12);
  assert.equal(projectLog([undo, original, date, amount]).size, 0);
});

test('editing or clearing a note preserves the rest of the diary entry', () => {
  const original = { id:'scout', cycle:'north', kind:'log', created:'2026-10-20T09:00:00Z',
    data:{ type:'scout', date:'2026-10-20', notes:'Checked one plant' } };
  const correction = { id:'corrected', cycle:original.cycle, kind:'logEdit', created:'2026-10-20T09:02:00Z',
    data:{ entry:original.id, notes:'दो पौधे देखे' } };
  const clear = { ...correction, id:'clear', created:'2026-10-20T09:03:00Z', data:{ entry:original.id, notes:null } };
  assert.equal(projectLog([correction, original]).get(original.id).notes, correction.data.notes);
  const cleared = projectLog([clear, original, correction]).get(original.id);
  assert.equal(cleared.date, original.data.date);
  assert.equal(cleared.type, original.data.type);
  assert.equal(cleared.notes, undefined);
});

test('a three-field crop can receive optional details without losing its diary', () => {
  const cycle = { id:'field', kind:'cycle', created:'2026-10-20T09:00:00Z',
    data:{ crop:'wheat', plot:'North', planted:'2026-11-01' } };
  const original = project([cycle]).cycles[0];
  assert.equal(recommendations(original, new Date('2026-10-20T12:00:00Z'))[0].body, 'plantingLocal');
  const oldLocation = { id:'location', kind:'cycleEdit', cycle:cycle.id, created:'2026-10-21T09:00:00Z',
    data:{ seed:'Farm seed', latitude:26, longitude:75 } };
  const forecast = { id:'forecast', kind:'log', cycle:cycle.id, created:'2026-11-02T09:00:00Z',
    data:{ type:'forecast', date:'2026-11-02', rain:11 } };
  const update = { id:'update', kind:'cycleEdit', cycle:cycle.id, created:'2026-11-03T09:00:00Z',
    data:{ region:'Jaipur', seed:null, latitude:27, longitude:75 } };
  const edited = project([update, forecast, oldLocation, cycle]).cycles[0];
  assert.equal(edited.id, cycle.id);
  assert.equal(edited.planted, cycle.data.planted);
  assert.equal(edited.region, 'Jaipur');
  assert.equal(edited.seed, undefined);
  assert.equal(edited.log[0].id, forecast.id);
  assert.equal(latestForecast(edited), undefined);
});

test('undo final harvest reopens the crop while keeping the recorded yield', () => {
  const crop = { id:'crop', kind:'cycle', created:'2026-10-20T09:00:00Z',
    data:{ crop:'wheat', plot:'North', planted:'2026-10-20' } };
  const harvest = { id:'harvest', cycle:crop.id, kind:'log', created:'2026-12-20T09:00:00Z',
    data:{ type:'harvest', date:'2026-12-20', quantity:72, unit:'kg', final:true } };
  const reopen = { id:'reopen', cycle:crop.id, kind:'logEdit', created:'2026-12-20T09:01:00Z',
    data:{ entry:harvest.id, final:false } };
  assert.equal(project([crop, harvest]).cycles[0].closed, true);
  const reopened = project([reopen, crop, harvest]).cycles[0];
  assert.equal(reopened.closed, false);
  assert.equal(reopened.log[0].id, harvest.id);
  assert.equal(reopened.log[0].quantity, 72);
});
