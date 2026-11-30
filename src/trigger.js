function bestPrediction(predictions) {
  if (!Array.isArray(predictions) || predictions.length === 0) return null;
  return predictions.reduce((best, item) => (
    item.probability > best.probability ? item : best
  ));
}

function isPlayable(mapping, className) {
  return Array.isArray(mapping?.[className]) && mapping[className].length > 0;
}

export function createTrigger(config, mapping) {
  let state = 'WAIT_NEUTRAL';
  let candidate = null;
  let latched = null;
  let since = 0;
  let lastFrame = Number.NEGATIVE_INFINITY;
  let lastTrigger = Number.NEGATIVE_INFINITY;

  function reset() {
    state = 'WAIT_NEUTRAL';
    candidate = null;
    latched = null;
    since = 0;
    lastFrame = Number.NEGATIVE_INFINITY;
    lastTrigger = Number.NEGATIVE_INFINITY;
  }

  function processFrame(predictions, trackingOk, now, gapMs = now - lastFrame) {
    let emitted = null;
    if (!trackingOk || gapMs > config.maxFrameGapMs) {
      state = 'WAIT_NEUTRAL';
      candidate = null;
      latched = null;
    }
    lastFrame = now;
    if (!trackingOk || !predictions?.length) {
      candidate = null;
      return { state, emitted };
    }

    const best = bestPrediction(predictions);
    const neutral = best.className === config.neutralClass;
    const playable = isPlayable(mapping, best.className);
    const threshold = neutral ? config.neutralConfidence : config.activationConfidence;
    const accepted = (neutral || playable) && best.probability >= threshold;
    if (!accepted) {
      if (candidate !== best.className) candidate = null;
      return { state, emitted, blocked: null, seen: null };
    }

    if (candidate !== best.className) {
      candidate = best.className;
      since = now;
    }
    const stableMs = now - since;
    const cooled = now - lastTrigger >= config.cooldownMs;
    const differentMove = state === 'LOCKED' && best.className !== latched;
    if (neutral && stableMs >= config.neutralHoldMs && cooled) {
      state = 'ARMED';
      latched = null;
    } else if (
      playable
      && cooled
      && stableMs >= config.activationHoldMs
      && (state === 'ARMED' || differentMove)
    ) {
      state = 'LOCKED';
      latched = best.className;
      lastTrigger = now;
      emitted = {
        className: best.className,
        probability: best.probability,
        at: now,
      };
    }
    const blocked = !emitted
      && playable
      && state === 'WAIT_NEUTRAL'
      && stableMs >= config.activationHoldMs
      ? 'need-neutral'
      : null;
    return {
      state,
      emitted,
      blocked,
      seen: blocked ? best.className : null,
    };
  }

  return {
    get state() {
      return state;
    },
    reset,
    processFrame,
  };
}
