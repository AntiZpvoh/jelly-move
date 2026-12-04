import assert from 'node:assert/strict';
import test from 'node:test';
import { buildModel, portableModel, usableModel } from '@jelly-move/motion-engine';
import { canPlay, createActivity } from '../src/activity.js';

function pose(fill) {
  return Array.from({ length: 52 }, (_, index) => (index % 4 === 3 ? 1 : fill));
}

test('a trained model can be played without the capture list', () => {
  const movements = [
    { id: 'rest', name: 'Rest', notes: [] },
    { id: 'arm', name: 'Raise right hand', notes: ['C4'] },
  ];
  const samples = [];
  for (let index = 0; index < 8; index += 1) {
    samples.push({ movementId: 'rest', vector: pose(0) });
    samples.push({ movementId: 'arm', vector: pose(1) });
  }
  const learned = buildModel(samples, movements);
  assert.equal(learned.ok, true, learned.errors.join(' '));
  const shared = portableModel(learned.model);
  assert.equal(shared.centroids.length, 2);
  assert.equal(JSON.stringify(shared).includes('vector'), false);
  const activity = createActivity({
    name: 'Shared reach',
    movements,
    samples: [],
    model: shared,
  });
  assert.equal(canPlay(activity), true);
  assert.equal(usableModel(activity.model).centroids[1].id, 'arm');
  assert.equal(canPlay({ ...activity, model: null }), false);
});
