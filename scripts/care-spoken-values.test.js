import assert from 'node:assert/strict';
import { test } from 'node:test';
import { identifyUnit, spokenCheck, spokenChoice, spokenDate, spokenDateTime, spokenNumber, spokenPhone, spokenUnit } from '../care-spoken-values.js';

test('phone dictation preserves digits and country codes in English and Hindi', () => {
  assert.equal(spokenPhone('nine eight seven six five four three two one oh'), '9876543210');
  assert.equal(spokenPhone('नौ आठ सात छह पाँच चार तीन दो एक शून्य'), '9876543210');
  assert.equal(spokenPhone('प्लस ९१ ९८७६५-४३२१०'), '+919876543210');
  assert.equal(spokenPhone('+1 (202) 555-0142'), '+12025550142');
  assert.equal(spokenPhone('one two three'), null);
  assert.equal(spokenPhone('nine eight and seven 6543210'), null);
  assert.equal(spokenPhone('9876543210 or 8123456789'), null);
});

test('one spoken crop selects its bilingual option', () => {
  const options = [{ value: 'wheat', label: 'गेहूँ' }, { value: 'rice', label: 'धान' }];
  assert.equal(spokenChoice('Choose wheat', options), 'wheat');
  assert.equal(spokenChoice('गेहूं चुनें', options), 'wheat');
  assert.equal(spokenChoice('paddy', options), 'rice');
  assert.equal(spokenChoice('wheat or rice', options), null);
  assert.equal(spokenChoice('गेहूँ नहीं', options), null);
});

test('spoken dates preserve the intended local calendar date', () => {
  const context = { today: '2026-07-10', current: '2026-07-10' };
  for (const phrase of ['15 July', 'July 15th 2026', 'fifteenth of July twenty twenty six', '15/07/26',
    'पंद्रह जुलाई दो हजार छब्बीस', '१५ जुलाई २०२६', '2026-07-15', '15 07 2026']) {
    assert.equal(spokenDate(phrase, context), '2026-07-15', phrase);
  }
  assert.equal(spokenDate('कल', context), null);
  assert.equal(spokenDate('कल', { ...context, max: '2026-07-10' }), '2026-07-09');
  assert.equal(spokenDate('31 April', context), null);
  assert.equal(spokenDate('29 February 2024', context), '2024-02-29');
  assert.equal(spokenDate('29 February 2026', context), null);
  assert.equal(spokenDateTime('tomorrow at 8 in the morning', context), '2026-07-11T08:00');
  assert.equal(spokenDateTime('आने वाले कल सुबह आठ बजे', context), '2026-07-11T08:00');
  assert.equal(spokenDateTime('कल सुबह आठ बजे', context), '2026-07-11T08:00');
  assert.equal(spokenDateTime('15 July at 5:30 p.m.', context), '2026-07-15T17:30');
  assert.equal(spokenDateTime('१५ जुलाई शाम पाँच बजे', context), '2026-07-15T17:00');
});

test('quantities accept both languages, retain explicit units and reject ambiguity', () => {
  assert.equal(spokenNumber('twenty-five kilos'), 25);
  assert.equal(spokenNumber('पच्चीस किलो'), 25);
  assert.equal(spokenNumber('२५ लीटर'), 25);
  assert.equal(spokenNumber('दो दशमलव पाँच हेक्टेयर'), 2.5);
  assert.equal(spokenNumber('साढ़े तीन लीटर'), 3.5);
  assert.equal(spokenNumber('two and a half litres'), 2.5);
  assert.equal(spokenNumber('minus 26.9'), -26.9);
  assert.equal(spokenNumber('one hundred and twenty-five kilograms'), 125);
  assert.equal(spokenNumber('एक लाख पच्चीस हजार'), 125000);
  assert.equal(spokenNumber('1,25,000'), 125000);
  assert.equal(spokenNumber('25-30 kilos'), null);
  assert.equal(spokenNumber('25 litres and 10 kilograms'), null);
  assert.equal(spokenNumber('unknown'), null);
  assert.equal(spokenUnit('25 kilos','en'), 'kg');
  assert.equal(spokenUnit('पच्चीस लीटर','hi'), 'लीटर');
  assert.equal(spokenNumber('three buckets'), 3);
  assert.equal(spokenUnit('तीन बाल्टियाँ','hi'), 'बाल्टी');
  assert.equal(spokenNumber('पंद्रह मिनट'), 15);
  assert.equal(spokenUnit('fifteen minutes','en'), 'minutes');
  assert.equal(identifyUnit('बोरी'), 'bags');
  assert.equal(identifyUnit(' Litres '), 'L');
  assert.equal(identifyUnit('crate'), undefined);
  assert.equal(spokenUnit('25 litres and 10 kilograms','en'), null);
  assert.equal(spokenCheck('हाँ'), true);
  assert.equal(spokenCheck('नहीं'), false);
});
