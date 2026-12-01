import { LEGACY_KEY, STORAGE_KEY } from './activity-store.js';

export const BACKUP_FORMAT = 'jelly-move.device-backup';
export const BACKUP_FORMAT_VERSION = 1;
export const MAX_BACKUP_CHARS = 8 * 1024 * 1024;

const MAX_ACTIVITIES = 500;
const MAX_SAMPLES = 4000;
const MAX_DEPTH = 12;
const MAX_KEYS = 64;
const MAX_STRING = 10000;
const MAX_ARRAY = 10000;
const MAX_ID = 80;
const STORAGE_KEYS = [STORAGE_KEY, LEGACY_KEY];
const ENVELOPE_KEYS = ['containsRecordedPoses', 'exportedAt', 'format', 'formatVersion', 'storage'];
const NOT_A_COPY = 'This file is not a Jelly Move copy.';
const TOO_LARGE = 'This copy is too large to bring back.';
const LOCAL_UNREADABLE = 'Activities already on this device could not be read. Nothing was changed.';
const QUOTA = 'This browser cannot store any more. Nothing was changed.';
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Private device copy of the local activity lists, including recorded poses.
// Reading a backup does not write storage. Restoring merges by id and never
// deletes an activity that exists only on this device.

export function createDeviceBackup(storage, { now = () => new Date().toISOString() } = {}) {
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: now(),
    containsRecordedPoses: true,
    storage: {
      [STORAGE_KEY]: storage.getItem(STORAGE_KEY),
      [LEGACY_KEY]: storage.getItem(LEGACY_KEY),
    },
  };
}

export function backupFileName(exportedAt) {
  const day = /^(\d{4}-\d{2}-\d{2})/.exec(String(exportedAt ?? ''))?.[1] ?? 'copy';
  return `jelly-move-copy-${day}.json`;
}

export function describeDeviceBackup(text) {
  const envelope = parseEnvelope(text);
  const seen = new Set();
  const names = [];
  let skipped = 0;
  for (const key of STORAGE_KEYS) {
    const raw = envelope.storage[key];
    if (raw == null) continue;
    const document = parseActivityDocument(raw, 'file');
    for (const activity of document.activities) {
      if (!isAcceptableActivity(activity)) {
        skipped += 1;
        continue;
      }
      if (seen.has(activity.id)) continue;
      seen.add(activity.id);
      const name = typeof activity.name === 'string' ? activity.name.trim() : '';
      names.push(name || 'Untitled activity');
    }
  }
  return { exportedAt: envelope.exportedAt, names, skipped };
}

export function backupPreview(description) {
  const names = description.names.slice(0, 8);
  const extra = description.names.length - names.length;
  let text;
  if (names.length === 0) {
    text = 'This copy has no activities that can be brought back.';
  } else {
    text = `This copy includes ${joinNames(names, extra)}. Activities already on this device stay.`;
  }
  if (description.skipped === 1) text += ' One entry could not be read and will be left out.';
  else if (description.skipped > 1) text += ` ${description.skipped} entries could not be read and will be left out.`;
  return text;
}

function joinNames(names, extra) {
  const quoted = names.map((name) => `“${name}”`);
  if (extra > 0) return `${quoted.join(', ')}, and ${extra} more`;
  if (quoted.length === 1) return quoted[0];
  if (quoted.length === 2) return `${quoted[0]} and ${quoted[1]}`;
  return `${quoted.slice(0, -1).join(', ')}, and ${quoted.at(-1)}`;
}

export function backupResultMessage(result) {
  const brought = result.added + result.replaced;
  let text = brought === 0
    ? 'Nothing new to bring back.'
    : `Brought back ${brought} ${brought === 1 ? 'activity' : 'activities'}.`;
  if (result.hadLocal) text += ' Activities already on this device were kept.';
  if (result.skipped === 1) text += ' One entry could not be read.';
  else if (result.skipped > 1) text += ` ${result.skipped} entries could not be read.`;
  return text;
}

export function restoreDeviceBackup(storage, text) {
  const envelope = parseEnvelope(text);
  const hadLocal = STORAGE_KEYS.some((key) => storage.getItem(key));
  const previous = new Map(STORAGE_KEYS.map((key) => [key, storage.getItem(key)]));
  const planned = STORAGE_KEYS.map((key) => ({
    key,
    ...planKey(previous.get(key), envelope.storage[key]),
  }));
  const added = new Set();
  const replaced = new Set();
  let skipped = 0;
  for (const plan of planned) {
    for (const id of plan.addedIds) added.add(id);
    for (const id of plan.replacedIds) {
      replaced.add(id);
      added.delete(id);
    }
    skipped += plan.skipped;
  }
  try {
    for (const plan of planned) {
      if (!plan.write) continue;
      storage.setItem(plan.key, plan.raw);
    }
  } catch {
    for (const key of STORAGE_KEYS) {
      const prior = previous.get(key);
      if (prior == null) storage.removeItem(key);
      else storage.setItem(key, prior);
    }
    throw new Error(QUOTA);
  }
  return {
    added: added.size,
    replaced: replaced.size,
    skipped,
    hadLocal,
  };
}

function planKey(currentRaw, incomingRaw) {
  const empty = { write: false, raw: null, addedIds: [], replacedIds: [], skipped: 0 };
  if (incomingRaw == null) return empty;
  const incoming = parseActivityDocument(incomingRaw, 'file');
  const current = currentRaw == null
    ? { activities: [] }
    : parseActivityDocument(currentRaw, 'local');
  const merged = mergeActivities(current.activities, incoming.activities);
  if (sameList(current.activities, merged.activities)) {
    return { ...empty, skipped: merged.skipped };
  }
  return {
    write: true,
    raw: JSON.stringify({ ...current, activities: merged.activities }),
    addedIds: merged.addedIds,
    replacedIds: merged.replacedIds,
    skipped: merged.skipped,
  };
}

function mergeActivities(currentItems, incomingItems) {
  const incomingById = new Map();
  let skipped = 0;
  for (const item of incomingItems) {
    if (!isAcceptableActivity(item)) {
      skipped += 1;
      continue;
    }
    const previous = incomingById.get(item.id);
    if (!previous || isNewer(item, previous)) incomingById.set(item.id, item);
  }
  const addedIds = [];
  const replacedIds = [];
  const seen = new Set();
  const activities = currentItems.map((item) => {
    const id = activityId(item);
    if (!id || !incomingById.has(id)) return item;
    seen.add(id);
    const incoming = incomingById.get(id);
    if (isNewer(incoming, item)) {
      replacedIds.push(id);
      return incoming;
    }
    return item;
  });
  for (const [id, item] of incomingById) {
    if (seen.has(id)) continue;
    activities.push(item);
    addedIds.push(id);
  }
  return { activities, addedIds, replacedIds, skipped };
}

function sameList(left, right) {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function isNewer(incoming, current) {
  const next = typeof incoming?.updatedAt === 'string' ? incoming.updatedAt : '';
  const previous = typeof current?.updatedAt === 'string' ? current.updatedAt : '';
  return next > previous;
}

function activityId(activity) {
  return typeof activity?.id === 'string' && activity.id ? activity.id : null;
}

function parseEnvelope(text) {
  if (typeof text !== 'string') throw new Error(NOT_A_COPY);
  let source = text;
  if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);
  if (source.length > MAX_BACKUP_CHARS) throw new Error(TOO_LARGE);
  let parsed;
  try {
    parsed = parseStrict(source);
  } catch (error) {
    rethrowCopyError(error);
  }
  if (!isPlain(parsed) || Object.keys(parsed).sort().join() !== ENVELOPE_KEYS.join()) {
    throw new Error(NOT_A_COPY);
  }
  if (parsed.format !== BACKUP_FORMAT || parsed.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new Error(NOT_A_COPY);
  }
  if (parsed.containsRecordedPoses !== true) throw new Error(NOT_A_COPY);
  if (typeof parsed.exportedAt !== 'string' || parsed.exportedAt.length === 0 || parsed.exportedAt.length > 40) {
    throw new Error(NOT_A_COPY);
  }
  if (!isPlain(parsed.storage) || Object.keys(parsed.storage).sort().join() !== [...STORAGE_KEYS].sort().join()) {
    throw new Error(NOT_A_COPY);
  }
  for (const key of STORAGE_KEYS) {
    const value = parsed.storage[key];
    if (value !== null && typeof value !== 'string') throw new Error(NOT_A_COPY);
  }
  return parsed;
}

function parseActivityDocument(raw, source) {
  let parsed;
  try {
    parsed = source === 'file' ? parseStrict(raw) : JSON.parse(raw);
  } catch (error) {
    if (source === 'local') throw new Error(LOCAL_UNREADABLE);
    rethrowCopyError(error);
  }
  const unreadable = source === 'local' ? LOCAL_UNREADABLE : NOT_A_COPY;
  if (!isPlain(parsed) || !Array.isArray(parsed.activities)) throw new Error(unreadable);
  if (parsed.activities.length > MAX_ACTIVITIES) {
    throw new Error(source === 'local' ? LOCAL_UNREADABLE : TOO_LARGE);
  }
  return parsed;
}

function parseStrict(text) {
  return JSON.parse(text, (key, value) => {
    if (FORBIDDEN_KEYS.has(key)) throw new Error(NOT_A_COPY);
    return value;
  });
}

function rethrowCopyError(error) {
  if (error instanceof Error && (error.message === NOT_A_COPY || error.message === TOO_LARGE)) throw error;
  throw new Error(NOT_A_COPY);
}

function isAcceptableActivity(value) {
  if (!isPlain(value)) return false;
  if (typeof value.id !== 'string' || value.id.length === 0 || value.id.length > MAX_ID) return false;
  if (Array.isArray(value.samples) && value.samples.length > MAX_SAMPLES) return false;
  return acceptableTree(value, 0);
}

function acceptableTree(value, depth) {
  if (depth > MAX_DEPTH) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') return value.length <= MAX_STRING;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    if (value.length > MAX_ARRAY) return false;
    return value.every((item) => acceptableTree(item, depth + 1));
  }
  if (!isPlain(value)) return false;
  const keys = Object.keys(value);
  if (keys.length > MAX_KEYS) return false;
  return keys.every((key) => acceptableTree(value[key], depth + 1));
}

function isPlain(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
