export function bestPrediction(predictions) {
  if (!Array.isArray(predictions) || predictions.length === 0) return null;
  return predictions.reduce((best, item) => (
    item.probability > best.probability ? item : best
  ));
}

export function assessTracking(pose, options) {
  if (!pose || !Array.isArray(pose.keypoints) || pose.keypoints.length === 0) {
    return { ok: false, reason: 'no-person', reliableParts: 0, meanScore: 0 };
  }

  const watched = pose.keypoints.filter((point) => options.parts.includes(point.part));
  if (watched.length === 0) {
    return { ok: false, reason: 'no-person', reliableParts: 0, meanScore: 0 };
  }

  const meanScore = watched.reduce((sum, point) => sum + (Number(point.score) || 0), 0) / watched.length;
  const reliableParts = watched.filter((point) => (Number(point.score) || 0) >= options.keypointScore).length;
  if (reliableParts < options.minReliableParts) {
    return { ok: false, reason: 'low-keypoints', reliableParts, meanScore };
  }
  return { ok: true, reason: 'ok', reliableParts, meanScore };
}

export function interpretFrame(frame, options) {
  const tracking = assessTracking(frame.pose, options);
  const best = bestPrediction(frame.predictions);
  if (!tracking.ok) {
    return { status: tracking.reason, tracking, best, accepted: null };
  }
  if (!best) {
    return { status: 'no-prediction', tracking, best: null, accepted: null };
  }
  const threshold = best.className === options.neutralClass
    ? options.neutralConfidence
    : options.activationConfidence;
  if (!Number.isFinite(best.probability) || best.probability < threshold) {
    return { status: 'low-confidence', tracking, best, accepted: null, threshold };
  }
  return {
    status: 'classified',
    tracking,
    best,
    accepted: best.className,
    threshold,
  };
}

export function compareLabels(labels, required) {
  const present = new Set(labels);
  const missing = required.filter((name) => !present.has(name));
  const extra = labels.filter((name) => !required.includes(name));
  return { missing, extra, complete: missing.length === 0 };
}

export function orderedClassNames(labels, required) {
  const extras = (labels ?? []).filter((name) => !required.includes(name));
  return [...required, ...extras];
}

export function judgeSample(expected, interpretation) {
  const matched = interpretation?.status === 'classified' && interpretation.accepted === expected;
  return {
    expected,
    predicted: interpretation?.best?.className ?? null,
    probability: interpretation?.best?.probability ?? null,
    status: interpretation?.status ?? 'no-prediction',
    trackingOk: Boolean(interpretation?.tracking?.ok),
    matched,
  };
}

export function summarizeSamples(samples, classes) {
  return classes.map((className) => {
    const rows = samples.filter((sample) => sample.expected === className);
    const correct = rows.filter((sample) => sample.matched).length;
    return { className, total: rows.length, correct };
  });
}
