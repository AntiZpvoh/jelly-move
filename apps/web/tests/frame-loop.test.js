import assert from 'node:assert/strict';
import test from 'node:test';
import { createFrameLoop } from '../src/frame-loop.js';

function session() {
  return {
    frames: 0,
    async inferBody() {
      this.frames += 1;
      return { waiting: true, inferenceMs: 0 };
    },
    currentFrame() {
      return { waiting: true, inferenceMs: 0 };
    },
  };
}

test('a frame loop stops reading the camera when its token is replaced', async () => {
  let current = true;
  let ended = 0;
  let release = () => {};
  const pose = session();
  const stop = createFrameLoop({
    session: pose,
    token: 1,
    isCurrent: () => current,
    paint() {},
    onFrame() {},
    infer: () => true,
    onEnded: () => {
      ended += 1;
    },
    nextFrame: (done) => {
      release = done;
    },
    now: () => 0,
  });

  await Promise.resolve();
  assert.equal(pose.frames, 1);

  current = false;
  release();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(pose.frames, 1);
  assert.equal(ended, 1);
  stop();
});

test('stopping a frame loop reports that it has ended', async () => {
  let release = () => {};
  let ended = 0;
  const stop = createFrameLoop({
    session: session(),
    token: 1,
    isCurrent: () => true,
    paint() {},
    onFrame() {},
    infer: () => true,
    onEnded: () => {
      ended += 1;
    },
    nextFrame: (done) => {
      release = done;
    },
    now: () => 0,
  });

  await Promise.resolve();
  stop();
  release();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(ended, 1);
});
