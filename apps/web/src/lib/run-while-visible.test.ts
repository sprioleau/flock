// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runWhileVisible } from "./run-while-visible";

function setHidden(isHidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => isHidden });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("runWhileVisible", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setHidden(false);
  });
  afterEach(() => {
    vi.useRealTimers();
    setHidden(false);
  });

  it("ticks at once and on the interval while visible", () => {
    const tick = vi.fn();
    const stop = runWhileVisible({ tick, intervalMs: 1_000 });
    expect(tick).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3_000);
    expect(tick).toHaveBeenCalledTimes(4);
    stop();
  });

  it("sends nothing while the tab is hidden and resumes with a tick on return", () => {
    const tick = vi.fn();
    const stop = runWhileVisible({ tick, intervalMs: 1_000 });
    setHidden(true);
    vi.advanceTimersByTime(10_000);
    expect(tick).toHaveBeenCalledTimes(1);
    setHidden(false);
    expect(tick).toHaveBeenCalledTimes(2);
    stop();
  });

  it("does not start in a hidden tab and stops for good on cleanup", () => {
    setHidden(true);
    const tick = vi.fn();
    const stop = runWhileVisible({ tick, intervalMs: 1_000 });
    vi.advanceTimersByTime(5_000);
    expect(tick).not.toHaveBeenCalled();
    stop();
    setHidden(false);
    vi.advanceTimersByTime(5_000);
    expect(tick).not.toHaveBeenCalled();
  });
});
