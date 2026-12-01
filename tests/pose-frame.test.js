import assert from 'node:assert/strict';
import test from 'node:test';
import { adaptFrame } from '../src/pose-frame.js';
import { createPoseSmoother } from '../src/smooth-pose.js';

test('landmarks are mirrored to match the preview', () => {
  const frame = adaptFrame(
    [{ x: 0.2, y: 0.3, z: 0.4, visibility: 0.9 }],
    [{ x: 0.25, y: 0.4, visibility: 0.8 }],
  );
  assert.equal(frame.world.nose.x, -0.2);
  assert.equal(frame.world.nose.y, 0.3);
  assert.equal(frame.world.nose.z, 0.4);
  assert.equal(frame.image[0].x, 0.75);
  assert.equal(frame.image[0].y, 0.4);
});

test('smoothing resets when the shoulders disappear', () => {
  const smoother = createPoseSmoother();
  const world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0.9 }));
  world[11] = { x: 1, y: 0, z: 0, visibility: 0.9 };
  world[12] = { x: -1, y: 0, z: 0, visibility: 0.9 };
  const image = world.map((point) => ({ x: point.x, y: point.y, visibility: point.visibility }));
  const first = smoother.smooth(world, image, 0);
  assert.equal(first.worldLandmarks[11].x, 1);
  world[11] = { x: 0, y: 0, z: 0, visibility: 0.1 };
  const lost = smoother.smooth(world, image, 100);
  assert.equal(lost.worldLandmarks[11].x, 0);
  world[11] = { x: 1, y: 0, z: 0, visibility: 0.9 };
  const back = smoother.smooth(world, image, 200);
  assert.equal(back.worldLandmarks[11].x, 1);
});
