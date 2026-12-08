import assert from 'node:assert/strict';
import test from 'node:test';
import { createAudioEngine } from '../src/audio.js';
import { musicConfig } from '../src/config.js';

function fakeTone() {
  const calls = [];
  const queued = [];
  class PluckSynth {
    constructor(options) {
      this.options = options;
      this.volume = { value: 0 };
      calls.push({ type: 'create', options });
    }

    toDestination() {
      return this;
    }

    triggerAttack(note, time) {
      calls.push({ type: 'pluck', note, time, volume: this.volume.value });
    }

    dispose() {
      calls.push({ type: 'dispose' });
    }
  }

  return {
    calls,
    queued,
    tone: {
      PluckSynth,
      start: async () => {},
      now: () => 4,
      scheduleOnce(when, fn) {
        const id = queued.length;
        queued.push({ id, when, fn });
        return id;
      },
      clear(id) {
        queued[id] = null;
      },
    },
  };
}

test('music defaults stay at the design levels', () => {
  assert.equal(musicConfig.volumeDb, -18);
  assert.equal(musicConfig.durationSeconds, 0.35);
  assert.equal(musicConfig.velocity, 0.55);
});

test('one note is a pluck and several notes are an arpeggio', async () => {
  const { calls, queued, tone } = fakeTone();
  const engine = createAudioEngine(musicConfig, tone);
  assert.deepEqual(engine.play(['C4']), { played: false, reason: 'unready' });

  await engine.unlock();
  await engine.unlock();
  assert.equal(calls.filter((call) => call.type === 'create').length, 6);
  assert.equal(calls[0].options.resonance, 0.99);

  assert.deepEqual(engine.play(['C4']), { played: true, reason: 'played' });
  assert.deepEqual(calls.at(-1), { type: 'pluck', note: 'C4', time: 4, volume: -18 });

  engine.play(['C4', 'E4', 'G4']);
  assert.deepEqual(calls.at(-1), { type: 'pluck', note: 'C4', time: 4, volume: -18 });
  assert.deepEqual(queued.map((item) => item.when), [4.15, 4.3]);
  queued[0].fn(4.15);
  queued[1].fn(4.3);
  assert.deepEqual(calls.filter((call) => call.type === 'pluck').slice(-3), [
    { type: 'pluck', note: 'C4', time: 4, volume: -18 },
    { type: 'pluck', note: 'E4', time: 4.15, volume: -18 },
    { type: 'pluck', note: 'G4', time: 4.3, volume: -18 },
  ]);

  engine.setMuted(true);
  assert.equal(engine.play(['A4']).reason, 'muted');
  queued[0]?.fn?.(4.15);
  assert.equal(calls.filter((call) => call.type === 'pluck').length, 4);

  engine.setMuted(false);
  engine.setVolume(-24);
  engine.play(['A4']);
  assert.equal(calls.at(-1).note, 'A4');
  assert.equal(calls.at(-1).volume, -24);

  engine.dispose();
  assert.equal(engine.play(['C4']).reason, 'unready');
  assert.equal(calls.at(-1).type, 'dispose');
});

test('a note starts at the current audio time', async () => {
  const { calls, tone } = fakeTone();
  const context = { lookAhead: 0.1, state: 'running' };
  tone.now = () => 4.1;
  tone.immediate = () => 4;
  tone.getContext = () => context;
  const engine = createAudioEngine(musicConfig, tone);
  await engine.unlock();
  assert.equal(context.lookAhead, 0);
  engine.play(['C4']);
  assert.equal(calls.at(-1).time, 4);
  engine.play(['C4', 'E4'], { style: 'strum', intervalMs: 30 });
  assert.equal(calls.at(-1).time, 4);
});

test('stopping cancels an arpeggio that has not finished', async () => {
  const { calls, queued, tone } = fakeTone();
  const engine = createAudioEngine(musicConfig, tone);
  await engine.unlock();
  engine.play(['C4', 'E4']);
  engine.stopAll();
  queued.forEach((item) => item?.fn(item.when));
  assert.deepEqual(calls.filter((call) => call.type === 'pluck').map((call) => call.note), ['C4']);
  engine.play(['G4']);
  assert.equal(calls.at(-1).note, 'G4');
});

test('a steel guitar plays the loaded recording and waits while it loads', async () => {
  const { calls, tone } = fakeTone();
  let loaded;
  class Sampler {
    constructor(options) {
      this.volume = { value: 0 };
      calls.push({ type: 'sampler', baseUrl: options.baseUrl });
      loaded = () => options.onload();
    }

    toDestination() {
      return this;
    }

    triggerAttack(note, time, velocity) {
      calls.push({ type: 'sample', note, time, velocity, volume: this.volume.value });
    }

    releaseAll() {
      calls.push({ type: 'release-samples' });
    }

    dispose() {
      calls.push({ type: 'dispose-sampler' });
    }
  }
  tone.Sampler = Sampler;
  const engine = createAudioEngine(musicConfig, tone);
  await engine.unlock();
  assert.deepEqual(
    engine.play(['C4'], { instrumentId: 'guitar-acoustic' }),
    { played: false, reason: 'loading' },
  );
  const ready = engine.prepare('guitar-acoustic');
  loaded();
  await ready;
  engine.play(['E4'], { instrumentId: 'guitar-acoustic', velocity: 0.55 });
  assert.equal(calls.find((call) => call.type === 'sampler').baseUrl, '/samples/guitar-acoustic/');
  assert.deepEqual(calls.at(-1), { type: 'sample', note: 'E4', time: 4, velocity: 0.55, volume: -18 });
  engine.stopAll();
  assert.equal(calls.at(-1).type, 'release-samples');
  engine.play(['G4'], { instrumentId: 'guitar-nylon' });
  assert.equal(calls.at(-1).type, 'sampler');
  engine.dispose();
  assert.equal(calls.at(-1).type, 'dispose-sampler');
});

test('a block chord starts together and a strum is ordered', async () => {
  const { calls, queued, tone } = fakeTone();
  const engine = createAudioEngine(musicConfig, tone);
  await engine.unlock();
  engine.play(['C3', 'E3', 'G3'], { style: 'block-chord' });
  assert.equal(queued.length, 0);
  assert.deepEqual(calls.filter((call) => call.type === 'pluck').map((call) => call.time), [4, 4, 4]);

  engine.play(['C3', 'E3', 'G3'], { style: 'strum', direction: 'reverse', intervalMs: 30 });
  assert.equal(calls.at(-1).note, 'G3');
  assert.deepEqual(queued.slice(-2).map((item) => [item.fn ? 'queued' : '', item.when]), [
    ['queued', 4.03],
    ['queued', 4.06],
  ]);
});
