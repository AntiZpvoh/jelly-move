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
  assert.equal(neutralHoldMs, 200);
  assert.equal(activationHoldMs, 150);
  assert.equal(cooldownMs, 300);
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
  step(trigger, time, 'RightArmUp');
  time += activationHoldMs;
  const played = step(trigger, time, 'RightArmUp');
  assert.equal(played.state, 'LOCKED');
  assert.equal(played.emitted.className, 'RightArmUp');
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
  let time = neutralHoldMs;
  arm(trigger, 0);
  time += 40;
  step(trigger, time, 'LeftArmUp');
  time += activationHoldMs;
  const first = step(trigger, time, 'LeftArmUp');
  assert.equal(first.emitted.className, 'LeftArmUp');

  const emitAt = first.emitted.at;
  time = emitAt + 40;
  step(trigger, time, 'Neutral');
  const tooSoon = step(trigger, emitAt + neutralHoldMs, 'Neutral');
  assert.equal(tooSoon.state, 'LOCKED');
  const ready = step(trigger, emitAt + cooldownMs, 'Neutral');
  assert.equal(ready.state, 'ARMED');

  time = emitAt + cooldownMs + 40;
  step(trigger, time, 'LeftArmUp');
  const second = step(trigger, time + activationHoldMs, 'LeftArmUp');
  assert.equal(second.emitted.className, 'LeftArmUp');
});

test('a different movement plays without returning to rest', () => {
  const trigger = machine();
  arm(trigger, 0);
  let time = neutralHoldMs + 40;
  step(trigger, time, 'RightArmUp');
  time += activationHoldMs;
  const first = step(trigger, time, 'RightArmUp');
  assert.equal(first.emitted.className, 'RightArmUp');
  let switched = null;
  while (time < first.emitted.at + cooldownMs + activationHoldMs + 80) {
    time += 40;
    const frame = step(trigger, time, 'LeftArmUp');
    if (frame.emitted) switched = frame;
  }
  assert.equal(switched?.emitted.className, 'LeftArmUp');
  assert.equal(switched.state, 'LOCKED');
  const held = step(trigger, time + 40, 'LeftArmUp');
  assert.equal(held.emitted, null);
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
  step(trigger, time, 'RightArmUp', 0.85);
  const played = step(trigger, time + activationHoldMs, 'RightArmUp', 0.85);
  assert.equal(played.emitted.className, 'RightArmUp');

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
  step(boundary, armedAt + maxFrameGapMs, 'BothArmsUp');
  const chord = step(boundary, armedAt + maxFrameGapMs + activationHoldMs, 'BothArmsUp');
  assert.equal(chord.emitted.className, 'BothArmsUp');

  chord && boundary.reset();
  assert.equal(boundary.state, 'WAIT_NEUTRAL');
  step(boundary, 5000, 'BothArmsUp');
  assert.equal(step(boundary, 5000 + activationHoldMs, 'BothArmsUp').emitted, null);
});

test('brief class flicker while armed does not play', () => {
  const trigger = machine();
  arm(trigger, 0);
  let time = neutralHoldMs;
  for (let index = 0; index < 6; index += 1) {
    time += 100;
    const name = index % 2 === 0 ? 'RightArmUp' : 'LeftArmUp';
    const result = step(trigger, time, name);
    assert.equal(result.emitted, null);
    assert.equal(result.state, 'ARMED');
  }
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

test('a low-confidence frame of the same movement restarts the hold', () => {
  const trigger = machine();
  arm(trigger, 0);
  let time = neutralHoldMs + 40;
  step(trigger, time, 'RightArmUp', 0.9);
  time += 80;
  const dipped = step(trigger, time, 'RightArmUp', 0.8);
  assert.equal(dipped.emitted, null);
  assert.equal(dipped.state, 'ARMED');
  time += 80;
  const tooSoon = step(trigger, time, 'RightArmUp', 0.9);
  assert.equal(tooSoon.emitted, null);
  const played = step(trigger, time + activationHoldMs, 'RightArmUp', 0.9);
  assert.equal(played.emitted.className, 'RightArmUp');
});

test('slow inference does not wipe a pose when the camera itself kept going', () => {
  const trigger = machine();
  arm(trigger, 0);
  const started = step(trigger, 1000, 'RightArmUp', 0.95, true, 20);
  assert.equal(started.state, 'ARMED');
  assert.equal(started.emitted, null);
  const played = step(trigger, 1200, 'RightArmUp', 0.95, true, 20);
  assert.equal(played.emitted.className, 'RightArmUp');
});

test('exact confidence thresholds are accepted', () => {
  const trigger = machine();
  step(trigger, 0, 'Neutral', 0.79);
  assert.equal(step(trigger, neutralHoldMs, 'Neutral', 0.79).state, 'WAIT_NEUTRAL');
  const armed = machine();
  step(armed, 0, 'Neutral', 0.8);
  assert.equal(step(armed, neutralHoldMs, 'Neutral', 0.8).state, 'ARMED');
  const time = neutralHoldMs + 20;
  step(armed, time, 'RightArmUp', 0.85);
  assert.equal(step(armed, time + activationHoldMs, 'RightArmUp', 0.85).emitted.className, 'RightArmUp');
});
