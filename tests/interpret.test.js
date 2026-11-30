import assert from 'node:assert/strict';
import test from 'node:test';
import { previewOptions } from '../src/config.js';
import {
  assessTracking,
  bestPrediction,
  compareLabels,
  interpretFrame,
  judgeSample,
  orderedClassNames,
  summarizeSamples,
} from '../src/interpret.js';

function point(part, score) {
  return { part, score, position: { x: 0, y: 0 } };
}

function pose(scores) {
  return {
    keypoints: Object.entries(scores).map(([part, score]) => point(part, score)),
  };
}

const visible = {
  nose: 0.9,
  leftShoulder: 0.9,
  rightShoulder: 0.9,
  leftElbow: 0.8,
  rightElbow: 0.2,
  leftWrist: 0.2,
  rightWrist: 0.2,
};

test('preview options keep the design thresholds', () => {
  assert.deepEqual(previewOptions.parts.includes('leftWrist'), true);
  assert.equal(previewOptions.neutralClass, 'Neutral');
  assert.equal(previewOptions.neutralConfidence, 0.8);
  assert.equal(previewOptions.activationConfidence, 0.85);
  assert.equal(previewOptions.keypointScore, 0.5);
  assert.equal(previewOptions.minReliableParts, 3);
});

test('best prediction keeps the earlier class on a tie', () => {
  assert.equal(bestPrediction([]), null);
  assert.equal(bestPrediction(null), null);
  const best = bestPrediction([
    { className: 'Neutral', probability: 0.4 },
    { className: 'RightArmUp', probability: 0.4 },
  ]);
  assert.equal(best.className, 'Neutral');
});

test('tracking rejects a missing person and weak keypoints', () => {
  assert.equal(assessTracking(null, previewOptions).reason, 'no-person');
  assert.equal(assessTracking({ keypoints: [] }, previewOptions).reason, 'no-person');
  const weak = assessTracking(pose({
    nose: 0.2,
    leftShoulder: 0.2,
    rightShoulder: 0.2,
    leftElbow: 0.9,
  }), previewOptions);
  assert.equal(weak.ok, false);
  assert.equal(weak.reason, 'low-keypoints');
  assert.equal(weak.reliableParts, 1);
});

test('tracking accepts four reliable upper-body points', () => {
  const result = assessTracking(pose(visible), previewOptions);
  assert.equal(result.ok, true);
  assert.equal(result.reliableParts, 4);
  assert.ok(result.meanScore > 0.5);
});

test('tracking still accepts a torso when the raised hand leaves the frame', () => {
  const result = assessTracking(pose({
    nose: 0.9,
    leftShoulder: 0.8,
    rightShoulder: 0.8,
    leftElbow: 0.2,
    rightElbow: 0.2,
    leftWrist: 0.1,
    rightWrist: 0.1,
  }), previewOptions);
  assert.equal(result.ok, true);
  assert.equal(result.reliableParts, 3);
});

test('a confident movement is accepted once and a weak one is not', () => {
  const poseFrame = pose(visible);
  const accepted = interpretFrame({
    pose: poseFrame,
    predictions: [
      { className: 'Neutral', probability: 0.1 },
      { className: 'RightArmUp', probability: 0.85 },
    ],
  }, previewOptions);
  assert.equal(accepted.status, 'classified');
  assert.equal(accepted.accepted, 'RightArmUp');

  const low = interpretFrame({
    pose: poseFrame,
    predictions: [{ className: 'RightArmUp', probability: 0.849 }],
  }, previewOptions);
  assert.equal(low.status, 'low-confidence');
  assert.equal(low.accepted, null);
});

test('neutral uses its own threshold and a missing body is never accepted', () => {
  const poseFrame = pose(visible);
  const neutral = interpretFrame({
    pose: poseFrame,
    predictions: [{ className: 'Neutral', probability: 0.8 }],
  }, previewOptions);
  assert.equal(neutral.accepted, 'Neutral');

  const almost = interpretFrame({
    pose: poseFrame,
    predictions: [{ className: 'Neutral', probability: 0.79 }],
  }, previewOptions);
  assert.equal(almost.status, 'low-confidence');

  const lost = interpretFrame({
    pose: null,
    predictions: [{ className: 'LeftArmUp', probability: 0.99 }],
  }, previewOptions);
  assert.equal(lost.status, 'no-person');
  assert.equal(lost.accepted, null);
  assert.equal(lost.best.className, 'LeftArmUp');
});

test('label comparison and sample summary describe separable classes', () => {
  const report = compareLabels(['Neutral', 'RightArmUp', 'Other'], ['Neutral', 'RightArmUp', 'LeftArmUp']);
  assert.deepEqual(report.missing, ['LeftArmUp']);
  assert.deepEqual(report.extra, ['Other']);
  assert.equal(report.complete, false);
  assert.deepEqual(
    orderedClassNames(['Other', 'Neutral'], ['Neutral', 'RightArmUp', 'LeftArmUp']),
    ['Neutral', 'RightArmUp', 'LeftArmUp', 'Other'],
  );

  const matched = judgeSample('LeftArmUp', {
    status: 'classified',
    accepted: 'LeftArmUp',
    best: { className: 'LeftArmUp', probability: 0.91 },
    tracking: { ok: true },
  });
  const held = judgeSample('LeftArmUp', {
    status: 'low-confidence',
    accepted: null,
    best: { className: 'LeftArmUp', probability: 0.7 },
    tracking: { ok: true },
  });
  const summary = summarizeSamples([matched, held], ['LeftArmUp']);
  assert.deepEqual(summary, [{ className: 'LeftArmUp', total: 2, correct: 1 }]);
});
