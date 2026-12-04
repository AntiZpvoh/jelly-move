import { createAudioEngine } from '../../../src/audio.js';
import { musicConfig } from '../../../src/config.js';

export function createAudioSlot() {
  let engine = null;
  let pending = null;
  let dead = false;

  return {
    load() {
      if (engine) return Promise.resolve(engine);
      if (!pending) {
        pending = import('tone').then((Tone) => {
          const next = createAudioEngine(musicConfig, Tone);
          if (dead) {
            next.dispose();
            return null;
          }
          engine = next;
          return next;
        });
      }
      return pending;
    },
    current() {
      return engine;
    },
    dispose() {
      dead = true;
      engine?.dispose();
      engine = null;
    },
  };
}
