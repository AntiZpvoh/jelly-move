import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activityIssues,
  addMovement,
  canPlay,
  createActivity,
  movementNotes,
  coverSrc,
  usableCover,
  removeMovement,
  setOctave,
} from '../src/activity.js';
import { createActivityStore, memoryStorage } from '../src/activity-store.js';
import {
  ACCEPTANCE,
  DISTANCE_FLOOR,
  acceptedPose,
  buildModel,
  classifyPose,
  featuresFromPose,
  MIN_SAMPLES,
  poseDistance,
  refineModel,
} from '../src/body-model.js';

function pose(points) {
  const world = {};
  for (const [part, value] of Object.entries(points)) {
    world[part] = { x: value[0], y: value[1], z: value[2] ?? 0, visibility: value[3] ?? value[2] };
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

test('a pose becomes comparable, and a missing person does not', () => {
  assert.equal(featuresFromPose(null), null);
  assert.equal(featuresFromPose(pose({ nose: [0, -0.5, 0, 0.9] })), null);
  assert.equal(featuresFromPose(pose({
    ...shoulders,
    leftShoulder: [-0.18, -0.4, 0, 0.2],
  })), null);
  const features = featuresFromPose(pose(shoulders));
  assert.equal(features.length, 52);
  const raised = featuresFromPose(pose({ ...shoulders, rightWrist: [0.32, -0.75, 0, 0.95] }));
  assert.notDeepEqual(features, raised);
});

test('learning does not crash when the legs are out of frame', () => {
  const seated = { ...shoulders };
  for (const part of ['leftHip', 'rightHip', 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle']) {
    seated[part] = [0, 0, 0, 0.1];
  }
  const rest = featuresFromPose(pose(seated));
  const raised = featuresFromPose(pose({ ...seated, rightWrist: [0.32, -0.75, 0, 0.95] }));
  const learned = buildModel([
    ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'rest', vector: rest })),
    ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'arm', vector: raised })),
  ], [
    { id: 'rest', name: 'Rest' },
    { id: 'arm', name: 'Raise right hand' },
  ]);
  assert.equal(learned.ok, true, learned.errors.join(' '));
  assert.equal(acceptedPose(raised, learned.model, 'normal').id, 'arm');
});

test('learning does not crash when only the head and shoulders are visible', () => {
  const sparse = {};
  for (const [part, value] of Object.entries(shoulders)) {
    const keep = part === 'nose' || part.endsWith('Shoulder');
    sparse[part] = keep ? value : [0, 0, 0, 0.1];
  }
  const rest = featuresFromPose(pose(sparse));
  const same = featuresFromPose(pose(sparse));
  const learned = buildModel([
    ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'rest', vector: rest })),
    ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'arm', vector: same })),
  ], [
    { id: 'rest', name: 'Rest' },
    { id: 'arm', name: 'Raise right hand' },
  ]);
  assert.equal(learned.ok, false);
  assert.match(learned.errors[0], /too alike|enough of the body/);
});

test('a hidden wrist counts as missing, not as a wrist at the hip', () => {
  const full = featuresFromPose(pose(shoulders));
  const hidden = featuresFromPose(pose({ ...shoulders, rightWrist: [0, 0, 0, 0.1] }));
  const atOrigin = featuresFromPose(pose({ ...shoulders, rightWrist: [0, 0, 0, 0.9] }));
  const raised = featuresFromPose(pose({ ...shoulders, rightWrist: [0.32, -0.75, 0, 0.95] }));
  assert.equal(poseDistance(full, hidden), 1);
  assert.notEqual(poseDistance(full, hidden), poseDistance(full, atOrigin));
  assert.ok(poseDistance(full, raised) > poseDistance(full, hidden));
});

test('raising opposite hands still counts as two movements', () => {
  const shared = { ...shoulders };
  const leftUp = featuresFromPose(pose({
    ...shared,
    leftWrist: [-0.4, -0.8, 0, 0.95],
    rightWrist: [0.32, 0.05, 0, 0.1],
  }));
  const rightUp = featuresFromPose(pose({
    ...shared,
    leftWrist: [-0.32, 0.05, 0, 0.1],
    rightWrist: [0.4, -0.8, 0, 0.95],
  }));
  const learned = buildModel([
    ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'left', vector: leftUp })),
    ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'right', vector: rightUp })),
  ], [
    { id: 'left', name: 'left' },
    { id: 'right', name: 'right' },
  ]);
  assert.equal(learned.ok, true, learned.errors.join(' '));
  assert.equal(acceptedPose(leftUp, learned.model, 'strict').id, 'left');
  assert.equal(acceptedPose(rightUp, learned.model, 'strict').id, 'right');
});

function mixPose(left, right, towardRight) {
  const mixed = [];
  for (let index = 0; index < left.length; index += 4) {
    const mask = left[index + 3] === 1 && right[index + 3] === 1 ? 1 : 0;
    if (!mask) {
      mixed.push(0, 0, 0, 0);
      continue;
    }
    mixed.push(
      left[index] * (1 - towardRight) + right[index] * towardRight,
      left[index + 1] * (1 - towardRight) + right[index + 1] * towardRight,
      left[index + 2] * (1 - towardRight) + right[index + 2] * towardRight,
      1,
    );
  }
  return mixed;
}

test('a modest lead over the next pose still plays', () => {
  assert.deepEqual(ACCEPTANCE, { loose: 0.05, normal: 0.1, strict: 0.2 });
  const rest = featuresFromPose(pose(shoulders));
  const raised = featuresFromPose(pose({ ...shoulders, rightWrist: [0.32, -0.8, 0, 0.95] }));
  const model = {
    maxDistance: 5,
    centroids: [
      { id: 'rest', mean: rest },
      { id: 'arm', mean: raised },
    ],
  };
  const nearer = mixPose(rest, raised, 0.55);
  const lead = classifyPose(nearer, model);
  assert.equal(lead.id, 'arm');
  assert.ok(lead.confidence < 0.35);
  assert.ok(lead.confidence >= ACCEPTANCE.normal);
  assert.equal(acceptedPose(nearer, model, 'normal').id, 'arm');
  assert.equal(acceptedPose(nearer, model, 'strict').id, null);

  const tie = mixPose(rest, raised, 0.51);
  const barely = classifyPose(tie, model);
  assert.equal(barely.id, 'arm');
  assert.ok(barely.confidence < ACCEPTANCE.normal);
  assert.equal(acceptedPose(tie, model, 'normal').id, null);
  assert.equal(acceptedPose(tie, model, 'loose').id, null);
});

test('a small change of a taught pose still matches, and the other pose does not', () => {
  const rest = featuresFromPose(pose(shoulders));
  const raised = featuresFromPose(pose({ ...shoulders, rightWrist: [0.32, -0.75, 0, 0.95] }));
  const learned = buildModel([
    ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'rest', vector: rest })),
    ...Array.from({ length: MIN_SAMPLES }, () => ({ movementId: 'arm', vector: raised })),
  ], [
    { id: 'rest', name: 'Rest' },
    { id: 'arm', name: 'Raise right hand' },
  ]);
  assert.equal(learned.ok, true, learned.errors.join(' '));
  assert.equal(learned.model.maxDistance, DISTANCE_FLOOR);
  const nudged = featuresFromPose(pose({ ...shoulders, rightWrist: [0.36, -0.7, 0.02, 0.95] }));
  assert.equal(acceptedPose(nudged, learned.model, 'normal').id, 'arm');
  assert.equal(acceptedPose(rest, learned.model, 'strict').id, 'rest');
});

test('eight examples of two different poses can be told apart', () => {
  const rest = featuresFromPose(pose(shoulders));
  const raised = featuresFromPose(pose({ ...shoulders, rightWrist: [0.32, -0.8, 0, 0.95] }));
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

test('an older activity keeps its name and notes and drops outdated samples', () => {
  const storage = memoryStorage();
  storage.setItem('jelly-move.activities.v1', JSON.stringify({
    activities: [{
      id: 'old',
      name: 'Raise your hand',
      movements: [
        { id: 'rest', name: 'Rest', notes: [] },
        { id: 'arm', name: 'Raise right hand', notes: ['C4'] },
      ],
      samples: [{ movementId: 'arm', vector: [1, 2, 3] }],
      strictness: 'loose',
      volumeDb: -18,
      updatedAt: '2026-11-30T00:00:00.000Z',
    }],
  }));
  storage.setItem('jelly-move.activities.v2', JSON.stringify({
    activities: [{
      id: 'kept',
      name: 'Already new',
      movements: [{ id: 'rest', name: 'Rest', notes: [] }],
      samples: [],
      strictness: 'normal',
      updatedAt: '2026-11-30T01:00:00.000Z',
    }],
  }));
  const kept = createActivityStore(storage).list();
  assert.equal(kept.length, 1);
  assert.equal(kept[0].name, 'Already new');

  const fresh = memoryStorage();
  fresh.setItem('jelly-move.activities.v1', storage.getItem('jelly-move.activities.v1'));
  const migrated = createActivityStore(fresh).list()[0];
  assert.equal(migrated.name, 'Raise your hand');
  assert.deepEqual(migrated.movements[1].notes, ['C4']);
  assert.equal(migrated.strictness, 'loose');
  assert.deepEqual(migrated.samples, []);
  assert.match(fresh.getItem('jelly-move.activities.v2'), /Raise your hand/);
});

function filled(x, y = 0) {
  const vector = [];
  for (let part = 0; part < 13; part += 1) vector.push(x, y, 0, 1);
  return vector;
}

test('extra captures move a shared pose and stay distinguishable', () => {
  const rest = filled(0);
  const raised = filled(0, 1);
  const prior = {
    maxDistance: 2,
    centroids: [
      { id: 'rest', mean: rest },
      { id: 'arm', mean: raised },
    ],
  };
  const movements = [
    { id: 'rest', name: 'Rest' },
    { id: 'arm', name: 'Raise right hand' },
  ];
  const kept = refineModel(prior, [], movements);
  assert.equal(kept.ok, true);
  assert.equal(kept.model.maxDistance, 2);
  assert.equal(kept.model.centroids[1].mean[1], 1);

  const shifted = filled(0, 0.91);
  const refined = refineModel(prior, [{ movementId: 'arm', vector: shifted }], movements);
  assert.equal(refined.ok, true, refined.errors.join(' '));
  assert.ok(Math.abs(refined.model.centroids[1].mean[1] - ((8 + 0.91) / 9)) < 1e-9);
  assert.equal(refined.model.centroids[0].mean[1], 0);
  assert.equal(refined.model.maxDistance, 2);
  assert.equal(acceptedPose(raised, refined.model, 'normal').id, 'arm');

  const alike = refineModel(prior, Array.from({ length: 8 }, () => ({
    movementId: 'arm',
    vector: rest,
  })), movements);
  assert.equal(alike.ok, false);
  assert.match(alike.errors[0], /too alike/);

  const partial = refineModel(prior, Array.from({ length: 7 }, () => ({
    movementId: 'wave',
    vector: filled(1, 0),
  })), [
    ...movements,
    { id: 'wave', name: 'Wave' },
  ]);
  assert.equal(partial.ok, true, partial.errors.join(' '));
  assert.deepEqual(partial.model.centroids.map((centroid) => centroid.id), ['rest', 'arm']);

  const joined = refineModel(prior, Array.from({ length: 8 }, () => ({
    movementId: 'wave',
    vector: filled(1, 0),
  })), [
    ...movements,
    { id: 'wave', name: 'Wave' },
  ]);
  assert.equal(joined.ok, true, joined.errors.join(' '));
  assert.deepEqual(joined.model.centroids.map((centroid) => centroid.id), ['rest', 'arm', 'wave']);
});

test('a saved copy keeps its shared pose on this device', () => {
  const rest = filled(0);
  const raised = filled(0, 1);
  const prior = {
    maxDistance: 1,
    centroids: [
      { id: 'rest', mean: rest },
      { id: 'arm', mean: raised },
    ],
  };
  const storage = memoryStorage();
  const store = createActivityStore(storage);
  const created = store.create();
  const saved = store.save({
    ...created,
    name: 'Copy',
    movements: [
      { id: 'rest', name: 'Rest', notes: [] },
      { id: 'arm', name: 'Reach', notes: ['C4'] },
    ],
    model: prior,
    priorModel: prior,
  });
  assert.equal(saved.priorModel.centroids[1].mean[1], 1);
  assert.equal(store.list()[0].priorModel.maxDistance, 1);
  assert.notEqual(saved.priorModel, saved.model);
});

test('a cover picture stays on the device activity and a link or oversized picture is dropped', () => {
  const picture = `data:image/jpeg;base64,${'a'.repeat(80)}`;
  const storage = memoryStorage();
  const store = createActivityStore(storage);
  const created = store.create();
  store.save({ ...created, name: 'Reach', cover: picture });
  assert.equal(store.list()[0].cover, picture);
  store.save({ ...store.list()[0], cover: 'https://example.com/cover.jpg' });
  assert.equal(store.list()[0].cover, '');
  assert.equal(usableCover(`${picture}${'a'.repeat(48000)}`), '');
  const path = '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.webp';
  assert.equal(
    coverSrc(path, 'https://project.supabase.co'),
    `https://project.supabase.co/storage/v1/object/public/covers/${path}`,
  );
  assert.equal(coverSrc('https://example.com/cover.jpg', 'https://project.supabase.co'), '');
  assert.equal(coverSrc(path, 'http://example.com'), '');
  assert.equal(
    coverSrc(path, 'http://127.0.0.1:54321'),
    `http://127.0.0.1:54321/storage/v1/object/public/covers/${path}`,
  );
});
