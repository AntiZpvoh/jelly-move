export function createFrameLoop({
  session,
  token,
  isCurrent,
  paint,
  onFrame,
  onError,
  infer,
  onEnded,
  nextFrame = (resolve) => {
    window.requestAnimationFrame(() => resolve());
  },
  now = () => performance.now(),
}) {
  let stopped = false;
  let lastWall = now();

  const run = async () => {
    while (!stopped && isCurrent(token)) {
      const wall = now();
      const gap = wall - lastWall;
      lastWall = wall;
      try {
        const frame = infer() ? await session.inferBody() : session.currentFrame();
        if (stopped || !isCurrent(token) || !frame) continue;
        onFrame(frame, Math.max(0, gap - (frame.inferenceMs ?? 0)), now());
        paint(frame);
      } catch (error) {
        if (!stopped && isCurrent(token)) onError?.(error);
        break;
      }
      if (stopped || !isCurrent(token)) break;
      await new Promise((resolve) => nextFrame(resolve));
    }
  };

  run().finally(() => onEnded?.());
  return () => {
    stopped = true;
  };
}
