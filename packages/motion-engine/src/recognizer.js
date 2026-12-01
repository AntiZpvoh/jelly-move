import { acceptedPose, buildModel, featuresFromPose } from './body-model.js';

export function createRecognizer(samples, movements, strictness = 'normal') {
  const learned = buildModel(samples, movements);
  return {
    ok: learned.ok,
    errors: learned.errors,
    classify(frame) {
      if (!learned.ok) return { id: null, confidence: 0 };
      const vector = Array.isArray(frame?.vector)
        ? frame.vector
        : featuresFromPose(frame?.pose ?? null);
      return acceptedPose(vector, learned.model, strictness);
    },
    reset() {},
  };
}
