import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comparePhotoViews, confirmPhotoContext, greenLeafFrame, passesMatchThreshold, resolveReframedMatch } from '../scanner-match.js';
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

test('camera framing finds an off-center green leaf and ignores a neutral background', () => {
  const grid = 32;
  const pixels = new Uint8ClampedArray(grid * grid * 4).fill(110);
  assert.equal(greenLeafFrame(pixels, grid, 1200, 1600), null);
  for (let row = 9; row < 22; row++) {
    for (let column = 17; column < 28; column++) {
      pixels.set([65, 135, 55, 255], (row * grid + column) * 4);
    }
  }
  const frame = greenLeafFrame(pixels, grid, 1200, 1600);
  assert.ok(frame.x + frame.size / 2 > 800);
  assert.ok(frame.x + frame.size <= 1200);
  assert.ok(frame.size < 1200);
});

test('a reframed match must pass both thresholds and agree with both original views', () => {
  const weak = { id:29, score:.53, margin:.24 };
  const strong = { id:29, score:.82, margin:.39 };
  const conflict = { ...strong, id:32 };
  assert.deepEqual(resolveReframedMatch([weak, weak], [strong, strong]), strong);
  assert.deepEqual(resolveReframedMatch([weak, weak], [strong, weak]), weak);
  assert.deepEqual(resolveReframedMatch([weak, weak], [conflict, conflict]), weak);
  assert.equal(resolveReframedMatch([weak, conflict], [strong, strong]).unstable, true);
});

test('a confident manual crop stays inconclusive when wider views are ambiguous or disagree', () => {
  const cropped = { id:32, score:.96, margin:.93 };
  const narrow = { id:32, score:.86, margin:.77 };
  const ambiguous = { id:32, score:.46, margin:.04 };
  const different = { id:18, score:.57, margin:.30 };
  assert.equal(confirmPhotoContext(cropped, [narrow, ambiguous]).unstable, true);
  assert.equal(confirmPhotoContext(cropped, [narrow, different]).unstable, true);
  assert.deepEqual(resolveReframedMatch([narrow, ambiguous], [cropped, cropped]), ambiguous);
  assert.deepEqual(confirmPhotoContext(cropped, [narrow, { id:32, score:.58, margin:.24 }]), cropped);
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
