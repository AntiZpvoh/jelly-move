import { activityIssues, canPlay } from '../../../src/activity.js';
import { activeModel, buildModel, refineModel, usableModel } from '../../../src/body-model.js';

export const CAMERA_READY = 'Each movement is captured. Press Capture to add more, or Redo to record one again.';

export function tryView({ vector, outcome, name, notes, decision }) {
  if (!vector) {
    return { text: 'I can’t see a person. Sit in the middle of the frame.', tone: 'wait' };
  }
  if (outcome.emitted) {
    return {
      text: decision.count ? `“${name}” played ${notes.join(' ')}` : decision.cue,
      tone: decision.tone,
    };
  }
  if (outcome.blocked === 'need-neutral') {
    return { text: `I see “${name}”. Return to rest first.`, tone: 'wait' };
  }
  if (outcome.state === 'ARMED') return { text: 'Ready for a movement.', tone: 'ready' };
  if (outcome.state === 'LOCKED') return { text: 'Ready for another movement.', tone: 'ready' };
  return { text: 'Return to rest first.', tone: 'idle' };
}

export function playView({ vector, outcome, decision, notes }) {
  if (!vector) {
    return {
      cue: 'Sit in the middle.',
      tone: 'wait',
      detail: 'Both shoulders need to show.',
      wave: false,
    };
  }
  if (outcome.emitted) {
    return {
      cue: decision.cue,
      tone: decision.tone,
      detail: 'Return to your resting position',
      wave: Boolean(decision.count),
      note: decision.count ? notes.join(' ') : '',
      count: Boolean(decision.count),
    };
  }
  if (outcome.state === 'LOCKED') return { keep: true };
  if (outcome.blocked === 'need-neutral') {
    return {
      cue: 'Return to your resting position',
      tone: 'wait',
      detail: 'Then do a movement.',
      wave: false,
    };
  }
  if (outcome.state === 'ARMED') {
    return {
      cue: 'Ready for a movement.',
      tone: 'ready',
      detail: '',
      wave: false,
    };
  }
  return {
    cue: 'Return to your resting position',
    tone: 'idle',
    detail: 'Then do a movement.',
    wave: false,
  };
}

export function tryPrompt(activity) {
  const learned = activeModel(activity);
  if (!learned.model) {
    return { text: learned.errors[0] || 'Teach the movements first.', tone: 'wait' };
  }
  const issue = activityIssues(activity)[0];
  if (issue) return { text: issue, tone: 'wait' };
  return { text: 'Return to rest, then press Try.', tone: 'ready' };
}

export function cameraStatus(activity, capture, restId) {
  if (capture?.phase === 'countdown') {
    return { text: `Get ready for “${capture.name}”.`, tone: 'wait' };
  }
  if (capture?.phase === 'hold') return { text: capture.text, tone: 'wait' };
  const needsName = activity.movements.some((movement) => (
    movement.id !== restId && !movement.name.trim()
  ));
  if (needsName) return { text: 'Name this movement first.', tone: 'wait' };
  if (usableModel(activity.priorModel)) {
    const refined = refineModel(activity.priorModel, activity.samples, activity.movements);
    if (!refined.ok) return { text: refined.errors[0] || 'Show each movement to the camera.', tone: 'wait' };
    return {
      text: 'These movements are already learned. Show one again so it is recognized more clearly.',
      tone: 'ready',
    };
  }
  const learned = buildModel(activity.samples, activity.movements);
  if (learned.ok) return { text: CAMERA_READY, tone: 'ready' };
  return { text: learned.errors[0] || 'Show each movement to the camera.', tone: 'wait' };
}

export function libraryDetail(activity, restId) {
  const names = activity.movements
    .filter((movement) => movement.id === restId || movement.name.trim())
    .map((movement) => (movement.id === restId ? 'Rest' : movement.name.trim()));
  const learned = buildModel(activity.samples, activity.movements);
  const progress = canPlay(activity)
    ? 'Ready to play'
    : (learned.ok || usableModel(activity.model) ? 'Add a sound before playing' : 'Not taught yet');
  return `${names.join(', ') || 'No movements yet'} · ${progress}`;
}

export function captureLabel(have, minimum) {
  return have >= minimum ? `Captured ${have}` : `Captured ${have} of ${minimum}`;
}

export function savedCaptureMessage(name, learned) {
  if (learned.ok) return `“${name}” is saved. These movements can be told apart.`;
  if (learned.errors[0]?.includes('too alike')) return learned.errors[0];
  return `“${name}” is saved. Some movements still need to be taught.`;
}
