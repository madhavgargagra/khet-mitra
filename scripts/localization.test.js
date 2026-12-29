import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { copy, fieldHelp, setupGuides } from '../care-copy.js';
import { levelCareSpeech } from '../care-voice.js';
import { conditions } from '../conditions.js';
import { tipLabels, topics } from '../farm-tips.js';
import { languageCodes } from '../languages.js';
import { messages } from '../messages.js';
import { regionalCopy } from '../regional-copy.js';
import { voiceClips } from '../voice-clips.js';

test('each regional catalog covers the full interface and preserves reminder counts', () => {
  for (const locale of languageCodes.slice(2)) {
    const data = regionalCopy[locale];
    for (const [group, source] of Object.entries({
      care: copy, fields: fieldHelp, guides: setupGuides, scanner: messages.en, conditions, tipLabels,
      tips: Object.fromEntries(Object.entries(topics).flatMap(([page, tips]) => tips.map((tip, index) => [page + index, tip])))
    })) {
      assert.deepEqual(Object.keys(data[group]).sort(), Object.keys(source).sort(), locale + '/' + group);
      for (const value of Object.values(data[group])) assert.ok(value);
    }
    assert.match(data.care.pendingTasks, /\{count\}/);
  }
});

test('the offline voice manifest has a clip for every supported language', () => {
  for (const locale of languageCodes) {
    for (const clip of voiceClips) {
      const path = new URL('../voice-audio/' + locale + '/' + clip + '.mp3', import.meta.url);
      assert.ok(existsSync(path), locale + '/' + clip);
    }
  }
});

test('quieter Listen clips get a level lift with headroom for peaks', () => {
  const samples = new Float32Array(2400).fill(0.05);
  samples[100] = 0.7;
  const buffer = { sampleRate: 24000, numberOfChannels: 1, getChannelData: () => samples };
  assert.equal(levelCareSpeech(buffer), buffer);
  assert.ok(samples[0] > 0.1);
  assert.ok(samples[100] < 0.901);

  for (const level of [0, 0.2]) {
    samples.fill(level);
    const original = samples.slice();
    levelCareSpeech(buffer);
    assert.deepEqual(samples, original);
  }
});
