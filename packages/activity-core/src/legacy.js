import {
  DEFAULT_TRACKER_ASSET,
  FEATURE_VERSION,
  REST_MOVEMENT_ID,
  TRACKER_ID,
  movementSignature,
} from './schema.js';

export function splitLegacyActivity(activity, {
  trackerAssetVersion = DEFAULT_TRACKER_ASSET,
  id = crypto.randomUUID(),
} = {}) {
  const samples = [];
  let droppedSamples = 0;
  for (const sample of Array.isArray(activity?.samples) ? activity.samples : []) {
    if (!usableSample(sample)) {
      droppedSamples += 1;
      continue;
    }
    samples.push({
      movementId: sample.movementId,
      vector: sample.vector.slice(),
    });
  }
  const movements = (Array.isArray(activity?.movements) ? activity.movements : []).map(toMovement);
  const template = {
    schemaVersion: 1,
    runtimeContractVersion: 1,
    title: cleanTitle(activity?.name),
    description: '',
    instructions: 'Play the trained movements. You do not need to teach them again.',
    tags: [],
    suggestedGoals: [],
    recognition: {
      kind: 'demonstration-centroid',
      featureVersion: FEATURE_VERSION,
      tracker: TRACKER_ID,
      strictness: ['loose', 'normal', 'strict'].includes(activity?.strictness) ? activity.strictness : 'normal',
    },
    trigger: {
      kind: 'discrete',
      policy: 'legacy-switchable',
      activationHoldMs: 150,
      restHoldMs: 200,
      cooldownMs: 300,
      maxFrameGapMs: 250,
    },
    movements,
    audio: {
      volumeDb: finiteIn(activity?.volumeDb, -45, -6) ? activity.volumeDb : -18,
    },
    coverPreset: 'lavender-waves',
  };
  const calibration = {
    id,
    activityId: typeof activity?.id === 'string' && activity.id ? activity.id : id,
    versionId: null,
    movementSignature: movementSignature(template),
    featureVersion: FEATURE_VERSION,
    trackerAssetVersion,
    createdAt: typeof activity?.updatedAt === 'string' ? activity.updatedAt : new Date().toISOString(),
    samples,
  };
  return { template, calibration, droppedSamples };
}

function toMovement(movement) {
  const id = movement?.id === REST_MOVEMENT_ID ? REST_MOVEMENT_ID : String(movement?.id ?? '');
  const name = typeof movement?.name === 'string' ? movement.name : '';
  const notes = playableNotes(movement?.notes);
  return {
    id,
    name,
    instruction: id === REST_MOVEMENT_ID
      ? 'Return to a comfortable resting pose.'
      : (name.trim() || 'Move within a comfortable range.'),
    output: id === REST_MOVEMENT_ID || notes.length === 0 ? null : movementOutput(movement, notes),
  };
}

function playableNotes(notes) {
  if (!Array.isArray(notes)) return [];
  return notes.filter((note) => typeof note === 'string' && /^[A-G](#)?[2-5]$/.test(note)).slice(0, 6);
}

function movementOutput(movement, notes) {
  const sound = movement?.sound;
  const style = sound?.style === 'block' ? 'block-chord' : sound?.style;
  const resolved = style || (notes.length > 1 ? 'arpeggio' : 'single-note');
  const output = {
    instrument: sound?.instrumentId === 'soft-synth'
      ? 'soft-synth'
      : (sound?.instrumentId === 'guitar-nylon' ? 'guitar-nylon' : 'guitar-acoustic'),
    style: resolved,
    notes,
    durationSeconds: finiteIn(sound?.durationSeconds, 0.1, 3) ? sound.durationSeconds : 0.8,
    velocity: finiteIn(sound?.velocity, 0.05, 0.8) ? sound.velocity : 0.55,
  };
  if (resolved === 'strum' || resolved === 'arpeggio') {
    output.direction = sound?.direction === 'reverse' ? 'reverse' : 'forward';
    output.intervalMs = finiteIn(sound?.intervalMs, 10, 350)
      ? sound.intervalMs
      : (resolved === 'strum' ? 30 : 150);
  }
  if (typeof sound?.chord === 'string' && ['C', 'G', 'Am', 'Em', 'D', 'A', 'E', 'A7', 'B7', 'E7'].includes(sound.chord)) {
    output.chord = sound.chord;
  }
  return output;
}

function cleanTitle(name) {
  const title = typeof name === 'string' ? name.trim() : '';
  return title.slice(0, 100) || 'Untitled activity';
}

function usableSample(sample) {
  if (!sample || typeof sample.movementId !== 'string' || !sample.movementId) return false;
  if (!Array.isArray(sample.vector) || sample.vector.length !== 52) return false;
  for (let index = 0; index < sample.vector.length; index += 1) {
    const value = sample.vector[index];
    if (typeof value !== 'number' || !Number.isFinite(value)) return false;
    if (index % 4 === 3 && value !== 0 && value !== 1) return false;
  }
  return true;
}

function finiteIn(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}
