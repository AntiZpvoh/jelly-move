import { GUITAR_SAMPLES, sampleInstrument } from './guitar-samples.js';
import { buildPlan } from './performance-planner.js';

export const SOFT_SYNTH_DEFAULTS = {
  volumeDb: -18,
  durationSeconds: 0.35,
  velocity: 0.55,
};

const PLUCK_VOICES = 6;
const MAX_NOTES = 6;

const PLUCK_VOICE = {
  attackNoise: 1,
  dampening: 6200,
  resonance: 0.99,
  release: 1.4,
};

const SOFT_VOICE = {
  oscillator: { type: 'triangle' },
  envelope: { attack: 0.01, decay: 0.08, sustain: 0.6, release: 0.25 },
};

export function createAudioEngine(settings = SOFT_SYNTH_DEFAULTS, injected) {
  let voices = [];
  let synth = null;
  let samplers = new Map();
  let cursor = 0;
  let volumeDb = settings.volumeDb;
  let muted = false;
  let ready = false;
  let generation = 0;
  let pending = [];
  let currentNow = () => 0;

  function audioContext() {
    if (typeof injected.getContext === 'function') return injected.getContext();
    return injected.context;
  }

  function contextState() {
    return audioContext()?.state;
  }

  function audioNow() {
    if (typeof injected.immediate === 'function') return injected.immediate();
    return injected.now();
  }

  function applyVolume() {
    const value = muted ? Number.NEGATIVE_INFINITY : volumeDb;
    for (const voice of voices) voice.volume.value = value;
    if (synth) synth.volume.value = value;
    for (const entry of samplers.values()) {
      if (entry.sampler) entry.sampler.volume.value = value;
    }
  }

  function ensureVoices() {
    if (voices.length > 0 || typeof injected.PluckSynth !== 'function') return;
    for (let index = 0; index < PLUCK_VOICES; index += 1) {
      voices.push(new injected.PluckSynth(PLUCK_VOICE).toDestination());
    }
    applyVolume();
  }

  function ensureSynth() {
    if (synth || typeof injected.PolySynth !== 'function') return;
    synth = new injected.PolySynth(injected.Synth, SOFT_VOICE).toDestination();
    applyVolume();
  }

  function dropSounds() {
    for (const voice of voices) voice.dispose();
    voices = [];
    cursor = 0;
    synth?.releaseAll();
    synth?.dispose();
    synth = null;
    for (const entry of samplers.values()) entry.sampler?.releaseAll();
  }

  function ensureSampler(id) {
    const spec = GUITAR_SAMPLES[id];
    if (!spec || typeof injected.Sampler !== 'function') return null;
    const existing = samplers.get(id);
    if (existing) return existing;
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const entry = { status: 'loading', sampler: null, promise };
    samplers.set(id, entry);
    try {
      entry.sampler = new injected.Sampler({
        urls: spec.urls,
        baseUrl: spec.baseUrl,
        attack: 0,
        release: 1.2,
        onload: () => {
          if (entry.status === 'error') return;
          entry.status = 'ready';
          applyVolume();
          resolve();
        },
        onerror: () => {
          if (entry.status === 'ready') return;
          entry.status = 'error';
          reject(new Error('The guitar recording did not load.'));
        },
      }).toDestination();
      applyVolume();
    } catch (error) {
      entry.status = 'error';
      reject(error);
    }
    return entry;
  }

  function clearPending() {
    const transport = injected.Transport;
    for (const id of pending) {
      transport?.clear?.(id);
      injected.clear?.(id);
    }
    pending = [];
  }

  function cancel() {
    generation += 1;
    clearPending();
    dropSounds();
  }

  function schedule(when, fn) {
    const transport = injected.Transport;
    if (transport?.scheduleOnce) {
      if (transport.state !== 'started') transport.start();
      const offset = Math.max(0, when - currentNow());
      const id = transport.scheduleOnce((time) => fn(time), transport.seconds + offset);
      pending.push(id);
      return;
    }
    if (typeof injected.scheduleOnce === 'function') {
      pending.push(injected.scheduleOnce(when, fn));
      return;
    }
    fn(when);
  }

  function playPluck(note, time) {
    ensureVoices();
    if (voices.length === 0) return;
    const voice = voices[cursor % voices.length];
    cursor += 1;
    voice.triggerAttack(note, time);
  }

  function playSynth(note, time, duration, velocity) {
    ensureSynth();
    synth?.triggerAttackRelease(note, duration, time, velocity);
  }

  return {
    unlock() {
      const ticket = ++generation;
      const context = audioContext();
      if (context && typeof context.lookAhead === 'number') context.lookAhead = 0;
      let started;
      try {
        started = injected.start();
      } catch (error) {
        return Promise.reject(error);
      }
      return Promise.resolve(started).then(() => {
        if (ticket !== generation) return;
        ready = true;
        currentNow = audioNow;
        ensureVoices();
      });
    },
    play(notes, options = {}) {
      if (!ready || !notes?.length) return { played: false, reason: 'unready' };
      if (muted) return { played: false, reason: 'muted' };
      if (contextState() === 'suspended') return { played: false, reason: 'suspended' };
      const style = options.style ?? (notes.length > 1 ? 'arpeggio' : 'single-note');
      const instrumentId = options.instrumentId ?? 'guitar-pluck';
      const sampled = sampleInstrument(instrumentId);
      if (instrumentId === 'soft-synth' && typeof injected.PolySynth !== 'function') {
        return { played: false, reason: 'unready' };
      }
      if (sampled) {
        const entry = ensureSampler(sampled);
        if (!entry || entry.status === 'error') return { played: false, reason: 'unready' };
        if (entry.status !== 'ready') return { played: false, reason: 'loading' };
      }
      const plan = buildPlan({
        instrumentId,
        style,
        notes: notes.slice(0, MAX_NOTES),
        direction: options.direction,
        intervalMs: options.intervalMs,
        durationSeconds: options.duration ?? options.durationSeconds ?? 0.8,
        velocity: options.velocity ?? 0.55,
      });
      const ticket = generation;
      const start = currentNow();
      for (const item of plan) {
        const fire = (time) => {
          if (ticket !== generation || muted) return;
          if (instrumentId === 'soft-synth') {
            playSynth(item.note, time, item.durationSeconds, item.velocity);
            return;
          }
          if (sampled) {
            samplers.get(sampled)?.sampler?.triggerAttack(item.note, time, item.velocity);
            return;
          }
          playPluck(item.note, time);
        };
        const when = start + item.offsetSeconds;
        if (item.offsetSeconds > 0) schedule(when, fire);
        else fire(when);
      }
      return { played: true, reason: 'played' };
    },
    setVolume(db) {
      volumeDb = db;
      applyVolume();
    },
    setMuted(next) {
      muted = next;
      if (!ready) return;
      cancel();
      if (!muted) ensureVoices();
    },
    isMuted() {
      return muted;
    },
    prepare(instrumentId) {
      const id = sampleInstrument(instrumentId);
      if (!id) return Promise.resolve();
      const entry = ensureSampler(id);
      if (!entry) return Promise.reject(new Error('The guitar recording did not load.'));
      return entry.promise;
    },
    releaseAll() {
      cancel();
    },
    stopAll() {
      cancel();
    },
    dispose() {
      ready = false;
      cancel();
      for (const entry of samplers.values()) entry.sampler?.dispose();
      samplers = new Map();
    },
  };
}
