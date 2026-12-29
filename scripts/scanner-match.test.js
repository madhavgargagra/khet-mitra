import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comparePhotoViews, passesMatchThreshold } from '../scanner-match.js';
import { healthyScan, matchesCrop, scanClasses, scanCrop, scanCropName, scanCrops, scanHint } from '../scan-catalog.js';
import { conditions } from '../conditions.js';
import { languageCodes } from '../languages.js';

test('different crop labels make a photo unstable even when both scores are high', () => {
  const center = { id:29, score:.86, margin:.72 };
  const wider = { id:34, score:.91, margin:.81 };
  assert.equal(comparePhotoViews(center, wider).unstable, true);
});

test('matching views use the lower score and margin without changing the thresholds', () => {
  const center = { id:29, score:.86, margin:.72 };
  const weaker = { id:29, score:.64, margin:.17 };
  const close = { id:29, score:.75, margin:.14 };
  assert.deepEqual(comparePhotoViews(center, weaker), weaker);
  assert.equal(passesMatchThreshold(comparePhotoViews(center, weaker)), false);
  assert.equal(passesMatchThreshold(comparePhotoViews(center, close)), false);
  assert.equal(passesMatchThreshold(comparePhotoViews(center, { id:29, score:.65, margin:.15 })), true);
  assert.equal(comparePhotoViews(center), center);
});

test('all model classes map to the published crops and have readable results in each app language', () => {
  assert.equal(scanClasses.length, 38);
  assert.equal(scanCrops.length, 14);
  assert.deepEqual([scanCrop(0), scanCrop(7), scanCrop(21), scanCrop(29)], ['apple', 'maize', 'potato', 'tomato']);
  for (const language of languageCodes) {
    for (const crop of scanCrops) assert.ok(scanCropName(crop, language));
    for (const [id] of scanClasses.entries()) assert.ok(conditions[id]?.en.name || scanHint(id, language));
  }
  assert.equal(healthyScan(10), true);
  assert.equal(healthyScan(22), true);
  assert.equal(healthyScan(37), true);
  assert.equal(healthyScan(21), false);
});

test('recognized non-tomato matches require the farmer’s selected crop and consistent photo views', () => {
  const maize = { id: 8, score: .91, margin: .82 };
  const potato = { id: 21, score: .89, margin: .73 };
  assert.equal(matchesCrop(maize, 'maize'), true);
  assert.equal(matchesCrop(potato, 'potato'), true);
  assert.equal(matchesCrop(maize, 'tomato'), false);
  assert.equal(matchesCrop(maize, 'rice'), false);
  assert.equal(matchesCrop({ ...maize, score: .55 }, 'maize'), false);
  assert.equal(matchesCrop(comparePhotoViews(maize, potato), 'maize'), false);
});
