export const REST_ID = 'rest';
export const MIN_SAMPLES = 8;
export const ACCEPTANCE = { loose: 0.2, normal: 0.35, strict: 0.55 };
export const VECTOR_LENGTH = 52;
export const DISTANCE_FLOOR = 0.6;

const VISIBLE = 0.5;
const MIN_SHOULDER = 0.05;
const MIN_SHARED_PARTS = 3;
const STRIDE = 4;

export const PARTS = [
  'nose',
  'leftShoulder',
  'rightShoulder',
  'leftElbow',
  'rightElbow',
  'leftWrist',
  'rightWrist',
  'leftHip',
  'rightHip',
  'leftKnee',
  'rightKnee',
  'leftAnkle',
  'rightAnkle',
];

export const PART_INDEX = {
  nose: 0,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
};

export function featuresFromPose(pose) {
  const world = pose?.world;
  if (!world) return null;
  const left = world.leftShoulder;
  const right = world.rightShoulder;
  if (!left || !right || left.visibility < VISIBLE || right.visibility < VISIBLE) return null;
  const scale = Math.hypot(left.x - right.x, left.y - right.y, left.z - right.z);
  if (scale < MIN_SHOULDER) return null;

  const vector = [];
  for (const part of PARTS) {
    const point = world[part];
    if (!point || point.visibility < VISIBLE) {
      vector.push(0, 0, 0, 0);
    } else {
      vector.push(point.x / scale, point.y / scale, point.z / scale, 1);
    }
  }
  return vector;
}

export function poseDistance(left, right) {
  if (!left || !right || left.length !== right.length || left.length % STRIDE !== 0) return Infinity;
  let sum = 0;
  let parts = 0;
  for (let index = 0; index < left.length; index += STRIDE) {
    if (left[index + 3] !== 1 || right[index + 3] !== 1) {
      if (left[index + 3] !== right[index + 3]) sum += 1;
      continue;
    }
    parts += 1;
    for (let axis = 0; axis < 3; axis += 1) {
      const delta = left[index + axis] - right[index + axis];
      sum += delta * delta;
    }
  }
  if (parts < MIN_SHARED_PARTS) return Infinity;
  return Math.sqrt(sum);
}

function centroidsFor(samples, movements) {
  return movements.map((movement) => {
    const rows = samples.filter((sample) => sample.movementId === movement.id);
    const length = rows[0].vector.length;
    const mean = Array(length).fill(0);
    const counts = Array(length / STRIDE).fill(0);
    for (const row of rows) {
      for (let part = 0; part < counts.length; part += 1) {
        const offset = part * STRIDE;
        if (row.vector[offset + 3] !== 1) continue;
        counts[part] += 1;
        mean[offset] += row.vector[offset];
        mean[offset + 1] += row.vector[offset + 1];
        mean[offset + 2] += row.vector[offset + 2];
      }
    }
    for (let part = 0; part < counts.length; part += 1) {
      const offset = part * STRIDE;
      if (counts[part] * 2 < rows.length) continue;
      mean[offset] /= counts[part];
      mean[offset + 1] /= counts[part];
      mean[offset + 2] /= counts[part];
      mean[offset + 3] = 1;
    }
    return { id: movement.id, mean };
  });
}

function nearestCentroids(vector, centroids) {
  return centroids
    .map((centroid) => ({ id: centroid.id, distance: poseDistance(vector, centroid.mean) }))
    .sort((left, right) => left.distance - right.distance);
}

export function buildModel(samples, movements) {
  const named = movements.filter((movement) => movement.name.trim());
  const errors = [];
  for (const movement of named) {
    const count = samples.filter((sample) => (
      sample.movementId === movement.id && sample.vector?.length === VECTOR_LENGTH
    )).length;
    if (count < MIN_SAMPLES) {
      errors.push(`“${movement.name}” needs ${MIN_SAMPLES - count} more captures.`);
    }
  }
  if (named.length < 2) errors.push('Add at least one movement to teach alongside rest.');
  if (errors.length > 0) return { ok: false, errors, model: null };

  const usable = samples.filter((sample) => (
    sample.vector?.length === VECTOR_LENGTH
    && named.some((movement) => movement.id === sample.movementId)
  ));
  const centroids = centroidsFor(usable, named);
  const misses = [];
  let unseen = 0;
  let spread = 0;
  for (const sample of usable) {
    const ranked = nearestCentroids(sample.vector, centroids);
    const best = ranked.find((item) => Number.isFinite(item.distance));
    if (!best) {
      unseen += 1;
      continue;
    }
    const tied = ranked.filter((item) => (
      Number.isFinite(item.distance) && Math.abs(item.distance - best.distance) < 1e-6
    ));
    const own = ranked.find((item) => item.id === sample.movementId);
    spread = Math.max(spread, Number.isFinite(own?.distance) ? own.distance : 0);
    if (tied.length !== 1 || tied[0].id !== sample.movementId) {
      misses.push({ expected: sample.movementId, got: tied[0]?.id ?? null });
    }
  }
  if (unseen > usable.length * 0.2) {
    return {
      ok: false,
      errors: ['The camera did not see enough of the body. Sit in the middle and capture each movement again.'],
      model: null,
    };
  }
  if (misses.length > usable.length * 0.2) {
    const pair = mostConfused(misses);
    const left = named.find((movement) => movement.id === pair?.expected)?.name ?? 'one movement';
    const right = named.find((movement) => movement.id === pair?.got)?.name ?? 'another movement';
    return {
      ok: false,
      errors: [`“${left}” and “${right}” look too alike. Make them more different, then capture each again.`],
      model: null,
    };
  }
  return {
    ok: true,
    errors: [],
    model: {
      centroids,
      maxDistance: Math.max(DISTANCE_FLOOR, spread * 3),
    },
  };
}

function mostConfused(misses) {
  const counts = new Map();
  for (const miss of misses) {
    const key = [miss.expected, miss.got].sort().join('|');
    const current = counts.get(key) ?? { ...miss, count: 0 };
    current.count += 1;
    counts.set(key, current);
  }
  return [...counts.values()].sort((left, right) => right.count - left.count)[0];
}

export function classifyPose(vector, model) {
  if (!vector || vector.length !== VECTOR_LENGTH || !model?.centroids?.length) {
    return { id: null, confidence: 0 };
  }
  const ranked = nearestCentroids(vector, model.centroids);
  const best = ranked[0];
  const second = ranked[1];
  if (!Number.isFinite(best.distance) || best.distance > model.maxDistance) {
    return { id: null, confidence: 0 };
  }
  const confidence = second
    ? Math.max(0, Math.min(1, (second.distance - best.distance) / Math.max(second.distance, 0.001)))
    : 1;
  return { id: best.id, confidence };
}

export function acceptedPose(vector, model, strictness = 'normal') {
  const result = classifyPose(vector, model);
  const minimum = ACCEPTANCE[strictness] ?? ACCEPTANCE.normal;
  if (!result.id || result.confidence < minimum) return { id: null, confidence: result.confidence };
  return result;
}

export function usableModel(model) {
  if (!model || !Array.isArray(model.centroids) || model.centroids.length < 2) return null;
  if (typeof model.maxDistance !== 'number' || !Number.isFinite(model.maxDistance) || model.maxDistance <= 0) return null;
  const centroids = [];
  for (const centroid of model.centroids) {
    if (!centroid || typeof centroid.id !== 'string' || !centroid.id) return null;
    if (!Array.isArray(centroid.mean) || centroid.mean.length !== VECTOR_LENGTH) return null;
    if (centroid.mean.some((value) => typeof value !== 'number' || !Number.isFinite(value))) return null;
    centroids.push({ id: centroid.id, mean: centroid.mean.slice() });
  }
  return { centroids, maxDistance: model.maxDistance };
}

export function portableModel(model) {
  const usable = usableModel(model);
  if (!usable) return null;
  return {
    maxDistance: usable.maxDistance,
    centroids: usable.centroids.map((centroid) => ({
      id: centroid.id,
      mean: centroid.mean,
    })),
  };
}
