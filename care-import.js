import { activityTypes, crops, stageKeys } from './care-copy.js';
import { project } from './care-rules.js';
import { scanCrop, supportsQuickCrop } from './scan-catalog.js';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const day = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const instant = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+instant) && instant.toISOString().slice(0, 10) === value;
};
const timestamp = value => typeof value === 'string' && day(value.slice(0, 10)) &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
const oneOf = (...values) => value => values.includes(value);
const amount = (min, max) => value => Number.isFinite(value) && value >= min && value <= max;
const integer = (min, max) => value => Number.isInteger(value) && value >= min && value <= max;
const short = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 160;
const notes = value => typeof value === 'string' && value.length <= 1200;
const boolean = value => typeof value === 'boolean';
const positiveArea = value => amount(0, 100000)(value) && value > 0;
const nullable = validator => value => value === null || validator(value);
const moisture = oneOf('dry','adequate','wet');
const quantity = amount(0, 1e9);
const cropFields = { crop:oneOf(...crops), plot:short, planted:day };
const locationFields = { latitude:nullable(amount(-90,90)), longitude:nullable(amount(-180,180)) };
const details = {
  seed:nullable(short), region:nullable(short), soil:nullable(short), area:nullable(positiveArea),
  maturity:nullable(integer(1,730)), irrigationDays:nullable(integer(1,30)), pestReviewDays:nullable(integer(1,60)),
  fertilizerOn:nullable(day), irrigated:boolean, ...locationFields,
};
const reminderIds = { reminder:uuid };
const weather = { rain:amount(0,2000), temperature:amount(-70,70), humidity:amount(0,100) };
const schema = (required, optional = {}) => ({ required, fields:{ ...required, ...optional } });
const eventSchemas = {
  profile:schema({ name:short }, { region:nullable(short), area:nullable(positiveArea), language:oneOf('en','hi','pa','gu','mr','te','ta'), timezone:short }),
  cycle:schema(cropFields, details),
  cycleEdit:schema({}, { ...cropFields, ...details }),
  reminder:schema({ task:short, due:timestamp }, {
    taskKey:nullable(oneOf('plantingCheck','waterCheck','feedCheck','pestCheck','diseaseCheck','harvestCheck')),
  }),
  done:schema(reminderIds), reminderCancel:schema(reminderIds),
  postpone:schema({ ...reminderIds, due:timestamp }), reminderDate:schema({ ...reminderIds, due:timestamp }),
  logEdit:schema({ entry:uuid }, { date:day, quantity:nullable(quantity), unit:nullable(short),
    final:oneOf(false), moisture:nullable(moisture), notes:nullable(notes) }),
  logUndo:schema({ entry:uuid }),
};
const logSchemas = {
  observation:schema({ type:oneOf('observation'), date:day }, { stage:nullable(oneOf(...stageKeys.slice(0,-1))),
    moisture:nullable(moisture), moistureValue:nullable(amount(0,100)), rain:nullable(weather.rain),
    temperature:nullable(weather.temperature), humidity:nullable(weather.humidity), notes }),
  forecast:schema({ type:oneOf('forecast'), date:day, ...weather }),
  diagnosis:schema({ type:oneOf('diagnosis'), date:day, model:short },
    { condition:nullable(integer(0,37)), score:nullable(amount(0,1)), notes }),
};
const action = schema({ type:oneOf(...activityTypes), date:day },
  { product:nullable(short), quantity:nullable(quantity), unit:nullable(short), final:boolean, notes, quick:nullable(oneOf(true)) });

function validData(kind, data) {
  const definition = kind === 'log'
    ? (Object.hasOwn(logSchemas, data.type) ? logSchemas[data.type] : action)
    : (Object.hasOwn(eventSchemas, kind) ? eventSchemas[kind] : null);
  if (!definition || !Object.keys(definition.required).every(key => Object.hasOwn(data, key))) return false;
  if (!Object.entries(data).every(([key,value]) => Object.hasOwn(definition.fields, key) && definition.fields[key](value))) return false;
  if (kind === 'cycle' || kind === 'cycleEdit') {
    if ((data.latitude == null) !== (data.longitude == null)) return false;
    if (kind === 'cycleEdit' && (Object.keys(data).length === 0 ||
        Object.hasOwn(data, 'latitude') !== Object.hasOwn(data, 'longitude'))) return false;
  }
  if (kind === 'logEdit' && Object.keys(data).length === 1) return false;
  if (kind === 'log' && definition === action) {
    if (data.final && data.type !== 'harvest' || data.quick && data.type !== 'irrigation') return false;
    if (['fertilizer','pesticide','fungicide'].includes(data.type) && !data.product) return false;
  }
  return true;
}

export function readDiaryFile(contents) {
  const file = JSON.parse(contents);
  if (!record(file) || file.version !== 1 || !Array.isArray(file.events)) throw new Error('Invalid diary file');
  return file.events.map(entry => {
    if (!record(entry)) throw new Error('Invalid diary event');
    const { id, cycle = null, kind, created, data } = entry;
    const root = kind === 'profile' || kind === 'cycle';
    if (!uuid(id) || !(root ? cycle === null : uuid(cycle)) || !timestamp(created) || !record(data) || !validData(kind,data)) {
      throw new Error('Invalid diary event');
    }
    return { id, cycle, kind, created, data };
  });
}

const eventContents = event => JSON.stringify([event.kind,event.cycle,Date.parse(event.created),
  Object.entries(event.data).sort(([a],[b]) => a.localeCompare(b))]);

export function planDiaryImport(incoming, existing) {
  const known = new Map(existing.map(event => [event.id,event]));
  const seen = new Map();
  const additions = [];
  const keepProfile = existing.some(event => event.kind === 'profile');
  let duplicates = 0;
  let keptProfiles = 0;
  for (const event of incoming) {
    if (seen.has(event.id) && eventContents(seen.get(event.id)) !== eventContents(event)) throw new Error('Conflicting IDs in diary file');
    if (seen.has(event.id) || known.has(event.id)) duplicates++;
    else if (keepProfile && event.kind === 'profile') keptProfiles++;
    else additions.push(event);
    seen.set(event.id, event);
  }
  for (const event of additions) known.set(event.id, event);
  for (const event of additions) {
    if (event.cycle && known.get(event.cycle)?.kind !== 'cycle') throw new Error('Missing crop cycle');
    const ref = event.data.entry || event.data.reminder;
    if (!ref) continue;
    const original = known.get(ref);
    if (!original || original.kind !== (event.data.entry ? 'log' : 'reminder') || original.cycle !== event.cycle) {
      throw new Error('Invalid diary reference');
    }
    if (event.data.entry) {
      const type = original.data.type;
      if (type === 'forecast' || type === 'diagnosis' ||
          (Object.hasOwn(event.data,'moisture') && type !== 'observation') ||
          (Object.hasOwn(event.data,'final') && (type !== 'harvest' || !original.data.final)) ||
          (type === 'observation' && ('quantity' in event.data || 'unit' in event.data))) throw new Error('Invalid diary correction');
    }
  }
  const affected = new Set(additions.map(event => event.cycle || event.id));
  const diary = project([...known.values()]);
  const cropById = new Map(diary.cycles.map(cycle => [cycle.id, cycle.crop]));
  for (const event of additions) {
    if (event.kind !== 'log' || event.data.type !== 'diagnosis') continue;
    const crop = cropById.get(event.cycle);
    if (!supportsQuickCrop(crop) ||
        (event.data.condition != null && scanCrop(event.data.condition) !== crop)) {
      throw new Error('Scanner report does not match this crop cycle');
    }
  }
  if (diary.cycles.some(cycle => affected.has(cycle.id) &&
      cycle.log.some(entry => entry.type !== 'forecast' && entry.date < cycle.planted))) throw new Error('Activity precedes planting');
  const newCycles = new Set(additions.filter(event => event.kind === 'cycle').map(event => event.id));
  return { additions, duplicates, keptProfiles, crops:diary.cycles.filter(cycle => newCycles.has(cycle.id)) };
}
