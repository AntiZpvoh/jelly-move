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

  function release() {
    try {
      session.releaseCamera();
    } catch {
      // The camera can already be gone.
    }
  }

  async function runOpen(token) {
    if (token !== generation) return { ok: false, reason: 'stale' };
    try {
      if (!session.hasTracker()) await session.load();
      if (token !== generation) return { ok: false, reason: 'stale' };
      if (!session.hasCamera()) await session.openCamera();
      if (token !== generation || !session.hasCamera()) {
        release();
        return { ok: false, reason: 'stale' };
      }
      return { ok: true, token };
    } catch (error) {
      if (token === generation) release();
      throw error;
    }
  }

  return {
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
