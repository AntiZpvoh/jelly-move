import { createActivity } from './activity.js';
import { VECTOR_LENGTH } from './body-model.js';

export const STORAGE_KEY = 'jelly-move.activities.v2';
export const LEGACY_KEY = 'jelly-move.activities.v1';

export function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
  };
}

function clone(value) {
  return structuredClone(value);
}

function usableSamples(samples) {
  if (!Array.isArray(samples)) return [];
  return samples.filter((sample) => Array.isArray(sample?.vector) && sample.vector.length === VECTOR_LENGTH);
}

export function createActivityStore(storage, { now = () => new Date().toISOString(), key = STORAGE_KEY } = {}) {
  function migrate() {
    if (key !== STORAGE_KEY || storage.getItem(key)) return;
    const raw = storage.getItem(LEGACY_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.activities)) return;
      const activities = parsed.activities.map((activity) => ({
        ...activity,
        samples: usableSamples(activity.samples),
      }));
      storage.setItem(key, JSON.stringify({ activities }));
    } catch {
      // A damaged older list is left unread.
    }
  }

  function read() {
    migrate();
    const raw = storage.getItem(key);
    if (!raw) return { activities: [] };
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.activities)) return { activities: [] };
      return {
        activities: parsed.activities.map((activity) => ({
          ...activity,
          samples: usableSamples(activity.samples),
        })),
      };
    } catch {
      return { activities: [] };
    }
  }

  function write(data) {
    try {
      storage.setItem(key, JSON.stringify(data));
    } catch {
      throw new Error('This browser cannot store any more. Delete an activity you no longer use.');
    }
  }

  return {
    list() {
      return read().activities
        .map(clone)
        .sort((left, right) => (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''));
    },
    create() {
      const data = read();
      const activity = createActivity({ updatedAt: now() });
      data.activities.push(activity);
      write(data);
      return clone(activity);
    },
    save(activity) {
      const data = read();
      const index = data.activities.findIndex((item) => item.id === activity.id);
      if (index < 0) throw new Error('This activity could not be found.');
      const next = createActivity({ ...activity, updatedAt: now() });
      data.activities[index] = next;
      write(data);
      return clone(next);
    },
    remember(activity) {
      const data = read();
      const found = data.activities.find((item) => item.id === activity.id);
      if (found) return clone(found);
      const next = createActivity({ ...activity, updatedAt: now() });
      data.activities.push(next);
      write(data);
      return clone(next);
    },
    remove(id) {
      const data = read();
      data.activities = data.activities.filter((item) => item.id !== id);
      write(data);
    },
  };
}
