import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adjustPhotoCrop } from '../photo-crop.js';

const frame = { left:.1, top:.1, right:.9, bottom:.9 };

test('dragging one edge leaves the other three edges in place', () => {
  assert.deepEqual(adjustPhotoCrop(frame, 'w', .15, .12), { ...frame, left:.25 });
  assert.deepEqual(adjustPhotoCrop(frame, 'n', -.04, .15), { ...frame, top:.25 });
});

test('dragging a corner resizes both sides independently and keeps them in the image', () => {
  assert.deepEqual(adjustPhotoCrop(frame, 'se', -.15, .3), { ...frame, right:.75, bottom:1 });
  assert.equal(adjustPhotoCrop(frame, 'w', 1, 0).left, frame.right - .18);
});

test('moving a crop preserves its size when it reaches the edge', () => {
  const moved = adjustPhotoCrop(frame, 'move', .5, -.5);
  assert.equal(moved.top, 0);
  assert.equal(moved.right, 1);
  assert.equal(moved.right - moved.left, frame.right - frame.left);
});
