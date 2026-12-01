export function playbackDecision(result) {
  if (result?.played) {
    return { status: 'played', cue: 'Great! Music played.', tone: 'ready', count: true };
  }
  if (result?.reason === 'muted') {
    return { status: 'suppressed', cue: 'Muted.', tone: 'wait', count: false };
  }
  return {
    status: 'suppressed',
    cue: 'I recognized the movement, but nothing played.',
    tone: 'wait',
    count: false,
  };
}

export function createActivitySession({
  tracker,
  recognize,
  trigger,
  audio,
  notesFor,
  sound = { duration: 0.35, velocity: 0.55 },
  clock = () => 0,
}) {
  let ticket = 0;
  let pending = Promise.resolve();
  let phase = 'idle';
  const counts = new Map();

  function start() {
    const mine = ++ticket;
    const run = pending.then(async () => {
      if (mine !== ticket) return { ok: false, reason: 'stale' };
      phase = 'starting';
      await tracker.start();
      if (mine !== ticket) {
        tracker.stop();
        audio.stopAll();
        return { ok: false, reason: 'stale' };
      }
      await audio.unlock();
      if (mine !== ticket) {
        tracker.stop();
        audio.stopAll();
        return { ok: false, reason: 'stale' };
      }
      trigger.reset();
      phase = 'running';
      return { ok: true };
    });
    pending = run.then(() => {}, () => {});
    return run;
  }

  function pushFrame(frame, gapMs = 16) {
    if (phase !== 'running') return { status: 'idle' };
    const trackingOk = Boolean(frame?.trackingOk);
    const recognition = trackingOk ? recognize(frame) : { id: null, confidence: 0 };
    const predictions = recognition?.id
      ? [{ className: recognition.id, probability: recognition.confidence }]
      : [];
    const outcome = trigger.processFrame(predictions, trackingOk, clock(), gapMs);
    if (!outcome.emitted) return { status: 'pending', outcome };
    const notes = notesFor(outcome.emitted.className) ?? [];
    const played = audio.play(notes, sound);
    const decision = playbackDecision(played);
    if (decision.count) {
      const id = outcome.emitted.className;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return { status: decision.status, reason: played.reason, outcome, decision };
  }

  function pause() {
    if (phase !== 'running') return;
    phase = 'paused';
    audio.stopAll();
    trigger.reset();
  }

  function resume() {
    if (phase !== 'paused') return;
    phase = 'running';
    trigger.reset();
  }

  function stop() {
    ticket += 1;
    phase = 'idle';
    tracker.stop();
    audio.stopAll();
    const summary = new Map(counts);
    counts.clear();
    return summary;
  }

  function dispose() {
    ticket += 1;
    phase = 'idle';
    counts.clear();
    tracker.dispose?.();
    audio.dispose?.();
  }

  return {
    get phase() {
      return phase;
    },
    counts() {
      return new Map(counts);
    },
    start,
    pushFrame,
    pause,
    resume,
    mute(value) {
      audio.setMuted(value);
    },
    stop,
    dispose,
  };
}
