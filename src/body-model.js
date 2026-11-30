export const REST_ID = 'rest';
export const MIN_SAMPLES = 8;
export const ACCEPTANCE = { loose: 0.2, normal: 0.35, strict: 0.55 };

const PARTS = [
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

export function featuresFromPose(pose) {
  const points = new Map((pose?.keypoints ?? []).map((point) => [point.part, point]));
  const left = points.get('leftShoulder');
  const right = points.get('rightShoulder');
  if (!left || !right || left.score < 0.4 || right.score < 0.4) return null;
  const originX = (left.position.x + right.position.x) / 2;
  const originY = (left.position.y + right.position.y) / 2;
  const scale = Math.hypot(left.position.x - right.position.x, left.position.y - right.position.y);
  if (scale < 8) return null;

  const vector = [];
  for (const part of PARTS) {
    const point = points.get(part);
    if (!point || point.score < 0.3) {
      vector.push(0, 0, 0);
    } else {
      vector.push(
        (point.position.x - originX) / scale,
        (point.position.y - originY) / scale,
        1,
      );
    }
  }
  return vector;
}

function distance(left, right) {
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) {
    const delta = left[index] - right[index];
    sum += delta * delta;
  }
  return Math.sqrt(sum);
}

function centroidsFor(samples, movements) {
  return movements.map((movement) => {
    const rows = samples.filter((sample) => sample.movementId === movement.id);
    const mean = rows[0].vector.map(() => 0);
    for (const row of rows) {
      row.vector.forEach((value, index) => {
        mean[index] += value;
      });
    }
    mean.forEach((value, index) => {
      mean[index] = value / rows.length;
    });
    return { id: movement.id, mean };
  });
}

function nearestCentroids(vector, centroids) {
  const ranked = centroids
    .map((centroid) => ({ id: centroid.id, distance: distance(vector, centroid.mean) }))
    .sort((left, right) => left.distance - right.distance);
  return ranked;
}

export function buildModel(samples, movements) {
  const named = movements.filter((movement) => movement.name.trim());
  const errors = [];
  for (const movement of named) {
    const count = samples.filter((sample) => sample.movementId === movement.id).length;
    if (count < MIN_SAMPLES) {
      errors.push(`“${movement.name}” needs ${MIN_SAMPLES - count} more captures.`);
    }
  }
  if (named.length < 2) errors.push('Add at least one movement to teach alongside rest.');
  if (errors.length > 0) return { ok: false, errors, model: null };

  const usable = samples.filter((sample) => named.some((movement) => movement.id === sample.movementId));
  const centroids = centroidsFor(usable, named);
  const misses = [];
  let spread = 0;
  for (const sample of usable) {
    const ranked = nearestCentroids(sample.vector, centroids);
    const best = ranked[0];
    const tied = ranked.filter((item) => Math.abs(item.distance - best.distance) < 1e-6);
    const own = ranked.find((item) => item.id === sample.movementId);
    spread = Math.max(spread, own?.distance ?? 0);
    if (tied.length !== 1 || tied[0].id !== sample.movementId) {
      misses.push({ expected: sample.movementId, got: tied[0].id });
    }
  }
  if (misses.length > usable.length * 0.2) {
    const pair = mostConfused(misses);
    const left = named.find((movement) => movement.id === pair.expected)?.name ?? 'one movement';
    const right = named.find((movement) => movement.id === pair.got)?.name ?? 'another movement';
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
      maxDistance: Math.max(0.45, spread * 3),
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
  if (!vector || !model?.centroids?.length) return { id: null, confidence: 0 };
  const ranked = nearestCentroids(vector, model.centroids);
  const best = ranked[0];
  const second = ranked[1];
  if (best.distance > model.maxDistance) return { id: null, confidence: 0 };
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
