/*
  Call `tick` now and every `intervalMs` while the page is visible, and not
  at all while it is hidden. Returns the cleanup. Used for presence
  keep-alives: a forgotten background tab should not keep writing to Convex.
*/
export function runWhileVisible({
  tick,
  intervalMs,
}: {
  tick: () => void;
  intervalMs: number;
}): () => void {
  let intervalId: ReturnType<typeof setInterval> | null = null;
  function start(): void {
    if (intervalId !== null) {
      return;
    }
    tick();
    intervalId = setInterval(tick, intervalMs);
  }
  function stop(): void {
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
  }
  function handleVisibilityChange(): void {
    if (document.hidden) {
      stop();
    } else {
      start();
    }
  }
  if (!document.hidden) {
    start();
  }
  document.addEventListener("visibilitychange", handleVisibilityChange);
  return () => {
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    stop();
  };
}
