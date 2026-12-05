import './styles.css';
import * as Tone from 'tone';
import {
  activityIssues,
  addMovement,
  canPlay,
  movementNotes,
  removeMovement,
  renameMovement,
  setOctave,
} from './activity.js';
import { createActivityStore } from './activity-store.js';
import {
  backupFileName,
  backupPreview,
  backupResultMessage,
  createDeviceBackup,
  describeDeviceBackup,
  MAX_BACKUP_CHARS,
  restoreDeviceBackup,
} from './device-backup.js';
import { createAudioEngine } from './audio.js';
import { playbackDecision } from '@jelly-move/activity-runtime';
import {
  ACCEPTANCE,
  MIN_SAMPLES,
  REST_ID,
  acceptedPose,
  buildModel,
  featuresFromPose,
} from './body-model.js';
import { musicConfig, triggerConfig } from './config.js';
import { createPrepareView } from './design-ui.js';
import { paintPreview, PoseSession } from './pose.js';
import { createTrigger } from './trigger.js';

const CAMERA_READY = 'Each movement is captured. Press Capture to add more, or Redo to record one again.';

const view = createPrepareView(document);
const store = createActivityStore(window.localStorage);
const session = new PoseSession();
const audio = createAudioEngine(musicConfig, Tone);

let working = null;
let learned = { ok: false, errors: [], model: null };
let mode = null;
let captureId = null;
let captureGoal = MIN_SAMPLES;
let lastSampleAt = 0;
let runId = 0;
let opening = false;
let trigger = null;
let lastWall = 0;
let sessionActivity = null;
let sessionModel = null;
let sessionCounts = new Map();
let paused = false;
let countdownFor = null;
let countdownToken = 0;
let countdownTimer = 0;

function syncFromForm() {
  if (!working) return;
  const form = view.readNames();
  working = {
    ...working,
    name: form.name,
    volumeDb: form.volumeDb,
    strictness: form.strictness,
  };
  for (const [id, name] of Object.entries(form.names)) {
    working = renameMovement(working, id, name);
  }
}

function refreshLearn() {
  syncFromForm();
  const needsName = working.movements.some((movement) => (
    movement.id !== REST_ID && !movement.name.trim()
  ));
  learned = buildModel(working.samples, working.movements);
  view.setCounts(working);
  if (mode === 'teach') return;
  if (needsName) {
    view.setLearnStatus('Name this movement first.', 'wait');
    return;
  }
  if (learned.ok) {
    view.setLearnStatus(CAMERA_READY, 'ready');
    return;
  }
  view.setLearnStatus(learned.errors[0] || 'Show each movement to the camera.', 'wait');
}

function mappingOf(activity) {
  const mapping = {};
  for (const movement of activity.movements) {
    if (movement.id === REST_ID) continue;
    mapping[movement.id] = [...movement.notes];
  }
  return mapping;
}

function triggerFor(activity) {
  const bar = ACCEPTANCE[activity.strictness] ?? ACCEPTANCE.normal;
  return createTrigger({
    ...triggerConfig,
    neutralClass: REST_ID,
    activationConfidence: bar,
    neutralConfidence: bar,
  }, mappingOf(activity));
}

function movementById(id) {
  return working?.movements.find((movement) => movement.id === id) ?? null;
}

function replaceNotes(id, notes) {
  working = {
    ...working,
    movements: working.movements.map((movement) => (
      movement.id === id ? { ...movement, notes } : movement
    )),
  };
}

function remember(successText) {
  try {
    working = store.save(working);
    if (successText && view.step() === 4) view.setTryStatus('Saved. Press Done to leave.', 'ready');
    else if (successText) view.setMessage(successText);
  } catch (error) {
    view.setMessage(error instanceof Error ? error.message : 'This could not be saved.');
  }
}

function lensError(error) {
  const text = error instanceof Error ? error.message : '';
  if (/Allow the camera|cannot open the camera|did not load/.test(text)) return text;
  if (/model\.json|metadata|fetch|Failed|network/i.test(text)) {
    return 'Body tracking is not ready. Check your connection and try again.';
  }
  return text || 'The camera did not open.';
}

async function openLens() {
  if (session.hasCamera() && session.hasTracker()) {
    view.setMessage('');
    return;
  }
  view.setMessage('Opening the camera. The first time takes a moment.');
  const ready = session.hasTracker() ? Promise.resolve() : session.load();
  try {
    if (!session.hasCamera()) await session.openCamera();
    await ready;
  } catch (error) {
    ready.catch(() => {});
    session.releaseCamera();
    throw error;
  }
  view.setMessage('');
}

function beginLoop() {
  const id = ++runId;
  lastWall = performance.now();
  loop(id);
}

async function loop(id) {
  while (id === runId && mode) {
    const wall = performance.now();
    const gap = wall - lastWall;
    lastWall = wall;
    try {
      const frame = mode === 'preview' && view.step() === 4
        ? session.currentFrame()
        : await session.inferBody();
      if (!frame || id !== runId) continue;
      paintPreview(view.canvas, frame);
      const vector = frame.waiting ? null : featuresFromPose(frame.pose);
      const idle = Math.max(0, gap - (frame.inferenceMs ?? 0));
      if (mode === 'teach') teachFrame(vector);
      if (mode === 'try') tryFrame(vector, performance.now(), idle);
      if (mode === 'play') playFrame(vector, performance.now(), idle);
    } catch (error) {
      if (id === runId) halt(lensError(error));
      break;
    }
    await nextFrame();
  }
}

function teachFrame(vector) {
  const movement = movementById(captureId);
  if (!movement) return;
  if (!vector) {
    view.setSeen('Sit in the middle so both shoulders show.');
    return;
  }
  view.setSeen('I can see you. Hold this pose.');
  const now = performance.now();
  if (now - lastSampleAt < 200) return;
  lastSampleAt = now;
  const have = working.samples.filter((sample) => sample.movementId === captureId).length;
  if (have >= captureGoal) return;
  working.samples.push({ movementId: captureId, vector });
  const next = have + 1;
  view.setCounts(working);
  view.setLearnStatus(`Learning “${movement.name}” ${next} / ${captureGoal}`, 'wait');
  if (next >= captureGoal) finishCapture(movement.name);
}

function finishCapture(name) {
  keepPreviewLoop();
  refreshLearn();
  if (learned.ok) remember(`“${name}” is saved. These movements can be told apart.`);
  else if (learned.errors[0]?.includes('too alike')) remember(learned.errors[0]);
  else remember(`“${name}” is saved. Some movements still need to be taught.`);
}

function tryFrame(vector, now, idle) {
  if (!learned.model || !trigger) return;
  const result = vector
    ? acceptedPose(vector, learned.model, working.strictness)
    : { id: null, confidence: 0 };
  const predictions = result.id
    ? [{ className: result.id, probability: result.confidence }]
    : [];
  const outcome = trigger.processFrame(predictions, Boolean(vector), now, idle);
  if (!vector) {
    view.setTryStatus('I can’t see a person. Sit in the middle of the frame.', 'wait');
    return;
  }
  if (outcome.emitted) {
    const notes = movementById(outcome.emitted.className)?.notes ?? [];
    const name = movementById(outcome.emitted.className)?.name ?? 'this movement';
    const played = audio.play(notes, {
      duration: musicConfig.durationSeconds,
      velocity: musicConfig.velocity,
    });
    const decision = playbackDecision(played);
    view.setTryStatus(
      decision.count ? `“${name}” played ${notes.join(' ')}` : decision.cue,
      decision.tone,
    );
    return;
  }
  if (outcome.blocked === 'need-neutral') {
    const seen = movementById(outcome.seen)?.name ?? 'this movement';
    view.setTryStatus(`I see “${seen}”. Return to rest first.`, 'wait');
    return;
  }
  if (outcome.state === 'ARMED' || outcome.state === 'LOCKED') {
    view.setTryStatus(outcome.state === 'LOCKED' ? 'Ready for another movement.' : 'Ready for a movement.', 'ready');
    return;
  }
  view.setTryStatus('Return to rest first.', 'idle');
}

function namedMovement(id, activity = working) {
  return activity?.movements.find((movement) => movement.id === id) ?? null;
}

function playFrame(vector, now, idle) {
  if (!sessionModel || !trigger || paused || !sessionActivity) return;
  const result = vector
    ? acceptedPose(vector, sessionModel, sessionActivity.strictness)
    : { id: null, confidence: 0 };
  const predictions = result.id
    ? [{ className: result.id, probability: result.confidence }]
    : [];
  const outcome = trigger.processFrame(predictions, Boolean(vector), now, idle);
  if (!vector) {
    view.setWave(false);
    view.setPlayCue('Sit in the middle.', 'wait');
    view.setPlayDetail('Both shoulders need to show.');
    return;
  }
  if (outcome.emitted) {
    const movement = namedMovement(outcome.emitted.className, sessionActivity);
    const notes = movement?.notes ?? [];
    const played = audio.play(notes, {
      duration: musicConfig.durationSeconds,
      velocity: musicConfig.velocity,
    });
    const decision = playbackDecision(played);
    if (decision.count) {
      const times = (sessionCounts.get(outcome.emitted.className) ?? 0) + 1;
      sessionCounts.set(outcome.emitted.className, times);
      view.setPlayNote(notes.join(' '));
    }
    view.setWave(decision.count);
    view.setPlayCue(decision.cue, decision.tone);
    view.setPlayDetail('Return to your resting position');
    return;
  }
  if (outcome.state === 'LOCKED') return;
  view.setWave(false);
  if (outcome.blocked === 'need-neutral') {
    view.setPlayCue('Return to your resting position', 'wait');
    view.setPlayDetail('Then do a movement.');
    return;
  }
  if (outcome.state === 'ARMED') {
    view.setPlayCue('Ready for a movement.', 'ready');
    view.setPlayDetail('');
    return;
  }
  view.setPlayCue('Return to your resting position', 'idle');
  view.setPlayDetail('Then do a movement.');
}

async function startPlay(activity) {
  if (opening) return;
  const snapshot = structuredClone(activity);
  const ready = buildModel(snapshot.samples, snapshot.movements);
  if (!canPlay(snapshot) || !ready.model) {
    showLibrary('Finish this activity before playing.');
    return;
  }
  halt();
  working = null;
  sessionActivity = snapshot;
  sessionModel = ready.model;
  sessionCounts = new Map();
  paused = false;
  audio.setMuted(false);
  view.showPlay(snapshot);
  opening = true;
  try {
    await audio.unlock();
    audio.setVolume(snapshot.volumeDb ?? musicConfig.volumeDb);
    await openLens();
  } catch (error) {
    if (sessionActivity) {
      view.setPlayCue('The camera did not open.', 'wait');
      view.setPlayDetail(lensError(error));
    }
    return;
  } finally {
    opening = false;
  }
  if (!sessionActivity || !session.hasCamera()) {
    halt();
    return;
  }
  trigger = triggerFor(sessionActivity);
  mode = 'play';
  beginLoop();
}

function endPlay() {
  const activity = sessionActivity;
  const counts = sessionCounts;
  sessionActivity = null;
  sessionModel = null;
  paused = false;
  audio.setMuted(false);
  halt();
  if (!activity) {
    showLibrary();
    return;
  }
  view.showPlaySummary(activity, counts);
}

function cancelCountdown() {
  countdownToken += 1;
  countdownFor = null;
  window.clearTimeout(countdownTimer);
  view.setCountdown('');
}

function beginCountdown(movement) {
  const token = ++countdownToken;
  countdownFor = movement.id;
  let left = 5;
  view.setCountdown(String(left));
  view.setLearnStatus(`Get ready for “${movement.name}”.`, 'wait');
  const tick = () => {
    if (token !== countdownToken) return;
    left -= 1;
    if (left <= 0) {
      countdownFor = null;
      view.setCountdown('');
      if (!working || view.step() !== 2 || captureId !== movement.id) return;
      mode = 'teach';
      lastSampleAt = 0;
      view.setLearnStatus(`Hold “${movement.name}”.`, 'wait');
      return;
    }
    view.setCountdown(String(left));
    countdownTimer = window.setTimeout(tick, 1000);
  };
  countdownTimer = window.setTimeout(tick, 1000);
}

function halt(message) {
  cancelCountdown();
  mode = null;
  captureId = null;
  trigger = null;
  runId += 1;
  try {
    session.releaseCamera();
  } catch {
    // Shutting the camera off must not trap Save or Done.
  }
  try {
    paintPreview(view.canvas, null);
  } catch {
    // The preview can already be gone.
  }
  view.setRecording(null);
  view.setSeen('');
  if (message) view.setMessage(message);
}

function nextFrame() {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

function releaseLens() {
  if (mode || session.hasCamera()) halt();
}

function showsCamera(step = view.step()) {
  return step === 2 || step === 4;
}

function keepPreviewLoop() {
  cancelCountdown();
  captureId = null;
  view.setRecording(null);
  view.setSeen('');
  if (showsCamera() && session.hasCamera()) {
    mode = 'preview';
    return;
  }
  mode = null;
  runId += 1;
}

async function startPreview() {
  if (opening || !working || !showsCamera()) return;
  if ((mode === 'preview' || mode === 'teach' || mode === 'try') && session.hasCamera()) return;
  opening = true;
  try {
    await openLens();
  } catch (error) {
    const text = lensError(error);
    if (view.step() === 4) view.setTryStatus(text, 'wait');
    else view.setMessage(text);
    return;
  } finally {
    opening = false;
  }
  if (!working || !showsCamera()) {
    releaseLens();
    return;
  }
  if (mode === 'teach' || mode === 'try') return;
  mode = 'preview';
  beginLoop();
}

function goToStep(index) {
  if (!working) return;
  const done = index === 'done';
  const target = done ? view.step() : Number(index);
  const forward = done || target > view.step();
  syncFromForm();
  if (forward && !working.name.trim()) {
    view.setMessage('Give this activity a name.');
    releaseLens();
    view.showStep(0);
    return;
  }
  if (forward && (done || target > 1)) {
    const blocking = activityIssues(working).filter((issue) => !issue.startsWith('Give “'));
    if (blocking.length > 0) {
      view.setMessage(blocking[0]);
      releaseLens();
      view.showStep(1);
      return;
    }
  }
  if (done) {
    finishWizard();
    return;
  }
  const keepCamera = showsCamera(target) && showsCamera() && session.hasCamera();
  if (keepCamera && mode !== 'preview') {
    captureId = null;
    trigger = null;
    view.setRecording(null);
    view.setSeen('');
    audio.releaseAll();
    mode = 'preview';
  } else if (!keepCamera) {
    releaseLens();
  }
  view.setMessage('');
  view.showStep(target);
  if (target === 4) explainTry();
  if (showsCamera(target)) startPreview();
}

function explainTry() {
  refreshLearn();
  if (!learned.ok) {
    view.setTryStatus(learned.errors[0] || 'Teach the movements first.', 'wait');
    return;
  }
  const issue = activityIssues(working)[0];
  if (issue) {
    view.setTryStatus(issue, 'wait');
    return;
  }
  view.setTryStatus('Return to rest, then press Try.', 'ready');
}

function finishWizard() {
  const title = working.name.trim() || 'Untitled activity';
  halt();
  try {
    store.save(working);
    working = null;
    showLibrary(`“${title}” saved.`);
  } catch (error) {
    view.showEditor(4);
    view.setMessage(error instanceof Error ? error.message : 'This could not be saved.');
  }
}

function openActivity(activity) {
  halt();
  working = activity;
  view.fill(working);
  view.showEditor(0);
  view.setMessage('');
  view.setTryStatus('Teach the movements, then try them here.', 'idle');
  refreshLearn();
}

function showLibrary(message = '') {
  view.renderLibrary(store.list());
  view.setLibraryMessage(message);
  view.showLibrary();
}

view.newActivity.addEventListener('click', () => {
  openActivity(store.create());
});

document.querySelector('[data-back]').addEventListener('click', () => {
  if (!working) {
    showLibrary();
    return;
  }
  syncFromForm();
  const title = working.name.trim() || 'Untitled activity';
  halt();
  try {
    store.save(working);
    working = null;
    showLibrary(`“${title}” saved.`);
  } catch (error) {
    view.showEditor(view.step());
    view.setMessage(error instanceof Error ? error.message : 'This could not be saved.');
  }
});

view.save.addEventListener('click', () => {
  syncFromForm();
  remember('Saved. You can continue next time.');
});

view.stepNext.addEventListener('click', () => {
  if (view.step() === 4) goToStep('done');
  else goToStep(view.step() + 1);
});

view.stepBack.addEventListener('click', () => {
  goToStep(view.step() - 1);
});

view.stepNav.addEventListener('click', (event) => {
  const stepButton = event.target.closest('[data-step]');
  if (!stepButton) return;
  goToStep(Number(stepButton.dataset.step));
});

view.addMovement.addEventListener('click', () => {
  syncFromForm();
  working = addMovement(working);
  view.renderMovements(working);
  view.renderTeach(working);
  view.renderSounds(working);
  const inputs = view.movementList.querySelectorAll('[data-movement]');
  inputs[inputs.length - 1]?.focus();
  refreshLearn();
});

view.movementList.addEventListener('input', (event) => {
  const id = event.target.dataset?.movement;
  if (!id || !working) return;
  working = renameMovement(working, id, event.target.value);
  view.renderTeach(working);
  view.renderSounds(working);
  if (mode !== 'teach') refreshLearn();
});

view.movementList.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button || !working) return;
  const { id, action } = button.dataset;
  if (action === 'remove') {
    if (countdownFor === id) {
      cancelCountdown();
      captureId = null;
      view.setRecording(null);
    }
    if (mode === 'teach' && captureId === id) keepPreviewLoop();
    syncFromForm();
    working = removeMovement(working, id);
    view.renderMovements(working);
    view.renderTeach(working);
    view.renderSounds(working);
    refreshLearn();
  }
});

async function startCapture(id) {
  if (opening || !working) return;
  syncFromForm();
  const movement = movementById(id);
  if (!movement?.name.trim()) {
    view.setMessage('Name this movement first.');
    return;
  }
  if (countdownFor === id) {
    cancelCountdown();
    captureId = null;
    view.setRecording(null);
    refreshLearn();
    return;
  }
  if (countdownFor) cancelCountdown();
  if (mode === 'teach' && captureId === id) {
    keepPreviewLoop();
    refreshLearn();
    view.setMessage('Stopped here. What was captured is kept.');
    return;
  }
  const loopRunning = mode === 'preview' || mode === 'teach';
  if (mode === 'try') {
    mode = null;
    trigger = null;
    runId += 1;
    view.setRecording(null);
  }
  opening = true;
  try {
    await openLens();
  } catch (error) {
    view.setMessage(lensError(error));
    return;
  } finally {
    opening = false;
  }
  if (!working || view.step() !== 2) {
    releaseLens();
    return;
  }
  const have = working.samples.filter((sample) => sample.movementId === id).length;
  captureId = id;
  captureGoal = have >= MIN_SAMPLES ? have + MIN_SAMPLES : MIN_SAMPLES;
  mode = 'preview';
  view.setRecording(id);
  beginCountdown(movement);
  if (!loopRunning) beginLoop();
}

function redo(id) {
  if (countdownFor === id) {
    cancelCountdown();
    captureId = null;
    view.setRecording(null);
  }
  if (mode === 'teach' && captureId === id) keepPreviewLoop();
  working.samples = working.samples.filter((sample) => sample.movementId !== id);
  view.setCounts(working);
  refreshLearn();
  view.setMessage('This movement’s recording was cleared. You can capture it again.');
}

view.teachList.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button || !working) return;
  const { id, action } = button.dataset;
  if (action === 'capture') startCapture(id);
  if (action === 'redo') redo(id);
});

view.soundList.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button || !working) return;
  const id = button.dataset.sound || button.dataset.id;
  const movement = movementById(id);
  if (!movement) return;
  if (button.dataset.pitch) {
    const octave = Number(String(movement.notes[0] ?? 'C4').match(/(-?\d+)$/)?.[1] ?? 4);
    replaceNotes(id, movementNotes(movement.notes, button.dataset.pitch, octave));
    view.renderSounds(working);
    return;
  }
  if (button.dataset.octave) {
    replaceNotes(id, setOctave(movement.notes, Number(button.dataset.octave)));
    view.renderSounds(working);
    return;
  }
  if (button.dataset.action !== 'listen') return;
  try {
    await audio.unlock();
    audio.setVolume(Number(view.volume.value));
    const outcome = audio.play(movement.notes, {
      duration: musicConfig.durationSeconds,
      velocity: musicConfig.velocity,
    });
    view.setMessage(outcome.played ? `This is ${movement.notes.join(' ')}.` : 'Nothing played. Press Listen again.');
  } catch {
    view.setMessage('Sound is not ready. Press Listen again.');
  }
});

view.volume.addEventListener('input', () => {
  const value = Number(view.volume.value);
  if (working) working.volumeDb = value;
  audio.setVolume(value);
});

view.strictness.addEventListener('change', () => {
  if (!working) return;
  working.strictness = view.strictness.value;
  if (mode === 'try') {
    trigger = triggerFor(working);
    view.setTryStatus('Return to rest first.', 'idle');
  }
});

view.tryButton.addEventListener('click', async () => {
  if (!working) return;
  syncFromForm();
  refreshLearn();
  if (!learned.ok) {
    view.setTryStatus(learned.errors[0] || 'Teach the movements first.', 'wait');
    return;
  }
  const issues = activityIssues(working);
  if (issues.length > 0) {
    view.setTryStatus(issues[0], 'wait');
    return;
  }
  if (opening) return;
  const loopRunning = (mode === 'preview' || mode === 'try') && session.hasCamera();
  if (!loopRunning && mode) {
    mode = null;
    captureId = null;
    trigger = null;
    runId += 1;
    view.setRecording(null);
  }
  opening = true;
  try {
    await audio.unlock();
    audio.setVolume(working.volumeDb);
    await openLens();
  } catch (error) {
    view.setMessage(lensError(error));
    return;
  } finally {
    opening = false;
  }
  if (!working || view.step() !== 4) {
    releaseLens();
    return;
  }
  trigger = triggerFor(working);
  mode = 'try';
  view.setTryStatus('Return to rest. Once rest is steady, do a movement.', 'wait');
  if (!loopRunning) beginLoop();
});

view.stopTry.addEventListener('click', () => {
  if (mode !== 'try') return;
  trigger = null;
  audio.releaseAll();
  if (showsCamera() && session.hasCamera()) mode = 'preview';
  else {
    mode = null;
    runId += 1;
  }
  view.setTryStatus('Stopped. The camera is still on, so you can try again.', 'idle');
});

view.playBack.addEventListener('click', () => {
  sessionActivity = null;
  sessionModel = null;
  paused = false;
  audio.setMuted(false);
  halt();
  showLibrary();
});

view.playPause.addEventListener('click', () => {
  if (!sessionActivity || mode !== 'play') return;
  paused = !paused;
  view.setPaused(paused);
  if (paused) {
    audio.releaseAll();
    view.setWave(false);
    view.setPlayCue('Paused.', 'idle');
    view.setPlayDetail('Press Resume, then return to rest.');
    return;
  }
  trigger = triggerFor(sessionActivity);
  view.setPlayCue('Return to rest.', 'idle');
  view.setPlayDetail('');
});

function toggleMute() {
  if (!sessionActivity) return;
  const next = !audio.isMuted();
  audio.setMuted(next);
  view.setMuted(next);
}

view.playMute.addEventListener('click', toggleMute);
view.playSpeaker.addEventListener('click', toggleMute);

view.playStop.addEventListener('click', () => {
  if (sessionActivity) endPlay();
});

view.playStrictness.addEventListener('change', () => {
  if (!sessionActivity) return;
  const value = view.playStrictness.value;
  sessionActivity = { ...sessionActivity, strictness: value };
  if (mode === 'play' && !paused) trigger = triggerFor(sessionActivity);
  view.setPlayDetail('Match updated. Return to rest.');
  const stored = store.list().find((item) => item.id === sessionActivity.id);
  if (!stored) return;
  try {
    store.save({ ...stored, strictness: value });
  } catch (error) {
    view.setPlayDetail(error instanceof Error ? error.message : 'This could not be saved.');
  }
});

let pendingCopy = null;

function downloadBackup(backup) {
  const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = backupFileName(backup.exportedAt);
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

view.saveCopy.addEventListener('click', () => {
  const backup = createDeviceBackup(window.localStorage);
  downloadBackup(backup);
  view.setLibraryMessage('A copy was saved. Keep that file private. It can include poses recorded on this device.');
});

view.bringCopy.addEventListener('click', () => {
  view.copyFile.click();
});

view.copyFile.addEventListener('change', async () => {
  const [file] = view.copyFile.files ?? [];
  view.copyFile.value = '';
  if (!file) return;
  if (file.size > MAX_BACKUP_CHARS) {
    view.setLibraryMessage('This copy is too large to bring back.');
    return;
  }
  let text;
  try {
    text = await file.text();
  } catch {
    view.setLibraryMessage('This file could not be read.');
    return;
  }
  let description;
  try {
    description = describeDeviceBackup(text);
  } catch (error) {
    view.setLibraryMessage(error instanceof Error ? error.message : 'This file is not a Jelly Move copy.');
    return;
  }
  pendingCopy = text;
  view.showCopyDialog(backupPreview(description), description.names.length > 0);
});

view.confirmCopy.addEventListener('click', () => {
  const text = pendingCopy;
  pendingCopy = null;
  view.closeCopyDialog();
  if (!text) return;
  try {
    const result = restoreDeviceBackup(window.localStorage, text);
    showLibrary(backupResultMessage(result));
  } catch (error) {
    showLibrary(error instanceof Error ? error.message : 'This file is not a Jelly Move copy.');
  }
});

view.cancelCopy.addEventListener('click', () => {
  pendingCopy = null;
  view.closeCopyDialog();
});

document.querySelector('#copy-dialog').addEventListener('close', () => {
  pendingCopy = null;
  if (!document.querySelector('#library-view').hidden) view.bringCopy.focus();
});

view.activityList.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const { id, action } = button.dataset;
  if (action === 'play') {
    const found = store.list().find((item) => item.id === id);
    if (found) startPlay(found);
    return;
  }
  if (action === 'open') {
    const found = store.list().find((item) => item.id === id);
    if (found) openActivity(found);
  }
  if (action === 'delete') {
    if (!view.takeDelete(id)) {
      view.markDelete(id);
      return;
    }
    store.remove(id);
    showLibrary('Deleted.');
  }
});

paintPreview(view.canvas, null);
showLibrary();
