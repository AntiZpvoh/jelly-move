export const MVP1_CLASSES = ['Neutral', 'RightArmUp', 'LeftArmUp'];
export const NEUTRAL_CLASS = 'Neutral';
export const MODEL_PATH = '/models/mvp1/right-left/';
export const PREVIEW_SIZE = 400;

export const UPPER_BODY_PARTS = [
  'nose',
  'leftShoulder',
  'rightShoulder',
  'leftElbow',
  'rightElbow',
  'leftWrist',
  'rightWrist',
];

export const previewOptions = {
  parts: UPPER_BODY_PARTS,
  keypointScore: 0.5,
  // Nose plus both shoulders is enough. A raised hand often leaves the square crop and drops the wrist.
  minReliableParts: 3,
  neutralClass: NEUTRAL_CLASS,
  neutralConfidence: 0.8,
  activationConfidence: 0.85,
};

export const triggerConfig = {
  neutralClass: NEUTRAL_CLASS,
  activationConfidence: 0.85,
  neutralConfidence: 0.8,
  activationHoldMs: 150,
  neutralHoldMs: 200,
  cooldownMs: 300,
  maxFrameGapMs: 250,
};

export const musicConfig = {
  volumeDb: -18,
  durationSeconds: 0.35,
  velocity: 0.55,
  transposeSemitones: 0,
};
