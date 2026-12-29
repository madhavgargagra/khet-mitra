import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planDiaryImport, readDiaryFile } from '../care-import.js';

const cycle = { id:'00000000-0000-4000-8000-000000000001', cycle:null, kind:'cycle',
  created:'2026-12-01T00:00:00Z', data:{ crop:'wheat', plot:'North field', planted:'2026-12-01' } };
const watering = { id:'00000000-0000-4000-8000-000000000002', cycle:cycle.id, kind:'log',
  created:'2026-12-02T00:00:00Z', data:{ type:'irrigation', date:'2026-12-02', quantity:5, unit:'L', quick:true } };
const moreWatering = { ...watering, id:'00000000-0000-4000-8000-000000000003' };
const file = events => JSON.stringify({ version:1, events });

test('existing event IDs are kept, while intentional entries on the same day are added', () => {
  const parsed = readDiaryFile(file([cycle, { ...watering, synced:true }, moreWatering, moreWatering]));
  assert.equal(Object.hasOwn(parsed[1], 'synced'), false);
  const plan = planDiaryImport(parsed, [cycle, { ...watering, data:{ ...watering.data, quantity:8 } }]);
  assert.equal(plan.duplicates, 3);
  assert.deepEqual(plan.additions, [moreWatering]);
});

test('malformed records, conflicting IDs and missing crop references are rejected', () => {
  assert.throws(() => readDiaryFile(file([{ ...cycle, data:{ ...cycle.data, planted:'2026-02-30' } }])));
  assert.throws(() => readDiaryFile(file([{ ...watering, data:{ ...watering.data, quantity:'5' } }])));
  assert.throws(() => planDiaryImport([watering, { ...watering, data:{ ...watering.data, quantity:9 } }], [cycle]));
  assert.throws(() => planDiaryImport([watering], []));
});

test('offline import accepts a potato leaf report and rejects a report from a different crop', () => {
  const potato = { ...cycle, data: { ...cycle.data, crop: 'potato' } };
  const report = { ...watering, data: {
    type: 'diagnosis', date: '2026-12-02', condition: 21, score: .81, model: 'plantvillage-mobilenetv2-95110a1'
  } };
  assert.deepEqual(planDiaryImport(readDiaryFile(file([potato, report])), []).additions, [potato, report]);
  const wrongCrop = { ...report, data: { ...report.data, condition: 29 } };
  assert.throws(() => planDiaryImport(readDiaryFile(file([potato, wrongCrop])), []), /does not match/);
});

test('a complete diary keeps edits and removals and can import without replacing a local profile', () => {
  const edit = { id:'00000000-0000-4000-8000-000000000004', cycle:cycle.id, kind:'logEdit',
    created:'2026-12-03T00:00:00Z', data:{ entry:watering.id, quantity:12 } };
  const remove = { ...edit, id:'00000000-0000-4000-8000-000000000005', kind:'logUndo',
    data:{ entry:moreWatering.id } };
  const profile = { id:'00000000-0000-4000-8000-000000000006', cycle:null, kind:'profile',
    created:'2026-12-01T00:00:00Z', data:{ name:'Test farmer', region:'Jaipur' } };
  const localProfile = { ...profile, id:'00000000-0000-4000-8000-000000000007', data:{ ...profile.data, name:'Local farmer' } };
  const incoming = readDiaryFile(file([remove, edit, profile, watering, moreWatering, cycle]));
  const plan = planDiaryImport(incoming,[localProfile]);
  assert.equal(plan.keptProfiles,1);
  assert.equal(plan.crops.length,1);
  assert.deepEqual(plan.crops[0].log.map(({ id,quantity }) => [id,quantity]), [[watering.id,12]]);
});
