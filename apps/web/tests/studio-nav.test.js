import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivity, renameMovement } from '../../../src/activity.js';
import { tryView } from '../src/frame-status.js';
import { PATH } from '../src/paths.js';
import { forwardBlock } from '../src/studio-nav.js';

test('forward steps require a name before movements and names before the camera', () => {
  const empty = createActivity({ name: '' });
  assert.deepEqual(forwardBlock(empty, 'name', 'movements'), {
    step: 'name',
    message: 'Give this activity a name.',
  });
  const unnamed = createActivity({ name: 'Reach' });
  assert.equal(forwardBlock(unnamed, 'name', 'movements'), null);
  assert.equal(forwardBlock(unnamed, 'movements', 'camera').step, 'movements');
  const named = renameMovement(unnamed, unnamed.movements[1].id, 'Reach');
  assert.equal(forwardBlock(named, 'movements', 'camera'), null);
  assert.equal(forwardBlock(named, 'sound', 'movements'), null);
  assert.equal(forwardBlock(named, 'try', 'done'), null);
});

test('a played try names the movement and a muted try does not', () => {
  const played = tryView({
    vector: [1],
    outcome: { emitted: { className: 'm' }, state: 'LOCKED', blocked: null },
    name: 'Reach',
    notes: ['C4'],
    decision: { count: true, cue: 'Great! Music played.', tone: 'ready' },
  });
  assert.equal(played.text, '“Reach” played C4');
  const muted = tryView({
    vector: [1],
    outcome: { emitted: { className: 'm' }, state: 'LOCKED', blocked: null },
    name: 'Reach',
    notes: ['C4'],
    decision: { count: false, cue: 'Muted.', tone: 'wait' },
  });
  assert.equal(muted.text, 'Muted.');
});

test('routes keep library, studio, play, and the earlier page', () => {
  assert.equal(PATH.library, '/library');
  assert.equal(PATH.explore, '/explore');
  assert.equal(PATH.auth, '/auth');
  assert.equal(PATH.studioNew, '/studio/new');
  assert.equal(PATH.studio('abc', 'camera'), '/studio/abc/camera');
  assert.equal(PATH.play('abc'), '/local/play/abc');
  assert.equal(PATH.publish('abc'), '/publish/abc');
  assert.equal(PATH.activity('abc'), '/explore/abc');
  assert.equal(PATH.activityVersion('abc', 'ver'), '/explore/abc/version/ver');
  assert.equal(PATH.legacy, '/legacy.html');
});
