import { activityIssues } from '../../../src/activity.js';

export const STEP_IDS = ['name', 'movements', 'camera', 'sound', 'try'];

export const STEP_COPY = [
  ['Name this activity', 'Give it a short name you will recognize later.'],
  ['Choose the movements', 'Rest is the pose they return to after every movement. Name the others in words the participant understands.'],
  ['Show the camera', 'Press Capture, then hold the pose. About two seconds is enough. The picture is not saved.'],
  ['Add a sound', 'Rest stays silent. Choose a note, chord, strum, or arpeggio. You can listen first.'],
  ['Try it', 'Return to rest, then do a movement. A different movement can play next. The same one plays again after rest.'],
];

export function forwardBlock(activity, fromId, toId) {
  const from = STEP_IDS.indexOf(fromId);
  const to = toId === 'done' ? STEP_IDS.length : STEP_IDS.indexOf(toId);
  if (from < 0 || to < 0 || to <= from) return null;
  if (!activity.name.trim()) {
    return { step: 'name', message: 'Give this activity a name.' };
  }
  if (to > 1) {
    const blocking = activityIssues(activity).filter((issue) => !issue.startsWith('Give “'));
    if (blocking.length > 0) return { step: 'movements', message: blocking[0] };
  }
  return null;
}
