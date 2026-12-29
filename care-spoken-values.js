import { addDays, localDay } from './care-rules.js';

const nativeZeros = [0x0966, 0x0a66, 0x0ae6, 0x0be6, 0x0c66];
const nativeDigits = /[०-९੦-੯૦-૯௦-௯౦-౯]/gu;
const digits = value => value.replace(nativeDigits, digit => {
  const point = digit.codePointAt(0);
  return String(point - nativeZeros.find(zero => point >= zero && point < zero + 10));
});
const words = value => digits(value.normalize('NFKC').toLowerCase())
  .replace(/\u093c/gu, '').replace(/[^\p{L}\p{M}\d]+/gu, ' ').trim();

const aliases = {
  wheat: ['wheat','gehun','gehu','गेहूं','गेहू','गेहूँ'],
  rice: ['rice','paddy','dhaan','धान','चावल'],
  maize: ['maize','corn','makka','मक्का','मकई'],
  tomato: ['tomato','tomatoes','tamatar','टमाटर'],
  potato: ['potato','potatoes','aloo','आलू','आलु'],
  cotton: ['cotton','kapas','कपास','रुई'],
  irrigation: ['irrigation','watering','watered','सिंचाई','पानी दिया'],
  fertilizer: ['fertilizer','fertiliser','खाद','उर्वरक'],
  pesticide: ['pesticide','कीटनाशक','कीट नाशक'],
  fungicide: ['fungicide','फफूंदनाशक','फफूंद नाशक','कवकनाशी'],
  scout: ['scout','scouting','checked plants','पौधे देखे','पौधे जाँचे','पौधों की जाँच'],
  harvest: ['harvest','harvesting','कटाई'],
  planted: ['planted','planting','sowing','बुवाई','रोपाई'],
  growing: ['growing','growth','बढ़ रही','बढ़ रहा','बढ़वार'],
  reproductive: ['flowering','flowers','forming grain','फूल','दाने'],
  ripening: ['ripening','ripe','पकना','पक रही','पक रही है'],
  dry: ['dry','सूखी','सूखा'],
  adequate: ['moist','adequate','नम','ठीक'],
  wet: ['wet','गीली','गीला']
};

function contains(phrase, term) {
  return (' ' + phrase + ' ').includes(' ' + words(term) + ' ');
}

export function spokenChoice(transcript, options) {
  const phrase = words(transcript);
  if (['not', 'no', 'नहीं', 'नही'].some(term => contains(phrase, term))) return null;
  const matches = options.filter(({ value, label }) => value && [label, ...(aliases[value] || [])]
    .some(term => contains(phrase, term)));
  return matches.length === 1 ? matches[0].value : null;
}

const smallEnglish = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const hindiNumbers = ('शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस ' +
  'बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस ' +
  'चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ ' +
  'साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी ' +
  'अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे').split(' ');
const amounts = new Map([
  ...smallEnglish.map((name, index) => [name, index]),
  ...'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((name, index) => [name, 20 + 10 * index]),
  ...hindiNumbers.map((name, index) => [words(name), index]),
  ['पांच',5], ['छः',6], ['छह',6], ['छ',6], ['पन्द्रह',15], ['अठाईस',28], ['चौवालीस',44], ['नब्बै',90]
]);
export function spokenPhone(transcript) {
  const phrase = digits(transcript.normalize('NFKC')).trim().toLowerCase();
  const international = /^(?:\+|(?:plus|प्लस)\s+)/u;
  const prefix = international.test(phrase) ? '+' : '';
  const tokens = phrase.replace(international, '').replace(/[()–-]/gu, ' ').trim().split(/\s+/u);
  let phone = '';
  for (const token of tokens) {
    if (/^\d+$/u.test(token)) {
      phone += token;
    } else {
      const digit = ['oh', 'o', 'जीरो', 'ज़ीरो', 'सिफर'].includes(token) ? 0 : amounts.get(words(token));
      if (digit === undefined || digit > 9) return null;
      phone += digit;
    }
  }
  if (prefix ? !/^[1-9]\d{7,14}$/u.test(phone) : !/^\d{10}$/u.test(phone)) return null;
  return prefix + phone;
}

const scales = new Map([
  ['hundred',100], ['सौ',100], ['thousand',1000], ['हजार',1000],
  ['lakh',100000], ['lakhs',100000], ['लाख',100000], ['million',1000000],
  ['crore',10000000], ['करोड',10000000]
]);
const units = {
  kg: ['kg','kilo','kilos','kilogram','kilograms','किलो','किलोग्राम','केजी'],
  L: ['l','liter','litre','liters','litres','लीटर','लिटर'],
  bags: ['bag','bags','बोरा','बोरी','बोरियां','बोरियाँ'],
  g: ['g','gram','grams','ग्राम'],
  ml: ['ml','milliliter','millilitre','milliliters','millilitres','मिलीलीटर','एमएल'],
  buckets: ['bucket','buckets','बाल्टी','बाल्टियाँ','बाल्टियां'],
  minutes: ['min','minute','minutes','मिनट']
};
const numericFiller = new Set(['and','a','और','करीब','about','approximately','लगभग','ha','hectare','hectares','हेक्टेयर',
  'day','days','दिन','percent','percentage','प्रतिशत','फीसदी','degree','degrees','celsius','डिग्री','सेल्सियस','mm',
  'millimetre','millimeter','मिलीमीटर', ...Object.values(units).flat().map(words)]);

function integer(tokens) {
  if (!tokens.length) return null;
  let total = 0;
  let group = 0;
  let previous = null;
  let lastScale = Infinity;
  for (const token of tokens) {
    const scale = scales.get(token);
    if (scale === 100) {
      if (previous === 'scale' || group >= 100) return null;
      group = (group || 1) * 100;
      previous = 'hundred';
    } else if (scale) {
      if (scale >= lastScale || previous === 'scale') return null;
      total += (group || 1) * scale;
      group = 0;
      lastScale = scale;
      previous = 'scale';
    } else {
      const value = /^\d+$/u.test(token) ? Number(token) : amounts.get(token);
      if (!Number.isFinite(value)) return null;
      if (typeof previous === 'number' && !(previous >= 20 && previous < 100 && previous % 10 === 0 && value < 10)) return null;
      group += value;
      previous = value;
    }
  }
  return total + group;
}

export function spokenNumber(transcript) {
  const cleaned = [], raw = digits(transcript.normalize('NFKC').toLowerCase())
    .replace(/\u093c/gu, '').replace(/(\d),(?=\d)/gu, '$1').replace(/(\d)\s*[–-]\s*(?=\d)/gu, '$1 range ')
    .match(/-?(?:\d+(?:\.\d+)?|\.\d+)|[\p{L}\p{M}]+/gu) || [];
  for (const token of raw) if (!numericFiller.has(token)) cleaned.push(token);
  if (!cleaned.length) return null;
  const negative = ['negative','minus','माइनस','ऋण'].includes(cleaned[0]);
  if (negative) cleaned.shift();
  const sign = negative ? -1 : 1;
  if (cleaned.length === 1 && /^-?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(cleaned[0])) return sign * Number(cleaned[0]);
  const fractions = { 'आधा':0.5, 'half':0.5, 'डेढ':1.5, 'ढाई':2.5 };
  if (cleaned.length === 1 && Object.hasOwn(fractions, cleaned[0])) return fractions[cleaned[0]] * sign;
  if (cleaned.length > 1 && cleaned.at(-1) === 'half' && /\band (?:a )?half\b/u.test(transcript.toLowerCase())) {
    const whole = integer(cleaned.slice(0, -1));
    return whole === null ? null : sign * (whole + 0.5);
  }
  const adjustments = { 'साढे':0.5, 'सवा':0.25, 'पौने':-0.25 };
  if (Object.hasOwn(adjustments, cleaned[0])) {
    const whole = integer(cleaned.slice(1));
    return whole === null ? null : (whole + adjustments[cleaned[0]]) * sign;
  }
  const decimal = cleaned.findIndex(token => ['point','decimal','दशमलव','पॉइंट'].includes(token));
  const whole = decimal === 0 ? 0 : integer(decimal < 0 ? cleaned : cleaned.slice(0, decimal));
  if (whole === null) return null;
  if (decimal < 0) return sign * whole;
  const rest = cleaned.slice(decimal + 1);
  if (!rest.length) return null;
  const singleDigits = rest.map(token => /^\d+$/u.test(token) ? token : amounts.get(token));
  const decimals = singleDigits.every(value => value !== undefined && String(value).length === 1)
    ? singleDigits.join('') : rest.length === 1 && /^\d+$/u.test(rest[0]) ? rest[0] : integer(rest);
  return decimals === null ? null : sign * Number(whole + '.' + decimals);
}

export function spokenUnit(transcript, language) {
  const phrase = words(transcript);
  const matches = Object.entries(units).filter(([, terms]) => terms.some(term => contains(phrase, term)));
  if (matches.length !== 1) return null;
  const unit = matches[0][0];
  return language === 'hi' ? {
    kg:'किलो', L:'लीटर', bags:'बोरी', g:'ग्राम', ml:'मिलीलीटर', buckets:'बाल्टी', minutes:'मिनट'
  }[unit] : unit;
}

export function identifyUnit(value) {
  if (!value) return undefined;
  const normalized = words(value);
  return Object.entries(units).find(([, terms]) => terms.some(term => words(term) === normalized))?.[0];
}

const months = [
  ['january','jan','जनवरी'], ['february','feb','फ़रवरी','फरवरी'], ['march','mar','मार्च'],
  ['april','apr','अप्रैल'], ['may','मई'], ['june','jun','जून'], ['july','jul','जुलाई'],
  ['august','aug','अगस्त'], ['september','sept','sep','सितंबर','सितम्बर'],
  ['october','oct','अक्टूबर','अक्तूबर'], ['november','nov','नवंबर','नवम्बर'],
  ['december','dec','दिसंबर','दिसम्बर']
];
const ordinals = {
  first:'one', second:'two', third:'three', fourth:'four', fifth:'five', sixth:'six', seventh:'seven',
  eighth:'eight', ninth:'nine', tenth:'ten', eleventh:'eleven', twelfth:'twelve', thirteenth:'thirteen',
  fourteenth:'fourteen', fifteenth:'fifteen', sixteenth:'sixteen', seventeenth:'seventeen',
  eighteenth:'eighteen', nineteenth:'nineteen', twentieth:'twenty', thirtieth:'thirty',
  पहली:'एक', पहला:'एक', दूसरी:'दो', तीसरी:'तीन', चौथी:'चार', पांचवीं:'पाँच', तारीख:'', तारिख:''
};
const dateFiller = new Set(['of','the','on','date','को','की','का','सन','साल']);

function asDay(tokens) {
  const day = integer(tokens.map(token => ordinals[token] ?? token.replace(/^(\d+)(st|nd|rd|th)$/u,'$1')).filter(Boolean));
  return Number.isInteger(day) && day >= 1 && day <= 31 ? day : null;
}

function asYear(tokens) {
  if (!tokens.length) return null;
  let year = integer(tokens);
  const first = amounts.get(tokens[0]);
  if (year === null && [19, 20].includes(first)) {
    const last = integer(tokens.slice(1).filter(token => token !== 'oh'));
    if (last !== null && last <= 99) year = first * 100 + last;
  }
  if (year === null) return null;
  if (tokens.length === 1 && /^\d{2}$/u.test(tokens[0])) year += 2000;
  return year >= 1900 && year <= 2199 ? year : null;
}

function isoDate(year, month, day) {
  if (!year || !month || !day || month > 12 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
}

export function spokenDate(transcript, { current = '', max = '', today = localDay() } = {}) {
  const phrase = words(transcript);
  const raw = digits(transcript).trim().replace(/[.!।]$/u, '');
  const year = Number(current.slice(0, 4) || today.slice(0, 4));
  if (['today','आज'].includes(phrase)) return today;
  if (['yesterday','बीता कल','कल बीता'].includes(phrase)) return addDays(today, -1);
  if (['tomorrow','आने वाला कल','आने वाले कल','कल आने वाला'].includes(phrase)) return addDays(today, 1);
  // A field for past work cannot mean tomorrow. Otherwise ask for a date when Hindi “कल” is ambiguous.
  if (phrase === 'कल') return max && max <= today ? addDays(today, -1) : null;
  const numeric = /^(\d{1,4})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/u.exec(raw)
    || /^(\d{1,4})\s+(\d{1,2})\s+(\d{2,4})$/u.exec(raw);
  if (numeric) {
    const [, first, middle, last] = numeric;
    if (first.length === 4) return isoDate(asYear([first]), Number(middle), Number(last));
    return isoDate(last ? asYear([last]) : year, Number(middle), Number(first));
  }
  const tokens = phrase.split(' ').filter(token => !dateFiller.has(token));
  const mentions = tokens.map((token, index) => ({
    index, month: months.findIndex(names => names.some(name => words(name) === token)) + 1
  })).filter(item => item.month);
  if (mentions.length !== 1) return null;
  const { index, month } = mentions[0];
  const before = tokens.slice(0, index);
  const after = tokens.slice(index + 1);
  if (before.length) return isoDate(after.length ? asYear(after) : year, month, asDay(before));
  if (!after.length) return null;
  if (asDay(after)) return isoDate(year, month, asDay(after));
  for (let split = 1; split < after.length; split++) {
    const result = isoDate(asYear(after.slice(split)), month, asDay(after.slice(0, split)));
    if (result) return result;
  }
  return null;
}

export function spokenDateTime(transcript, context = {}) {
  const raw = digits(transcript.normalize('NFKC').toLowerCase()).trim().replace(/[.!।]$/u, '')
    .replace(/\b([ap])\.\s*m\.?/gu, '$1m');
  const split = /^(.*?)\s+(?:at|को)\s+(.+)$/u.exec(raw);
  const timeWords = /^(.*?)\s+((?:सुबह|शाम|रात|दोपहर|morning|evening)\s+.+)$/u.exec(raw);
  const numericTime = /^(.*?)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm|बजे)|\d{1,2}:\d{2})$/u.exec(raw);
  const pair = split || timeWords || numericTime;
  if (!pair) return null;
  const date = words(pair[1]) === 'कल' ? addDays(context.today || localDay(), 1) : spokenDate(pair[1], context);
  if (!date) return null;
  const clock = pair[2];
  const pm = /\bpm\b|शाम|रात|दोपहर|evening/u.test(clock);
  const am = /\bam\b|सुबह|morning/u.test(clock);
  if (pm && am) return null;
  const detail = clock.replace(/\b(?:am|pm|morning|evening|o'clock|in the)\b|सुबह|शाम|रात|दोपहर|बजे/gu,'').trim();
  const direct = /^(\d{1,2}):(\d{2})$/u.exec(detail);
  let hour = direct ? Number(direct[1]) : spokenNumber(detail);
  const minutes = direct ? Number(direct[2]) : 0;
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || minutes > 59 || ((am || pm) && (hour < 1 || hour > 12))) return null;
  if (!(am || pm || direct || hour > 12)) return null;
  if (pm || am) hour = (hour % 12) + (pm ? 12 : 0);
  return date + 'T' + [hour, minutes].map(value => String(value).padStart(2, '0')).join(':');
}

export function spokenCheck(transcript) {
  const phrase = words(transcript);
  const yes = ['yes','true','checked','हाँ','हां','जी हाँ','सही'].some(term => contains(phrase, term));
  const no = ['no','false','unchecked','नहीं','नही','जी नहीं'].some(term => contains(phrase, term));
  return yes === no ? null : yes;
}
