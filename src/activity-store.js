import { createActivity } from './activity.js';

const STORAGE_KEY = 'jelly-move.activities.v1';

export function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
  };
}

function clone(value) {
  return structuredClone(value);
}

export function createActivityStore(storage, { now = () => new Date().toISOString(), key = STORAGE_KEY } = {}) {
  function read() {
    const raw = storage.getItem(key);
    if (!raw) return { activities: [] };
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.activities)) return { activities: [] };
      return parsed;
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
    remove(id) {
      const data = read();
      data.activities = data.activities.filter((item) => item.id !== id);
      write(data);
    },
  };
}
