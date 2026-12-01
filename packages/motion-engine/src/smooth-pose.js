const MIN_CUTOFF = 1;
const BETA = 0.01;
const DERIVATIVE_CUTOFF = 1;
const SHOULDER_LEFT = 11;
const SHOULDER_RIGHT = 12;
const VISIBLE = 0.5;

function smoothingAlpha(cutoff, dt) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

function createChannel() {
  let hat = null;
  let rate = 0;
  let previous = null;
  return {
    filter(value, dt) {
      if (hat == null || previous == null) {
        hat = value;
        previous = value;
        rate = 0;
        return value;
      }
      const derivative = (value - previous) / dt;
      const derivativeAlpha = smoothingAlpha(DERIVATIVE_CUTOFF, dt);
      rate = derivativeAlpha * derivative + (1 - derivativeAlpha) * rate;
      const cutoff = MIN_CUTOFF + BETA * Math.abs(rate);
      const alpha = smoothingAlpha(cutoff, dt);
      hat = alpha * value + (1 - alpha) * hat;
      previous = value;
      return hat;
    },
  };
}

export function createPoseSmoother() {
  const channels = new Map();
  let lastTime = null;

  function channel(key) {
    if (!channels.has(key)) channels.set(key, createChannel());
    return channels.get(key);
  }

  function smoothList(points, prefix, dt, axes) {
    return (points ?? []).map((point, index) => {
      if (!point) return point;
      const next = { ...point };
      for (const axis of axes) {
        next[axis] = channel(`${prefix}:${index}:${axis}`).filter(point[axis] ?? 0, dt);
      }
      return next;
    });
  }

  return {
    reset() {
      channels.clear();
      lastTime = null;
    },
    smooth(worldLandmarks, imageLandmarks, timeMs) {
      const left = worldLandmarks?.[SHOULDER_LEFT];
      const right = worldLandmarks?.[SHOULDER_RIGHT];
      if (!left || !right || (left.visibility ?? 0) < VISIBLE || (right.visibility ?? 0) < VISIBLE) {
        this.reset();
        return { worldLandmarks, imageLandmarks };
      }
      const dt = lastTime == null ? (1 / 30) : Math.max((timeMs - lastTime) / 1000, 0.001);
      lastTime = timeMs;
      return {
        worldLandmarks: smoothList(worldLandmarks, 'world', dt, ['x', 'y', 'z']),
        imageLandmarks: smoothList(imageLandmarks, 'image', dt, ['x', 'y']),
      };
    },
  };
}
