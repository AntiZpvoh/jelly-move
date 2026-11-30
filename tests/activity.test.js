import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activityIssues,
  addMovement,
  canPlay,
  createActivity,
  movementNotes,
  removeMovement,
  setOctave,
} from '../src/activity.js';
import { createActivityStore, memoryStorage } from '../src/activity-store.js';
import {
  acceptedPose,
  buildModel,
  featuresFromPose,
  MIN_SAMPLES,
} from '../src/body-model.js';

function pose(points) {
  return {
    keypoints: Object.entries(points).map(([part, value]) => ({
      part,
      score: value[2],
      position: { x: value[0], y: value[1] },
    })),
  };
}

const shoulders = {
  nose: [200, 40, 0.9],
  leftShoulder: [160, 120, 0.9],
  rightShoulder: [240, 120, 0.9],
  leftElbow: [140, 200, 0.8],
  rightElbow: [260, 200, 0.8],
  leftWrist: [130, 280, 0.8],
  rightWrist: [270, 280, 0.8],
};

test('a pose becomes comparable, and a missing person does not', () => {
  assert.equal(featuresFromPose(null), null);
  assert.equal(featuresFromPose(pose({ nose: [1, 1, 0.9] })), null);
  const features = featuresFromPose(pose(shoulders));
  assert.ok(features.length > 10);
  const raised = featuresFromPose(pose({ ...shoulders, rightWrist: [270, 40, 0.9] }));
  assert.notDeepEqual(features, raised);
});

test('eight examples of two different poses can be told apart', () => {
  const rest = featuresFromPose(pose(shoulders));
  const raised = featuresFromPose(pose({ ...shoulders, rightWrist: [270, 20, 0.95] }));
  const movements = [
    { id: 'rest', name: 'Rest' },
    { id: 'arm', name: 'Raise right hand' },
  ];
  const samples = [];
  for (let index = 0; index < MIN_SAMPLES; index += 1) {
    samples.push({ movementId: 'rest', vector: rest });
    samples.push({ movementId: 'arm', vector: raised });
  }
  const learned = buildModel(samples, movements);
  assert.equal(learned.ok, true, learned.errors.join(' '));
  assert.equal(acceptedPose(raised, learned.model, 'strict').id, 'arm');
  assert.equal(acceptedPose(rest, learned.model, 'strict').id, 'rest');
  const ready = createActivity({
    name: 'Seated arm raise',
    movements: movements.map((movement) => (
      movement.id === 'rest' ? { ...movement, notes: [] } : { ...movement, notes: ['C4'] }
    )),
    samples,
  });
  assert.equal(canPlay(ready), true);
  assert.equal(canPlay({ ...ready, samples: [] }), false);
  assert.equal(canPlay({
    ...ready,
    movements: ready.movements.map((movement) => (
      movement.id === 'rest' ? movement : { ...movement, notes: [] }
    )),
  }), false);
});

test('poses that look the same are not treated as two movements', () => {
  const rest = featuresFromPose(pose(shoulders));
  const learned = buildModel([
    ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'rest', vector: rest })),
    ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'arm', vector: rest.slice() })),
  ], [
    { id: 'rest', name: 'Rest' },
    { id: 'arm', name: 'Raise right hand' },
  ]);
  assert.equal(learned.ok, false);
  assert.match(learned.errors[0], /too alike/);
});

test('an activity keeps its actions and sounds, and rest cannot be removed', () => {
  const storage = memoryStorage();
  const store = createActivityStore(storage, { now: () => '2026-11-30T00:00:00.000Z' });
  const created = store.create();
  const named = {
    ...created,
    name: 'Seated arm raise',
    movements: created.movements.map((movement) => (
      movement.id === 'rest' ? movement : { ...movement, name: 'Raise right hand', notes: ['E4'] }
    )),
  };
  store.save(named);
  const again = createActivityStore(storage).list()[0];
  assert.equal(again.name, 'Seated arm raise');
  assert.equal(again.movements[1].name, 'Raise right hand');
  assert.deepEqual(again.movements[1].notes, ['E4']);
  assert.equal(removeMovement(again, 'rest').movements[0].id, 'rest');
  assert.equal(addMovement(again).movements.length, 3);
  assert.deepEqual(activityIssues({ ...again, movements: [again.movements[0]] }), ['Add one movement the participant can do.']);
  assert.deepEqual(setOctave(['C4', 'E4'], 5), ['C5', 'E5']);
  assert.deepEqual(movementNotes(['C4'], 'E', 4), ['C4', 'E4']);
});
