import { MIN_SAMPLES, REST_ID, buildModel } from './body-model.js';
import { canPlay, displayName, octaveOf, pitchOf } from './activity.js';

const PITCHES = [
  ['C', 'C'],
  ['D', 'D'],
  ['E', 'E'],
  ['G', 'G'],
  ['A', 'A'],
];

const OCTAVES = [
  [3, 'Low'],
  [4, 'Middle'],
  [5, 'High'],
];

const STEP_COPY = [
  ['Name this activity', 'Give it a short name you will recognize later.'],
  ['Choose the movements', 'Rest is the pose they return to after every movement. Name the others in words the participant understands.'],
  ['Show the camera', 'Press Capture, then hold the pose. About two seconds is enough. The picture is not saved.'],
  ['Add a sound', 'Rest stays silent. Choose a note, chord, strum, or arpeggio. You can listen first.'],
  ['Try it', 'Return to rest, then do a movement. A different movement can play next. The same one plays again after rest.'],
];

export function createPrepareView(document) {
  const pageTitle = document.querySelector('#page-title');
  const pageLede = document.querySelector('#page-lede');
  const libraryView = document.querySelector('#library-view');
  const editorView = document.querySelector('#editor-view');
  const playView = document.querySelector('#play-view');
  const libraryActions = document.querySelector('#library-actions');
  const editorActions = document.querySelector('#editor-actions');
  const playCue = document.querySelector('#play-cue');
  const playDetail = document.querySelector('#play-detail');
  const playControls = document.querySelector('#play-controls');
  const playSummary = document.querySelector('#play-summary');
  const playSummaryList = document.querySelector('#play-summary-list');
  const playStrictness = document.querySelector('#play-strictness');
  const activityList = document.querySelector('#activity-list');
  const movementList = document.querySelector('#movement-list');
  const teachList = document.querySelector('#teach-list');
  const soundList = document.querySelector('#sound-list');
  const libraryMessage = document.querySelector('#library-message');
  const copyDialog = document.querySelector('#copy-dialog');
  const copyDialogText = document.querySelector('#copy-dialog-text');
  const confirmCopy = document.querySelector('#confirm-copy');
  const editorMessage = document.querySelector('#editor-message');
  const learnStatus = document.querySelector('#learn-status');
  const seenStatus = document.querySelector('#seen-status');
  const tryStatus = document.querySelector('#try-status');
  const nameInput = document.querySelector('#activity-name');
  const volume = document.querySelector('#volume');
  const strictness = document.querySelector('#strictness');
  const stepSections = [...editorView.querySelectorAll(':scope > .step')];
  const stepProgress = document.querySelector('#step-progress');
  const stepNav = document.querySelector('#step-nav');
  const stepBack = document.querySelector('#step-back');
  const stepNext = document.querySelector('#step-next');
  let pendingDelete = null;
  let stepIndex = 0;

  for (const node of document.querySelectorAll('[data-icon]')) {
    setFace(node, node.textContent.trim(), node.dataset.icon);
  }

  function setPreviewShape(wide) {
    const canvas = document.querySelector('#preview');
    const width = wide ? 960 : 400;
    const height = wide ? 540 : 400;
    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
  }

  function closeCopyDialog() {
    if (copyDialog?.open) copyDialog.close();
  }

  function showCopyDialog(text, canConfirm) {
    copyDialogText.textContent = text;
    confirmCopy.disabled = !canConfirm;
    if (!copyDialog.open) copyDialog.showModal();
  }

  function showLibrary() {
    closeCopyDialog();
    setPreviewShape(false);
    document.querySelector('.page').classList.remove('is-playing');
    libraryView.hidden = false;
    editorView.hidden = true;
    playView.hidden = true;
    libraryActions.hidden = false;
    editorActions.hidden = true;
    pageTitle.textContent = 'Activities';
    pageLede.textContent = 'Prepare an activity, or play one that is ready.';
    document.title = 'Jelly Move · Activities';
  }

  function showStep(index) {
    setPreviewShape(false);
    stepIndex = Math.max(0, Math.min(STEP_COPY.length - 1, index));
    stepSections.forEach((section, position) => {
      section.hidden = position !== stepIndex;
    });
    const [title, lede] = STEP_COPY[stepIndex];
    pageTitle.textContent = title;
    pageLede.textContent = lede;
    document.title = `Jelly Move · ${title}`;
    stepProgress.textContent = `Step ${stepIndex + 1} of ${STEP_COPY.length}`;
    for (const stepButton of stepNav.querySelectorAll('[data-step]')) {
      const current = Number(stepButton.dataset.step) === stepIndex;
      if (current) stepButton.setAttribute('aria-current', 'step');
      else stepButton.removeAttribute('aria-current');
    }
    stepBack.hidden = stepIndex === 0;
    const last = stepIndex === STEP_COPY.length - 1;
    setFace(stepNext, last ? 'Done' : 'Next', last ? 'check' : 'arrow-right');
    const slot = stepSections[stepIndex].querySelector('.preview-slot');
    const frame = document.querySelector('.preview-frame');
    if (slot && frame && frame.parentElement !== slot) slot.append(frame);
  }

  function showEditor(index = 0) {
    closeCopyDialog();
    document.querySelector('.page').classList.remove('is-playing');
    libraryView.hidden = true;
    editorView.hidden = false;
    playView.hidden = true;
    libraryActions.hidden = true;
    editorActions.hidden = false;
    showStep(index);
  }

  function showPlay(activity) {
    closeCopyDialog();
    setPreviewShape(true);
    document.querySelector('.page').classList.add('is-playing');
    libraryView.hidden = true;
    editorView.hidden = true;
    playView.hidden = false;
    libraryActions.hidden = true;
    editorActions.hidden = true;
    playControls.hidden = false;
    document.querySelector('#play-feedback').hidden = false;
    playSummary.hidden = true;
    playStrictness.value = activity.strictness ?? 'normal';
    setFace(document.querySelector('#play-pause'), 'Pause', 'pause');
    setMuted(false);
    const name = displayName(activity);
    document.querySelector('#play-activity').textContent = name;
    pageTitle.textContent = name;
    document.title = `Jelly Move · ${name}`;
    setPlayNote('');
    setWave(false);
    setPlayCue('Return to your resting position', 'idle');
    setPlayDetail('Then do a movement.');
    const slot = playView.querySelector('.preview-slot');
    const frame = document.querySelector('.preview-frame');
    if (slot && frame && frame.parentElement !== slot) slot.append(frame);
  }

  function showPlaySummary(activity, counts) {
    playControls.hidden = true;
    document.querySelector('#play-feedback').hidden = true;
    setWave(false);
    playSummary.hidden = false;
    setPlayCue('Stopped.', 'idle');
    setPlayDetail('The camera is off. This list stays on this page only.');
    playSummaryList.replaceChildren();
    const played = activity.movements.filter((movement) => counts.get(movement.id));
    if (played.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'hint';
      empty.textContent = 'Nothing played.';
      playSummaryList.append(empty);
      return;
    }
    for (const movement of played) {
      const item = document.createElement('li');
      item.className = 'movement-row';
      const name = document.createElement('strong');
      name.textContent = movement.name.trim() || 'Movement';
      const count = document.createElement('span');
      count.className = 'hint';
      const times = counts.get(movement.id);
      count.textContent = times === 1 ? 'Played once' : `Played ${times} times`;
      item.append(name, count);
      playSummaryList.append(item);
    }
  }

  function setPlayCue(text, tone = 'idle') {
    playCue.textContent = text;
    playCue.dataset.tone = tone;
  }

  function setPlayDetail(text) {
    playDetail.textContent = text;
  }

  function setPlayNote(text) {
    const note = document.querySelector('#play-note');
    document.querySelector('#play-note-name').textContent = text;
    const blank = !text;
    note.classList.toggle('is-blank', blank);
    note.setAttribute('aria-hidden', blank ? 'true' : 'false');
  }

  function setWave(on) {
    const wave = document.querySelector('#play-wave');
    wave.hidden = false;
    wave.classList.toggle('is-live', Boolean(on));
  }

  function setMuted(next) {
    const mute = document.querySelector('#play-mute');
    mute.setAttribute('aria-pressed', next ? 'true' : 'false');
    setFace(mute, next ? 'Muted' : 'Mute', next ? 'speaker-off' : 'speaker');
    const speaker = document.querySelector('#play-speaker');
    speaker.setAttribute('aria-pressed', next ? 'true' : 'false');
    speaker.setAttribute('aria-label', next ? 'Muted' : 'Mute');
    speaker.replaceChildren(icon(next ? 'speaker-off' : 'speaker'));
  }

  function renderLibrary(activities) {
    pendingDelete = null;
    activityList.replaceChildren();
    if (activities.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'hint';
      empty.textContent = 'No activities yet. Create one, such as raising a hand while seated.';
      activityList.append(empty);
      return;
    }
    for (const activity of activities) {
      const item = document.createElement('li');
      item.className = 'activity-card';
      const text = document.createElement('div');
      const title = document.createElement('h3');
      title.textContent = displayName(activity);
      const meta = document.createElement('p');
      meta.className = 'hint';
      meta.textContent = libraryDetail(activity);
      text.append(title, meta);
      const actions = document.createElement('div');
      actions.className = 'card-actions';
      if (canPlay(activity)) actions.append(button('Play', 'play', activity.id, false, 'play'));
      actions.append(
        button('Edit', 'open', activity.id, canPlay(activity), 'pencil'),
        button('Delete', 'delete', activity.id, true, 'trash'),
      );
      item.append(text, actions);
      activityList.append(item);
    }
  }

  function fill(activity) {
    nameInput.value = activity.name ?? '';
    volume.value = String(activity.volumeDb ?? -18);
    strictness.value = activity.strictness ?? 'normal';
    renderMovements(activity);
    renderTeach(activity);
    renderSounds(activity);
    setRecording(null);
  }

  function renderMovements(activity) {
    movementList.replaceChildren();
    for (const movement of activity.movements) {
      const item = document.createElement('li');
      item.className = 'movement-row';
      item.dataset.row = movement.id;
      if (movement.id === REST_ID) {
        const name = document.createElement('strong');
        name.textContent = 'Rest';
        const hint = document.createElement('span');
        hint.className = 'hint';
        hint.textContent = 'Return here after each movement';
        item.append(name, hint);
      } else {
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 24;
        input.placeholder = 'For example, raise right hand';
        input.dataset.movement = movement.id;
        input.value = movement.name ?? '';
        input.setAttribute('aria-label', 'Movement name');
        item.append(input);
      }
      if (movement.id !== REST_ID) item.append(button('Remove', 'remove', movement.id, true, 'trash'));
      movementList.append(item);
    }
  }

  function renderTeach(activity) {
    teachList.replaceChildren();
    for (const movement of activity.movements) {
      const item = document.createElement('li');
      item.className = 'movement-row';
      item.dataset.row = movement.id;
      const name = document.createElement('strong');
      name.textContent = movement.id === REST_ID ? 'Rest' : (movement.name.trim() || 'Unnamed movement');
      const count = document.createElement('span');
      count.className = 'hint';
      count.dataset.count = movement.id;
      const have = activity.samples.filter((sample) => sample.movementId === movement.id).length;
      count.textContent = captureCount(have);
      const capture = button(have >= MIN_SAMPLES ? 'Capture more' : 'Capture', 'capture', movement.id, false, 'record');
      capture.dataset.capture = movement.id;
      const redo = button('Redo', 'redo', movement.id, true, 'redo');
      const actions = document.createElement('div');
      actions.className = 'teach-actions';
      actions.append(count, capture, redo);
      item.append(name, actions);
      teachList.append(item);
    }
  }

  function renderSounds(activity) {
    soundList.replaceChildren();
    for (const movement of activity.movements) {
      const item = document.createElement('li');
      item.className = 'sound-row';
      const label = document.createElement('div');
      label.className = 'sound-label';
      const title = document.createElement('strong');
      title.textContent = movement.id === REST_ID ? 'Rest' : (movement.name.trim() || 'Unnamed movement');
      label.append(title);
      if (movement.id === REST_ID) {
        const quiet = document.createElement('span');
        quiet.className = 'hint';
        quiet.textContent = 'Silent';
        label.append(quiet);
        item.append(label);
        soundList.append(item);
        continue;
      }
      const octave = octaveOf(movement.notes);
      const selected = new Set(movement.notes.map(pitchOf));
      const pitches = document.createElement('div');
      pitches.className = 'note-keys';
      for (const [pitch, label] of PITCHES) {
        const key = document.createElement('button');
        key.type = 'button';
        key.className = 'note-key';
        key.textContent = label;
        key.dataset.pitch = pitch;
        key.dataset.sound = movement.id;
        key.setAttribute('aria-pressed', String(selected.has(pitch)));
        pitches.append(key);
      }
      const octaves = document.createElement('div');
      octaves.className = 'octave-keys';
      for (const [value, label] of OCTAVES) {
        const key = document.createElement('button');
        key.type = 'button';
        key.className = 'secondary';
        key.textContent = label;
        key.dataset.octave = String(value);
        key.dataset.sound = movement.id;
        key.setAttribute('aria-pressed', String(value === octave));
        octaves.append(key);
      }
      const listen = button('Listen', 'listen', movement.id, true, 'play');
      item.append(label, pitches, octaves, listen);
      soundList.append(item);
    }
  }

  function readNames() {
    const names = {};
    for (const input of movementList.querySelectorAll('[data-movement]')) {
      names[input.dataset.movement] = input.value;
    }
    return {
      name: nameInput.value,
      volumeDb: Number(volume.value),
      strictness: strictness.value,
      names,
    };
  }

  function setCounts(activity) {
    for (const movement of activity.movements) {
      const node = teachList.querySelector(`[data-count="${movement.id}"]`);
      if (!node) continue;
      const have = activity.samples.filter((sample) => sample.movementId === movement.id).length;
      node.textContent = captureCount(have);
      const capture = teachList.querySelector(`[data-capture="${movement.id}"]`);
      if (capture && capture.dataset.live !== '1') {
        setFace(capture, have >= MIN_SAMPLES ? 'Capture more' : 'Capture', 'record');
      }
    }
  }

  function setRecording(movementId) {
    for (const buttonNode of teachList.querySelectorAll('[data-capture]')) {
      const live = buttonNode.dataset.capture === movementId;
      buttonNode.dataset.live = live ? '1' : '0';
      setFace(
        buttonNode,
        live ? 'Stop' : (countFrom(buttonNode) >= MIN_SAMPLES ? 'Capture more' : 'Capture'),
        live ? 'stop' : 'record',
      );
    }
    for (const row of teachList.querySelectorAll('[data-row]')) {
      row.classList.toggle('is-recording', row.dataset.row === movementId);
    }
  }

  function setLearnStatus(text, tone = 'idle') {
    learnStatus.textContent = text;
    learnStatus.className = `step-status is-${tone}`;
  }

  function setSeen(text) {
    seenStatus.textContent = text ?? '';
  }

  function setCountdown(text) {
    const node = document.querySelector('#capture-count');
    if (!text) {
      node.hidden = true;
      node.textContent = '';
      return;
    }
    node.hidden = false;
    node.textContent = text;
  }

  function setTryStatus(text, tone = 'idle') {
    tryStatus.textContent = text;
    tryStatus.className = `live-status is-${tone}`;
  }

  function setLibraryMessage(text) {
    libraryMessage.textContent = text ?? '';
  }

  function setMessage(text) {
    editorMessage.textContent = text ?? '';
  }

  function markDelete(id) {
    if (pendingDelete && pendingDelete !== id) {
      const previous = activityList.querySelector(`[data-action="delete"][data-id="${pendingDelete}"]`);
      if (previous) setFace(previous, 'Delete', 'trash');
    }
    pendingDelete = id;
    const buttonNode = activityList.querySelector(`[data-action="delete"][data-id="${id}"]`);
    if (buttonNode) setFace(buttonNode, 'Delete?', 'trash');
  }

  function takeDelete(id) {
    const confirmed = pendingDelete === id;
    pendingDelete = null;
    return confirmed;
  }

  showLibrary();

  return {
    activityList,
    movementList,
    teachList,
    soundList,
    volume,
    strictness,
    newActivity: document.querySelector('#new-activity'),
    saveCopy: document.querySelector('#save-copy'),
    bringCopy: document.querySelector('#bring-copy'),
    copyFile: document.querySelector('#copy-file'),
    confirmCopy,
    cancelCopy: document.querySelector('#cancel-copy'),
    showCopyDialog,
    closeCopyDialog,
    save: document.querySelector('#save'),
    addMovement: document.querySelector('#add-movement'),
    tryButton: document.querySelector('#try'),
    stopTry: document.querySelector('#stop-try'),
    playBack: document.querySelector('#play-back'),
    playPause: document.querySelector('#play-pause'),
    playMute: document.querySelector('#play-mute'),
    playStop: document.querySelector('#play-stop'),
    playStrictness,
    stepNav,
    stepBack,
    stepNext,
    canvas: document.querySelector('#preview'),
    step() {
      return stepIndex;
    },
    showLibrary,
    showEditor,
    showStep,
    renderLibrary,
    fill,
    renderMovements,
    renderTeach,
    renderSounds,
    readNames,
    setCounts,
    setRecording,
    setLearnStatus,
    setSeen,
    setCountdown,
    setTryStatus,
    showPlay,
    showPlaySummary,
    setPlayCue,
    setPlayDetail,
    setPlayNote,
    setWave,
    playSpeaker: document.querySelector('#play-speaker'),
    setPaused(next) {
      setFace(document.querySelector('#play-pause'), next ? 'Resume' : 'Pause', next ? 'play' : 'pause');
    },
    setMuted,
    setLibraryMessage,
    setMessage,
    markDelete,
    takeDelete,
  };
}

function libraryDetail(activity) {
  const names = activity.movements
    .filter((movement) => movement.id === REST_ID || movement.name.trim())
    .map((movement) => (movement.id === REST_ID ? 'Rest' : movement.name.trim()));
  const learned = buildModel(activity.samples, activity.movements);
  const progress = canPlay(activity)
    ? 'Ready to play'
    : (learned.ok ? 'Add a sound before playing' : 'Not taught yet');
  return `${names.join(', ') || 'No movements yet'} · ${progress}`;
}

function captureCount(have) {
  return have >= MIN_SAMPLES ? `Captured ${have}` : `Captured ${have} of ${MIN_SAMPLES}`;
}

function button(text, action, id, secondary = false, iconName) {
  const node = document.createElement('button');
  node.type = 'button';
  node.dataset.action = action;
  node.dataset.id = id;
  if (action === 'delete' || action === 'remove') node.classList.add('danger');
  else if (secondary) node.classList.add('secondary');
  setFace(node, text, iconName);
  return node;
}

function setFace(node, text, iconName) {
  const glyph = iconName ? icon(iconName) : node.querySelector('.btn-icon');
  const label = document.createElement('span');
  label.className = 'btn-label';
  label.textContent = text;
  node.replaceChildren(...(glyph ? [glyph, label] : [label]));
}

const GLYPHS = {
  pencil: '<path d="M11.4 2.6 13.4 4.6 5.8 12.2 3.2 13l.6-2.6 7.6-7.8Z"/>',
  person: '<circle cx="8" cy="4.6" r="2"/><path d="M4.2 13.2c.5-2.3 1.9-3.4 3.8-3.4s3.3 1.1 3.8 3.4"/>',
  camera: '<path d="M6.2 4.2 7.1 3h1.8l.9 1.2"/><rect x="2.2" y="4.2" width="11.6" height="8.2" rx="1.4"/><circle cx="8" cy="8.3" r="2"/>',
  note: '<path d="M9.2 3.2v6.6"/><circle cx="7.2" cy="11.2" r="1.8"/><path d="M9.2 3.2 12.6 4.3"/>',
  play: '<path d="M6 3.6v8.8L12.6 8 6 3.6Z"/>',
  record: '<circle cx="8" cy="8" r="4.2"/>',
  redo: '<path d="M13.4 8.4a5.4 5.4 0 1 1-5.4-5.6"/><path d="M6.2 1.2 8.8 2.8 6.2 4.4"/>',
  plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>',
  'arrow-left': '<path d="M10.2 3.4 5 8l5.2 4.6M5 8h8"/>',
  'arrow-right': '<path d="M5.8 3.4 11 8l-5.2 4.6M3 8h8"/>',
  check: '<path d="M3.2 8.3 6.4 11.4 12.8 4.4"/>',
  trash: '<path d="M3.4 4.6h9.2M6.2 4.6V3.4h3.6v1.2M5.2 4.6l.5 8h4.6l.5-8"/>',
  stop: '<rect x="4.4" y="4.4" width="7.2" height="7.2" rx="1"/>',
  pause: '<path d="M5 3.4v9.2M11 3.4v9.2"/>',
  speaker: '<path d="M3.2 6.2h2.1L8.6 3.6v8.8L5.3 9.8H3.2z"/><path d="M10.6 6.1a2.8 2.8 0 0 1 0 3.8"/>',
  'speaker-off': '<path d="M3.2 6.2h2.1L8.6 3.6v8.8L5.3 9.8H3.2z"/><path d="M11 6.2 13.8 9.4M13.8 6.2 11 9.4"/>',
  download: '<path d="M8 2.6v6.6M5.4 6.8 8 9.4l2.6-2.6M3.2 12.8h9.6"/>',
  upload: '<path d="M8 10.2V3.6M5.4 6 8 3.4 10.6 6M3.2 12.8h9.6"/>',
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.dataset.glyph = name;
  svg.classList.add('btn-icon');
  svg.innerHTML = GLYPHS[name] ?? '';
  return svg;
}

function countFrom(buttonNode) {
  const count = buttonNode.parentElement?.querySelector('[data-count]');
  const match = count?.textContent.match(/Captured\s+(\d+)/);
  return match ? Number(match[1]) : 0;
}
