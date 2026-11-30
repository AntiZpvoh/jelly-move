import assert from 'node:assert/strict';
import test from 'node:test';
import { createAudioEngine } from '../src/audio.js';
import { musicConfig } from '../src/config.js';

function fakeTone() {
  const calls = [];
  class PolySynth {
    constructor(voice, options) {
      this.voice = voice;
      this.options = options;
      this.volume = { value: 0 };
      calls.push({ type: 'create', options });
    }

    toDestination() {
      return this;
    }

    triggerAttackRelease(notes, duration, time, velocity) {
      calls.push({
        type: 'play',
        notes: [...notes],
        duration,
        time,
        velocity,
        volume: this.volume.value,
      });
    }

    releaseAll() {
      calls.push({ type: 'release' });
    }

    dispose() {
      calls.push({ type: 'dispose' });
    }
  }

  return {
    calls,
    tone: {
      Synth: class Synth {},
      PolySynth,
      start: async () => {},
      now: () => 4,
    },
  };
}

test('music defaults stay at the design levels', () => {
  assert.equal(musicConfig.volumeDb, -18);
  assert.equal(musicConfig.durationSeconds, 0.35);
  assert.equal(musicConfig.velocity, 0.55);
});

test('playback uses one soft synth, and mute or dispose makes no new note', async () => {
  const { calls, tone } = fakeTone();
  const engine = createAudioEngine(musicConfig, tone);
  assert.deepEqual(engine.play(['C4'], musicConfig), { played: false, reason: 'unready' });

  await engine.unlock();
  await engine.unlock();
  assert.equal(calls.filter((call) => call.type === 'create').length, 1);
    assert.equal(calls[0].options.oscillator.type, 'triangle');

  const played = engine.play(['C4', 'E4'], {
    duration: musicConfig.durationSeconds,
    velocity: musicConfig.velocity,
  });
  assert.deepEqual(played, { played: true, reason: 'played' });
  assert.deepEqual(calls.at(-1), {
    type: 'play',
    notes: ['C4', 'E4'],
    duration: 0.35,
    time: 4,
    velocity: 0.55,
    volume: -18,
  });

  engine.setMuted(true);
  assert.equal(engine.play(['G4'], musicConfig).reason, 'muted');
  assert.equal(calls.filter((call) => call.type === 'play').length, 1);
  assert.equal(calls.at(-1).type, 'release');

  engine.setMuted(false);
  engine.setVolume(-24);
  engine.play(['A4'], { duration: 0.35, velocity: 0.55 });
  assert.equal(calls.at(-1).volume, -24);

  engine.dispose();
  assert.equal(engine.play(['C4'], musicConfig).reason, 'unready');
  assert.equal(calls.at(-2).type, 'release');
  assert.equal(calls.at(-1).type, 'dispose');
});
