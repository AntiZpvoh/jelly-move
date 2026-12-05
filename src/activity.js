import { musicConfig } from './config.js';
import { REST_ID, buildModel, usableModel } from './body-model.js';

const PITCHES = ['C', 'D', 'E', 'G', 'A'];
export const MAX_COVER_CHARS = 48000;

const COVER_OBJECT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:webp|png|jpe?g)$/i;

export function usableCover(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_COVER_CHARS) return '';
  if (!/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return '';
  return value;
}

export function coverSrc(value, supabaseUrl) {
  const inline = usableCover(value);
  if (inline) return inline;
  if (typeof value !== 'string' || !COVER_OBJECT.test(value)) return '';
  let origin = '';
  try {
    const url = new URL(String(supabaseUrl ?? ''));
    const local = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    if (url.protocol !== 'https:' && !local) return '';
    origin = url.origin;
  } catch {
    return '';
  }
  return `${origin}/storage/v1/object/public/covers/${value}`;
}

export function createActivity(overrides = {}) {
  const extraId = overrides.extraId || crypto.randomUUID();
  return {
    id: overrides.id || crypto.randomUUID(),
    name: overrides.name ?? '',
    movements: (overrides.movements ?? [
      { id: REST_ID, name: 'Rest', notes: [] },
      { id: extraId, name: '', notes: ['C4'] },
    ]).map((movement) => ({
      ...movement,
      notes: [...(movement.notes ?? [])],
    })),
    samples: Array.isArray(overrides.samples) ? overrides.samples.map((sample) => ({
      movementId: sample.movementId,
      vector: sample.vector.slice(),
    })) : [],
    strictness: overrides.strictness ?? 'normal',
    volumeDb: overrides.volumeDb ?? musicConfig.volumeDb,
    cover: usableCover(overrides.cover),
    model: usableModel(overrides.model),
    ...(usableModel(overrides.priorModel) ? { priorModel: usableModel(overrides.priorModel) } : {}),
    updatedAt: overrides.updatedAt ?? new Date().toISOString(),
  };
}

export function addMovement(activity) {
  return {
    ...activity,
    movements: [
      ...activity.movements,
      { id: crypto.randomUUID(), name: '', notes: ['C4'] },
    ],
  };
}

export function removeMovement(activity, movementId) {
  if (movementId === REST_ID) return activity;
  return {
    ...activity,
    movements: activity.movements.filter((movement) => movement.id !== movementId),
    samples: activity.samples.filter((sample) => sample.movementId !== movementId),
  };
}

export function renameMovement(activity, movementId, name) {
  if (movementId === REST_ID) return activity;
  return {
    ...activity,
    movements: activity.movements.map((movement) => (
      movement.id === movementId ? { ...movement, name } : movement
    )),
  };
}

export function movementNotes(notes, pitch, octave) {
  const selected = new Set(notes.map(pitchOf).filter((item) => PITCHES.includes(item)));
  if (selected.has(pitch)) selected.delete(pitch);
  else if (selected.size < 3) selected.add(pitch);
  const next = PITCHES.filter((item) => selected.has(item)).map((item) => `${item}${octave}`);
  return next.length > 0 ? next : notes;
}

export function setOctave(notes, octave) {
  const pitches = notes.map(pitchOf).filter((item) => PITCHES.includes(item));
  const unique = PITCHES.filter((item) => pitches.includes(item));
  return (unique.length > 0 ? unique : ['C']).map((item) => `${item}${octave}`);
}

export function pitchOf(note) {
  return String(note ?? '').replace(/[0-9-].*$/, '').charAt(0);
}

export function octaveOf(notes) {
  const match = String(notes?.[0] ?? 'C4').match(/(-?\d+)$/);
  const octave = match ? Number(match[1]) : 4;
  return octave < 3 ? 3 : octave > 5 ? 5 : octave;
}

export function activityIssues(activity) {
  const issues = [];
  const names = new Map();
  for (const movement of activity.movements) {
    if (movement.id === REST_ID) continue;
    const name = movement.name.trim();
    if (!name) {
      issues.push('Every movement needs a name.');
      continue;
    }
    if (name.toLowerCase() === 'rest') issues.push('Rest is already used. Give the other movement a different name.');
    const key = name.toLowerCase();
    if (names.has(key)) issues.push(`“${name}” is used twice.`);
    names.set(key, true);
    if (!Array.isArray(movement.notes) || movement.notes.length === 0) {
      issues.push(`Give “${name}” at least one note.`);
    }
  }
  const extras = activity.movements.filter((movement) => movement.id !== REST_ID && movement.name.trim());
  if (extras.length === 0) issues.push('Add one movement the participant can do.');
  return [...new Set(issues)];
}

export function displayName(activity) {
  const name = activity?.name?.trim();
  return name || 'Untitled activity';
}

export function canPlay(activity) {
  if (activityIssues(activity).length > 0) return false;
  if (buildModel(activity.samples, activity.movements).ok) return true;
  return Boolean(usableModel(activity.model));
}
