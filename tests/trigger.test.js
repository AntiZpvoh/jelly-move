import assert from 'node:assert/strict';
import test from 'node:test';
import { triggerConfig } from '../src/config.js';
import { DEFAULT_MAPPING } from '../src/mapping.js';
import { createTrigger } from '../src/trigger.js';

const { neutralHoldMs, activationHoldMs, cooldownMs, maxFrameGapMs } = triggerConfig;

function machine(mapping = DEFAULT_MAPPING) {
  return createTrigger(triggerConfig, mapping);
}

function step(trigger, time, className, probability = 0.95, trackingOk = true, gapMs) {
  const predictions = className ? [{ className, probability }] : [];
  return trigger.processFrame(predictions, trackingOk, time, gapMs);
}

function arm(trigger, time = 0) {
  step(trigger, time, 'Neutral');
  return step(trigger, time + neutralHoldMs, 'Neutral');
}

test('trigger timings match the design initial values', () => {
  assert.equal(triggerConfig.activationConfidence, 0.85);
  assert.equal(triggerConfig.neutralConfidence, 0.8);
  assert.equal(neutralHoldMs, 0);
  assert.equal(activationHoldMs, 0);
  assert.equal(cooldownMs, 0);
  assert.equal(maxFrameGapMs, 250);
});

test('an arm that is already raised does not play', () => {
  const trigger = machine();
  let time = 0;
  for (let index = 0; index < 8; index += 1) {
    const result = step(trigger, time, 'RightArmUp');
    assert.equal(result.emitted, null);
    time += 200;
  }
  assert.equal(trigger.state, 'WAIT_NEUTRAL');
});

test('neutral then one movement plays once, and holding it stays silent', () => {
  const trigger = machine();
  let time = 0;
  assert.equal(arm(trigger, time).state, 'ARMED');
  time = neutralHoldMs + 40;
  const played = step(trigger, time, 'RightArmUp');
  assert.equal(played.state, 'LOCKED');
  assert.equal(played.emitted.className, 'RightArmUp');
  assert.equal(played.emitted.at, time);
  const emittedAt = played.emitted.at;

  for (let index = 0; index < 25; index += 1) {
    time += 200;
    const held = step(trigger, time, 'RightArmUp');
    assert.equal(held.emitted, null);
    assert.equal(held.state, 'LOCKED');
  }
  assert.ok(time - emittedAt >= 5000);
});

test('returning to neutral allows the same movement to play again', () => {
  const trigger = machine();
  arm(trigger, 0);
  const first = step(trigger, 40, 'LeftArmUp');
  assert.equal(first.emitted.className, 'LeftArmUp');
  assert.equal(first.emitted.at, 40);

  const rest = step(trigger, 70, 'Neutral');
  assert.equal(rest.state, 'ARMED');
  const second = step(trigger, 100, 'LeftArmUp');
  assert.equal(second.emitted.className, 'LeftArmUp');
  assert.equal(second.emitted.at, 100);
});

test('a different movement plays without returning to rest', () => {
  const trigger = machine();
  arm(trigger, 0);
  const first = step(trigger, 40, 'RightArmUp');
  assert.equal(first.emitted.className, 'RightArmUp');
  assert.equal(first.emitted.at, 40);
  const switched = step(trigger, 56, 'LeftArmUp');
  assert.equal(switched.emitted.className, 'LeftArmUp');
  assert.equal(switched.emitted.at, 56);
  assert.equal(switched.state, 'LOCKED');
  const held = step(trigger, 72, 'LeftArmUp');
  assert.equal(held.emitted, null);
});

test('quick movement changes play when each one is recognized', () => {
  const trigger = machine();
  arm(trigger, 0);
  const names = ['RightArmUp', 'LeftArmUp', 'BothArmsUp'];
  let time = 40;
  const playedAt = [];
  for (const name of names) {
    const frame = step(trigger, time, name);
    assert.equal(frame.emitted?.className, name);
    assert.equal(frame.emitted.at, time);
    playedAt.push(frame.emitted.at);
    time += 16;
  }
  assert.equal(playedAt[1] - playedAt[0], 16);
  assert.equal(playedAt[2] - playedAt[1], 16);
});

test('low confidence, Other, and lost tracking do not play or re-arm', () => {
  const trigger = machine();
  arm(trigger, 0);
  let time = neutralHoldMs;
  for (let index = 0; index < 5; index += 1) {
    time += 100;
    const low = step(trigger, time, 'RightArmUp', 0.849);
    assert.equal(low.emitted, null);
    assert.equal(low.state, 'ARMED');
  }
  for (let index = 0; index < 4; index += 1) {
    time += 100;
    const other = step(trigger, time, 'Other', 0.99);
    assert.equal(other.emitted, null);
    assert.equal(other.state, 'ARMED');
  }

  time += 40;
  const played = step(trigger, time, 'RightArmUp', 0.85);
  assert.equal(played.emitted.className, 'RightArmUp');
  assert.equal(played.emitted.at, time);

  const lost = step(trigger, played.emitted.at + 40, 'LeftArmUp', 0.99, false);
  assert.equal(lost.state, 'WAIT_NEUTRAL');
  assert.equal(lost.emitted, null);
  let recovered = played.emitted.at + 80;
  step(trigger, recovered, 'LeftArmUp');
  const stillSilent = step(trigger, recovered + activationHoldMs, 'LeftArmUp');
  assert.equal(stillSilent.emitted, null);
  assert.equal(stillSilent.state, 'WAIT_NEUTRAL');
});

test('a frame gap or reset requires neutral before the next note', () => {
  const trigger = machine();
  const armedAt = neutralHoldMs;
  arm(trigger, 0);
  const gapped = step(trigger, armedAt + maxFrameGapMs + 1, 'BothArmsUp');
  assert.equal(gapped.state, 'WAIT_NEUTRAL');
  assert.equal(gapped.emitted, null);

  const boundary = machine();
  arm(boundary, 0);
  const chord = step(boundary, armedAt + maxFrameGapMs, 'BothArmsUp');
  assert.equal(chord.emitted.className, 'BothArmsUp');
  assert.equal(chord.emitted.at, armedAt + maxFrameGapMs);

  chord && boundary.reset();
  assert.equal(boundary.state, 'WAIT_NEUTRAL');
  step(boundary, 5000, 'BothArmsUp');
  assert.equal(step(boundary, 5000 + activationHoldMs, 'BothArmsUp').emitted, null);
});

test('a confident movement plays on the frame it appears', () => {
  const trigger = machine();
  arm(trigger, 0);
  const played = step(trigger, 30, 'RightArmUp');
  assert.equal(played.emitted.className, 'RightArmUp');
  assert.equal(played.emitted.at, 30);
  const next = step(trigger, 46, 'LeftArmUp');
  assert.equal(next.emitted.className, 'LeftArmUp');
  assert.equal(next.emitted.at, 46);
});

test('a raised arm before neutral stays silent and says to lower the hand', () => {
  const trigger = machine();
  step(trigger, 0, 'RightArmUp', 0.95);
  const held = step(trigger, activationHoldMs, 'RightArmUp', 0.95);
  assert.equal(held.emitted, null);
  assert.equal(held.state, 'WAIT_NEUTRAL');
  assert.equal(held.blocked, 'need-neutral');
  assert.equal(held.seen, 'RightArmUp');
});

test('a weak frame does not play or replace the movement', () => {
  const trigger = machine();
  arm(trigger, 0);
  const played = step(trigger, 40, 'RightArmUp', 0.9);
  assert.equal(played.emitted.at, 40);
  const dipped = step(trigger, 70, 'LeftArmUp', 0.8);
  assert.equal(dipped.emitted, null);
  assert.equal(dipped.state, 'LOCKED');
  const next = step(trigger, 100, 'LeftArmUp', 0.9);
  assert.equal(next.emitted.className, 'LeftArmUp');
  assert.equal(next.emitted.at, 100);
});

test('slow inference does not wipe a pose when the camera itself kept going', () => {
  const trigger = machine();
  arm(trigger, 0);
  const played = step(trigger, 1000, 'RightArmUp', 0.95, true, 20);
  assert.equal(played.state, 'LOCKED');
  assert.equal(played.emitted.className, 'RightArmUp');
  assert.equal(played.emitted.at, 1000);
});

test('exact confidence thresholds are accepted', () => {
  const trigger = machine();
  step(trigger, 0, 'Neutral', 0.79);
  assert.equal(step(trigger, neutralHoldMs, 'Neutral', 0.79).state, 'WAIT_NEUTRAL');
  const armed = machine();
  step(armed, 0, 'Neutral', 0.8);
  assert.equal(step(armed, neutralHoldMs, 'Neutral', 0.8).state, 'ARMED');
  const time = neutralHoldMs + 20;
  const played = step(armed, time, 'RightArmUp', 0.85);
  assert.equal(played.emitted.className, 'RightArmUp');
  assert.equal(played.emitted.at, time);
});
