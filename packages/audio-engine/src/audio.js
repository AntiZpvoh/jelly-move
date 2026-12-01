export const SOFT_SYNTH_DEFAULTS = {
  volumeDb: -18,
  durationSeconds: 0.35,
  velocity: 0.55,
};

const SOFT_VOICE = {
  oscillator: { type: 'triangle' },
  envelope: { attack: 0.01, decay: 0.08, sustain: 0.6, release: 0.25 },
};

export function createAudioEngine(settings = SOFT_SYNTH_DEFAULTS, injected) {
  let synth = null;
  let volumeDb = settings.volumeDb;
  let muted = false;
  let generation = 0;
  let currentNow = () => 0;

  function contextState() {
    if (typeof injected.getContext === 'function') return injected.getContext().state;
    return injected.context?.state;
  }

  return {
    unlock() {
      const ticket = ++generation;
      let started;
      try {
        started = injected.start();
      } catch (error) {
        return Promise.reject(error);
      }
      return Promise.resolve(started).then(() => {
        if (ticket !== generation || synth) return;
        synth = new injected.PolySynth(injected.Synth, SOFT_VOICE).toDestination();
        synth.volume.value = muted ? Number.NEGATIVE_INFINITY : volumeDb;
        currentNow = () => injected.now();
      });
    },
    play(notes, { duration, velocity }) {
      if (!synth || !notes?.length) return { played: false, reason: 'unready' };
      if (muted) return { played: false, reason: 'muted' };
      if (contextState() === 'suspended') return { played: false, reason: 'suspended' };
      synth.triggerAttackRelease(notes, duration, currentNow(), velocity);
      return { played: true, reason: 'played' };
    },
    setVolume(db) {
      volumeDb = db;
      if (synth && !muted) synth.volume.value = db;
    },
    setMuted(next) {
      muted = next;
      if (!synth) return;
      synth.releaseAll();
      synth.volume.value = muted ? Number.NEGATIVE_INFINITY : volumeDb;
    },
    isMuted() {
      return muted;
    },
    prepare() {
      return Promise.resolve();
    },
    releaseAll() {
      synth?.releaseAll();
    },
    stopAll() {
      synth?.releaseAll();
    },
    dispose() {
      generation += 1;
      if (!synth) return;
      synth.releaseAll();
      synth.dispose();
      synth = null;
    },
  };
}
