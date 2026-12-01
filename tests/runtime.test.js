import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  parseTemplate,
  splitLegacyActivity,
} from '@jelly-move/activity-core';
import { createActivitySession, playbackDecision } from '@jelly-move/activity-runtime';
import { MIN_SAMPLES, createRecognizer, featuresFromPose } from '@jelly-move/motion-engine';
import { createTrigger } from '@jelly-move/trigger-engine';

function pose(points) {
  const world = {};
  for (const [part, value] of Object.entries(points)) {
    world[part] = { x: value[0], y: value[1], z: value[2] ?? 0, visibility: value[3] ?? 1 };
  }
  return { world };
}

const shoulders = {
  nose: [0, -0.55, 0, 0.9],
  leftShoulder: [-0.18, -0.4, 0, 0.95],
  rightShoulder: [0.18, -0.4, 0, 0.95],
  leftElbow: [-0.28, -0.15, 0, 0.9],
  rightElbow: [0.28, -0.15, 0, 0.9],
  leftWrist: [-0.32, 0.05, 0, 0.9],
  rightWrist: [0.32, 0.05, 0, 0.9],
  leftHip: [-0.1, 0, 0, 0.9],
  rightHip: [0.1, 0, 0, 0.9],
  leftKnee: [-0.12, 0.4, 0, 0.8],
  rightKnee: [0.12, 0.4, 0, 0.8],
  leftAnkle: [-0.12, 0.8, 0, 0.7],
  rightAnkle: [0.12, 0.8, 0, 0.7],
};

function localPackages() {
  return [
    'packages/activity-core/package.json',
    'packages/motion-engine/package.json',
    'packages/trigger-engine/package.json',
    'packages/audio-engine/package.json',
    'packages/activity-runtime/package.json',
  ].map((path) => JSON.parse(fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')));
}

test('local packages do not depend on a cloud service', () => {
  const names = localPackages().flatMap((pkg) => Object.keys(pkg.dependencies ?? {}));
  assert.deepEqual(names, ['zod']);
});

test('played, muted, and unready are different outcomes', () => {
  assert.equal(playbackDecision({ played: true, reason: 'played' }).count, true);
  assert.equal(playbackDecision({ played: false, reason: 'muted' }).cue, 'Muted.');
  assert.equal(playbackDecision({ played: false, reason: 'muted' }).count, false);
  assert.match(playbackDecision({ played: false, reason: 'unready' }).cue, /nothing played/);
});

test('stopping while the camera is still opening does not leave the session running', async () => {
  let release;
  const tracker = {
    stops: 0,
    start() {
      return new Promise((resolve) => {
        release = resolve;
      });
    },
    stop() {
      this.stops += 1;
    },
  };
  const session = createActivitySession({
    tracker,
    recognize: () => ({ id: null, confidence: 0 }),
    trigger: { reset() {}, processFrame() { return {}; } },
    audio: {
      unlock: async () => {},
      play: () => ({ played: false, reason: 'unready' }),
      setMuted() {},
      stopAll() {},
    },
    notesFor: () => [],
  });
  const pending = session.start();
  await Promise.resolve();
  session.stop();
  release();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(session.phase, 'idle');
  assert.equal(tracker.stops, 2);
  assert.equal(session.pushFrame({ trackingOk: true }).status, 'idle');
});

test('pause clears the latch, and mute does not count as a play', async () => {
  const time = { now: 0 };
  let muted = false;
  const stops = [];
  const trigger = createTrigger({
    neutralClass: 'rest',
    activationConfidence: 0.2,
    neutralConfidence: 0.2,
    activationHoldMs: 150,
    neutralHoldMs: 200,
    cooldownMs: 300,
    maxFrameGapMs: 250,
  }, { rest: [], arm: ['C4'] });
  const session = createActivitySession({
    tracker: { start: async () => {}, stop() {}, dispose() {} },
    recognize: (frame) => frame.recognition,
    trigger,
    audio: {
      unlock: async () => {},
      play: () => (muted ? { played: false, reason: 'muted' } : { played: true, reason: 'played' }),
      setMuted(value) { muted = value; },
      stopAll() { stops.push('stop'); },
    },
    notesFor: (id) => (id === 'arm' ? ['C4'] : []),
    clock: () => time.now,
  });
  assert.equal((await session.start()).ok, true);
  const frame = (recognition) => session.pushFrame({ trackingOk: true, recognition });
  frame({ id: 'rest', confidence: 0.9 });
  time.now = 200;
  assert.equal(frame({ id: 'rest', confidence: 0.9 }).status, 'pending');
  time.now = 240;
  frame({ id: 'arm', confidence: 0.9 });
  time.now = 390;
  const played = frame({ id: 'arm', confidence: 0.9 });
  assert.equal(played.status, 'played');
  assert.equal(session.counts().get('arm'), 1);

  session.mute(true);
  time.now = 800;
  frame({ id: 'rest', confidence: 0.9 });
  time.now = 1100;
  assert.equal(frame({ id: 'rest', confidence: 0.9 }).status, 'pending');
  time.now = 1140;
  frame({ id: 'arm', confidence: 0.9 });
  time.now = 1290;
  const suppressed = frame({ id: 'arm', confidence: 0.9 });
  assert.equal(suppressed.status, 'suppressed');
  assert.equal(suppressed.reason, 'muted');
  assert.equal(session.counts().get('arm'), 1);

  session.pause();
  assert.deepEqual(stops, ['stop']);
  assert.equal(session.pushFrame({ trackingOk: true, recognition: { id: 'arm', confidence: 1 } }).status, 'idle');
  session.resume();
  time.now = 2000;
  frame({ id: 'arm', confidence: 0.9 });
  time.now = 2200;
  assert.equal(frame({ id: 'arm', confidence: 0.9 }).status, 'pending');
});

test('a saved local activity still plays from its private calibration', async () => {
  const rest = featuresFromPose(pose(shoulders));
  const raised = featuresFromPose(pose({ ...shoulders, rightWrist: [0.32, -0.8, 0, 0.95] }));
  const legacy = {
    id: 'local-arm',
    name: 'Seated arm raise',
    movements: [
      { id: 'rest', name: 'Rest', notes: [] },
      { id: 'arm', name: 'Raise right hand', notes: ['C4'] },
    ],
    samples: [
      ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'rest', vector: rest })),
      ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'arm', vector: raised })),
      { movementId: 'arm', vector: [9.87654321] },
    ],
    strictness: 'normal',
    volumeDb: -18,
    updatedAt: '2026-11-30T00:00:00.000Z',
  };
  const { template, calibration } = splitLegacyActivity(legacy);
  assert.equal(parseTemplate(template, 'publish').ok, true);
  assert.equal(JSON.stringify(template).includes('9.87654321'), false);
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    calls.push('fetch');
    throw new Error('network');
  };
  try {
    const recognizer = createRecognizer(
      calibration.samples,
      template.movements.map((movement) => ({ id: movement.id, name: movement.name })),
      template.recognition.strictness,
    );
    assert.equal(recognizer.ok, true, recognizer.errors.join(' '));
    const trigger = createTrigger({
      neutralClass: 'rest',
      activationConfidence: 0.35,
      neutralConfidence: 0.35,
      activationHoldMs: 150,
      neutralHoldMs: 200,
      cooldownMs: 300,
      maxFrameGapMs: 250,
    }, Object.fromEntries(template.movements.map((movement) => [movement.id, movement.output?.notes ?? []])));
    const heard = [];
    const time = { now: 0 };
    const session = createActivitySession({
      tracker: { start: async () => {}, stop() {}, dispose() {} },
      recognize: (frame) => recognizer.classify(frame),
      trigger,
      audio: {
        unlock: async () => {},
        play(notes) {
          heard.push(notes);
          return { played: true, reason: 'played' };
        },
        setMuted() {},
        stopAll() {},
      },
      notesFor: (id) => template.movements.find((movement) => movement.id === id)?.output?.notes ?? [],
      clock: () => time.now,
    });
    assert.equal((await session.start()).ok, true);
    const step = (vector) => session.pushFrame({ trackingOk: true, vector });
    step(rest);
    time.now = 200;
    step(rest);
    time.now = 240;
    step(raised);
    time.now = 390;
    const played = step(raised);
    assert.equal(played.status, 'played');
    assert.deepEqual(heard, [['C4']]);
    assert.equal(session.counts().get('arm'), 1);
    time.now = 500;
    assert.equal(step(raised).status, 'pending');
    assert.equal(session.counts().get('arm'), 1);
    assert.deepEqual(calls, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
