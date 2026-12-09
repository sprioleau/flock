import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createToolProgress, formatProgressStep, type ProgressNotification } from "./progress";

describe("tool progress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("fills a step's message from its values", () => {
    expect(formatProgressStep("drafts.composing", { index: 2, count: 3, name: "Bold offer" })).toBe(
      "Building draft 2 of 3: Bold offer",
    );
  });

  it("keeps a slow step visibly alive with elapsed time, always increasing, then stops", async () => {
    const sent: ProgressNotification[] = [];
    const progress = createToolProgress({
      total: 2,
      heartbeatMs: 4_000,
      now: () => Date.now(),
      send: async (notification) => {
        sent.push(notification);
      },
    });
    let finish: () => void = () => undefined;
    const work = progress.during({ step: "page.reading", values: { host: "patagonia.com" } }, () => new Promise<void>((resolve) => (finish = resolve)));
    await vi.advanceTimersByTimeAsync(12_000);
    finish();
    await work;
    await vi.advanceTimersByTimeAsync(12_000);
    await progress.step("drafts.preparing");

    expect(sent.map((notification) => notification.message)).toEqual([
      "Reading patagonia.com and pulling out its copy",
      "Reading patagonia.com and pulling out its copy (4s)",
      "Reading patagonia.com and pulling out its copy (8s)",
      "Reading patagonia.com and pulling out its copy (12s)",
      "Setting up the email and its brand",
    ]);
    const values = sent.map((notification) => notification.progress);
    expect(values.every((value, index) => index === 0 || value > (values[index - 1] ?? 0))).toBe(true);
    expect(values.slice(0, 4).every((value) => value > 0 && value < 1)).toBe(true);
    expect(sent.every((notification) => notification.total === 2 && notification.progress <= 2)).toBe(true);
  });

  it("sends nothing when the client did not ask for progress", async () => {
    const progress = createToolProgress({ send: null });
    await expect(progress.during("page.reading", async () => "done")).resolves.toBe("done");
    expect(vi.getTimerCount()).toBe(0);
  });
});
