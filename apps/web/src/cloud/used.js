export const USED_KEY = 'jelly-move.used.v1';
export const USED_ACTIVITIES_KEY = 'jelly-move.used-activities.v1';

export function readUsedMap(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(USED_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

export function rememberUsed(storage, activityId, localId) {
  if (!activityId || !localId) return;
  const map = readUsedMap(storage);
  map[activityId] = localId;
  storage.setItem(USED_KEY, JSON.stringify(map));
}

export function forgetUsed(storage, activityId) {
  if (!activityId) return;
  const map = readUsedMap(storage);
  const localId = map[activityId];
  if (!localId) return;
  delete map[activityId];
  storage.setItem(USED_KEY, JSON.stringify(map));
  const activities = readUsedActivities(storage);
  delete activities[localId];
  storage.setItem(USED_ACTIVITIES_KEY, JSON.stringify(activities));
}

function readUsedActivities(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(USED_ACTIVITIES_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

export function usedLocalIds(storage) {
  return Object.values(readUsedMap(storage)).filter((id) => typeof id === 'string' && id);
}

export function readUsedActivity(storage, localId) {
  if (!localId) return null;
  const activity = readUsedActivities(storage)[localId];
  if (!activity || activity.id !== localId) return null;
  return activity;
}

export function rememberUsedActivity(storage, activityId, activity) {
  if (!activityId || !activity?.id) return null;
  const activities = readUsedActivities(storage);
  activities[activity.id] = activity;
  storage.setItem(USED_ACTIVITIES_KEY, JSON.stringify(activities));
  rememberUsed(storage, activityId, activity.id);
  return activity;
}
