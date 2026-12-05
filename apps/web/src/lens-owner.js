export function lensError(error) {
  const text = error instanceof Error ? error.message : '';
  if (/Allow the camera|cannot open the camera|did not load/.test(text)) return text;
  if (/model\.json|metadata|fetch|Failed|network/i.test(text)) {
    return 'Body tracking is not ready. Check your connection and try again.';
  }
  return text || 'The camera did not open.';
}

export function createLensOwner(session) {
  let generation = 0;
  let job = Promise.resolve();
  let pendingReady = Promise.resolve({ ok: true, token: 0 });

  function release() {
    try {
      session.releaseCamera();
    } catch {
      // The camera can already be gone.
    }
  }

  async function runOpen(token) {
    if (token !== generation) return { ok: false, reason: 'stale' };
    const tracker = Promise.resolve(session.load()).then(
      () => (token === generation ? { ok: true, token } : { ok: false, reason: 'stale' }),
      (error) => {
        if (token !== generation) return { ok: false, reason: 'stale' };
        throw error;
      },
    );
    pendingReady = tracker;
    tracker.catch(() => {});
    try {
      if (!session.hasCamera()) await session.openCamera();
      if (token !== generation || !session.hasCamera()) {
        release();
        return { ok: false, reason: 'stale' };
      }
      return { ok: true, token, tracker };
    } catch (error) {
      if (token === generation) release();
      throw error;
    }
  }

  return {
    ready() {
      return pendingReady;
    },
    current() {
      return generation;
    },
    isCurrent(token) {
      return token === generation;
    },
    settled() {
      return job;
    },
    open() {
      const token = ++generation;
      const run = job.catch(() => {}).then(() => runOpen(token));
      job = run.then(() => {}, () => {});
      return run;
    },
    close() {
      generation += 1;
      release();
    },
    dispose() {
      generation += 1;
      try {
        if (session.dispose) session.dispose();
        else release();
      } catch {
        release();
      }
    },
  };
}
