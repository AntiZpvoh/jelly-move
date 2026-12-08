import { z } from 'zod';

export const FEATURE_VERSION = 'shoulder-normalized-52-v1';
export const TRACKER_ID = 'mediapipe-pose-full';
export const DEFAULT_TRACKER_ASSET = 'pose-landmarker-full-5134a3aa';
export const MAX_TEMPLATE_CHARS = 64 * 1024;
export const REST_MOVEMENT_ID = 'rest';
export const MAX_SAMPLES_PER_MOVEMENT = 32;

const TAGS = ['upper-limb', 'lower-limb', 'seated', 'standing', 'soft-synth'];
const GOALS = ['active-participation', 'range-of-motion'];
const COVERS = ['lavender-waves'];
const TEMPLATE_PRIVATE = new Set([
  'samples',
  'vector',
  'vectors',
  'landmarks',
  'landmark',
  'image',
  'video',
  'photo',
  'participant',
  'participantName',
  'diagnosis',
]);
const CALIBRATION_PRIVATE = new Set([
  'landmarks',
  'landmark',
  'image',
  'video',
  'photo',
  'participant',
  'participantName',
  'diagnosis',
]);

const plain = (max) => z.string().max(max).refine(
  (value) => !/[<>]/.test(value) && !/javascript:/i.test(value) && !/https?:\/\//i.test(value),
  'Use plain words only.',
);

const outputSchema = z.object({
  instrument: z.enum(['soft-synth', 'guitar-pluck', 'guitar-acoustic', 'guitar-nylon']),
  style: z.enum(['block', 'single-note', 'block-chord', 'strum', 'arpeggio']),
  notes: z.array(z.string().regex(/^[A-G](#)?[2-5]$/)).min(1).max(6),
  durationSeconds: z.number().finite().min(0.1).max(3),
  velocity: z.number().finite().min(0.05).max(0.8),
  direction: z.enum(['forward', 'reverse']).optional(),
  intervalMs: z.number().finite().min(10).max(350).optional(),
  chord: z.enum(['C', 'G', 'Am', 'Em', 'D', 'A', 'E', 'A7', 'B7', 'E7']).optional(),
}).strict();

const COVER = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const centroidSchema = z.object({
  id: z.string().min(1).max(80),
  mean: z.array(z.number().finite()).length(52),
}).strict();

const movementSchema = z.object({
  id: z.string().min(1).max(80),
  name: plain(100),
  instruction: plain(400),
  output: outputSchema.nullable(),
}).strict();

const recognitionSchema = z.object({
  kind: z.literal('demonstration-centroid'),
  featureVersion: z.literal(FEATURE_VERSION),
  tracker: z.literal(TRACKER_ID),
  strictness: z.enum(['loose', 'normal', 'strict']),
  model: z.object({
    maxDistance: z.number().finite().positive().max(100),
    centroids: z.array(centroidSchema).min(2).max(16),
  }).strict().optional(),
}).strict();

const templateSchema = z.object({
  schemaVersion: z.literal(1),
  runtimeContractVersion: z.literal(1),
  title: plain(100),
  description: plain(1000),
  instructions: plain(4000),
  tags: z.array(z.enum(TAGS)).max(8),
  suggestedGoals: z.array(z.enum(GOALS)).max(8),
  recognition: recognitionSchema,
  trigger: z.object({
    kind: z.literal('discrete'),
    policy: z.literal('legacy-switchable'),
    activationHoldMs: z.literal(150),
    restHoldMs: z.literal(200),
    cooldownMs: z.literal(300),
    maxFrameGapMs: z.literal(250),
  }).strict(),
  movements: z.array(movementSchema).max(16),
  audio: z.object({
    volumeDb: z.number().finite().min(-45).max(-6),
  }).strict(),
  coverPreset: z.enum(COVERS),
  cover: z.string().max(48000).optional(),
}).strict();

const sampleSchema = z.object({
  movementId: z.string().min(1).max(80),
  vector: z.array(z.number().finite()).length(52),
}).strict().superRefine((sample, context) => {
  for (let index = 3; index < sample.vector.length; index += 4) {
    const mask = sample.vector[index];
    if (mask !== 0 && mask !== 1) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'A captured pose is not usable.' });
      return;
    }
  }
});

const calibrationSchema = z.object({
  id: z.string().min(1).max(80),
  activityId: z.string().min(1).max(80),
  versionId: z.string().min(1).max(80).nullable(),
  movementSignature: z.string().min(1).max(80),
  featureVersion: z.literal(FEATURE_VERSION),
  trackerAssetVersion: z.string().min(1).max(80),
  createdAt: z.string().min(1).max(40),
  samples: z.array(sampleSchema).max(16 * MAX_SAMPLES_PER_MOVEMENT),
}).strict();

export function privateFieldPaths(value, forbidden, path = '') {
  if (!value || typeof value !== 'object') return [];
  const found = [];
  const entries = Array.isArray(value) ? [...value.entries()] : Object.entries(value);
  for (const [key, child] of entries) {
    const here = path ? `${path}.${key}` : String(key);
    if (!Array.isArray(value) && forbidden.has(String(key))) found.push(here);
    found.push(...privateFieldPaths(child, forbidden, here));
  }
  return found;
}

export function movementSignature(template) {
  const body = {
    featureVersion: template.recognition.featureVersion,
    tracker: template.recognition.tracker,
    kind: template.recognition.kind,
    strictness: template.recognition.strictness,
    movements: template.movements.map((movement) => ({
      id: movement.id,
      instruction: movement.instruction,
    })),
  };
  return fnv1a(JSON.stringify(body));
}

export function parseTemplate(input, mode = 'publish') {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['This activity could not be read.'] };
  }
  if (JSON.stringify(input).length > MAX_TEMPLATE_CHARS) {
    return { ok: false, errors: ['This activity is too large.'] };
  }
  if (privateFieldPaths(input, TEMPLATE_PRIVATE).length > 0) {
    return { ok: false, errors: ['This activity contains information that cannot be shared.'] };
  }
  const parsed = templateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: fromZod(parsed.error) };
  const semantic = templateIssues(parsed.data, mode);
  if (semantic.length > 0) return { ok: false, errors: semantic };
  return { ok: true, errors: [], value: parsed.data };
}

export function parseCalibration(input, movementIds = null) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['These captures could not be read.'] };
  }
  if (privateFieldPaths(input, CALIBRATION_PRIVATE).length > 0) {
    return { ok: false, errors: ['These captures contain information that stays off the activity.'] };
  }
  const parsed = calibrationSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: ['These captures could not be read.'] };
  const counts = new Map();
  for (const sample of parsed.data.samples) {
    if (movementIds && !movementIds.includes(sample.movementId)) {
      return { ok: false, errors: ['A captured pose does not match a movement.'] };
    }
    counts.set(sample.movementId, (counts.get(sample.movementId) ?? 0) + 1);
  }
  for (const count of counts.values()) {
    if (count > MAX_SAMPLES_PER_MOVEMENT) {
      return { ok: false, errors: ['Too many captures for one movement.'] };
    }
  }
  return { ok: true, errors: [], value: parsed.data };
}

export function calibrationReady(calibration, movementIds) {
  const counts = new Map(movementIds.map((id) => [id, 0]));
  for (const sample of calibration.samples) {
    if (!counts.has(sample.movementId)) return false;
    counts.set(sample.movementId, counts.get(sample.movementId) + 1);
  }
  return [...counts.values()].every((count) => count >= 8);
}

function templateIssues(template, mode) {
  const issues = [];
  if (mode === 'publish' && template.title.trim().length === 0) issues.push('Give the activity a name.');
  const rests = template.movements.filter((movement) => movement.id === REST_MOVEMENT_ID);
  if (rests.length !== 1) issues.push('An activity needs one resting pose.');
  const ids = new Set();
  const names = new Set();
  for (const movement of template.movements) {
    if (ids.has(movement.id)) issues.push('Each movement needs its own id.');
    ids.add(movement.id);
    if (movement.id === REST_MOVEMENT_ID) {
      if (movement.output !== null) issues.push('Rest stays silent.');
      continue;
    }
    const name = movement.name.trim();
    if (mode === 'publish' && !name) issues.push('Every movement needs a name.');
    if (name.toLowerCase() === 'rest') {
      issues.push('Rest is already used. Give the other movement a different name.');
    }
    const key = name.toLowerCase();
    if (name && names.has(key)) issues.push(`“${name}” is used twice.`);
    if (name) names.add(key);
    if (mode === 'publish' && movement.output == null) {
      issues.push(`Give “${name || 'this movement'}” a sound.`);
    }
  }
  if (mode === 'publish') {
    const playable = template.movements.filter((movement) => (
      movement.id !== REST_MOVEMENT_ID && movement.name.trim()
    ));
    if (playable.length === 0) issues.push('Add one movement the participant can do.');
    const model = template.recognition.model;
    const centroidIds = new Set(model?.centroids?.map((centroid) => centroid.id) ?? []);
    if (!model || template.movements.some((movement) => !centroidIds.has(movement.id))) {
      issues.push('Teach the movements before sharing.');
    }
  }
  if (template.cover && !COVER.test(template.cover)) issues.push('Use a smaller picture.');
  return [...new Set(issues)];
}

function fromZod(error) {
  const messages = error.issues.map((issue) => {
    if (issue.code === 'unrecognized_keys') return 'This activity contains information that cannot be shared.';
    if (issue.message === 'Use plain words only.') return issue.message;
    if (issue.message === 'A captured pose is not usable.') return issue.message;
    return 'This activity could not be read.';
  });
  return [...new Set(messages)];
}

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
