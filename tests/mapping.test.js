import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_MAPPING,
  notesFor,
  transposeNote,
} from '../src/mapping.js';

test('default movement notes follow the C major pentatonic map', () => {
  assert.deepEqual(notesFor('RightArmUp'), ['C4']);
  assert.deepEqual(notesFor('LeftArmUp'), ['E4']);
  assert.deepEqual(notesFor('RightLegLift'), ['G4']);
  assert.deepEqual(notesFor('LeftLegLift'), ['A4']);
  assert.deepEqual(notesFor('BothArmsUp'), ['C4', 'E4', 'G4']);
  assert.equal(notesFor('Neutral'), null);
  assert.equal(notesFor('Other'), null);
  assert.equal(notesFor('Unknown'), null);
  assert.equal(notesFor('RightArmUp', { RightArmUp: [] }), null);
});

test('transpose shifts single notes and chords without changing the source map', () => {
  assert.equal(transposeNote('C4', 2), 'D4');
  assert.equal(transposeNote('C4', -1), 'B3');
  assert.equal(transposeNote('Bb4', 1), 'B4');
  assert.deepEqual(notesFor('BothArmsUp', DEFAULT_MAPPING, 2), ['D4', 'F#4', 'A4']);
  assert.deepEqual(DEFAULT_MAPPING.BothArmsUp, ['C4', 'E4', 'G4']);
  assert.throws(() => transposeNote('H4', 1), /无效音符/);
});
