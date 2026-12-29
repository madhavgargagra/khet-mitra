import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { copy } from '../care-copy.js';
import { farmChatText } from '../farm-chat-copy.js';
import { localQuestionTip } from '../farm-chat.js';
import { bilingual, languageCodes } from '../languages.js';

test('watering questions get device-only guidance in every app language', () => {
  const questions = [
    'When should I water my maize?',
    'मक्का की सिंचाई कब करूँ?',
    'ਮੱਕੀ ਨੂੰ ਪਾਣੀ ਕਦੋਂ ਦਿਆਂ?',
    'મકાઈને પાણી ક્યારે આપું?',
    'मक्याला पाणी कधी द्यावे?',
    'మొక్కజొన్నకు నీరు ఎప్పుడు పెట్టాలి?',
    'மக்காச்சோளத்திற்குத் தண்ணீர் எப்போது ஊற்றுவது?',
  ];
  for (const [index, language] of languageCodes.entries()) {
    assert.equal(localQuestionTip(questions[index], language), bilingual('care', 'waterUnknown', language, copy));
    assert.ok(farmChatText('outsideModel', language));
  }
});

test('symptom questions get practical checks and unrecognized questions can ask for detail', () => {
  assert.equal(localQuestionTip('Why are these leaves turning yellow?', 'en'), farmChatText('symptomAdvice', 'en'));
  assert.equal(localQuestionTip('मेरे पौधे की पत्तियाँ पीली हो रही हैं।', 'hi'), farmChatText('symptomAdvice', 'hi'));
  assert.equal(localQuestionTip('What is this?', 'en'), null);
  assert.equal(localQuestionTip('यह क्या है?', 'hi'), null);
});

test('the scanner has one question flow and no separate crop guide or scan form', async () => {
  const page = await readFile(new URL('../scanner.html', import.meta.url), 'utf8');
  assert.match(page, /<title>Ask Khet Mitra<\/title>/);
  assert.match(page, /id="farm-chat-form"/);
  assert.match(page, /id="report-actions"/);
  assert.doesNotMatch(page, /tomato|id="quick-scan"|id="analyze"|id="guide"/i);
});
