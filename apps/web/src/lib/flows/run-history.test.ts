import { describe, expect, it } from "vitest";
import { toRunImageHistory } from "@convex/model/flowRunHistory";
import { listEarlierImages } from "./run-history";

describe("toRunImageHistory", () => {
  it("keeps succeeded runs with images, newest first", () => {
    const runs = toRunImageHistory([
      { id: "a", status: "succeeded", createdAtMs: 100, isMockRun: false, outputItems: [{ value: "https://x.test/a.png" }] },
      { id: "b", status: "failed", createdAtMs: 300, isMockRun: false },
      { id: "c", status: "succeeded", createdAtMs: 200, isMockRun: true, outputItems: [{ value: "https://x.test/c.png", label: "Wide" }] },
    ]);
    expect(runs).toEqual([
      { runId: "c", createdAtMs: 200, isMockRun: true, images: [{ url: "https://x.test/c.png", label: "Wide" }] },
      { runId: "a", createdAtMs: 100, isMockRun: false, images: [{ url: "https://x.test/a.png" }] },
    ]);
  });

  it("reads only the image items and falls back to outputImageUrl", () => {
    const runs = toRunImageHistory([
      {
        id: "text",
        status: "succeeded",
        createdAtMs: 300,
        isMockRun: false,
        outputItems: [{ value: "A headline, not a picture" }],
      },
      { id: "old", status: "succeeded", createdAtMs: 200, isMockRun: false, outputImageUrl: "https://x.test/old.png" },
      {
        id: "mixed",
        status: "succeeded",
        createdAtMs: 100,
        isMockRun: false,
        outputItems: [{ value: "copy" }, { value: "http://127.0.0.1:3210/api/storage/1" }],
        outputImageUrl: "https://x.test/ignored.png",
      },
    ]);
    expect(runs.map((run) => run.runId)).toEqual(["old", "mixed"]);
    expect(runs[0]?.images).toEqual([{ url: "https://x.test/old.png" }]);
    expect(runs[1]?.images).toEqual([{ url: "http://127.0.0.1:3210/api/storage/1" }]);
  });
});

describe("listEarlierImages", () => {
  const runs = [
    { runId: "r3", createdAtMs: 300, isMockRun: false, images: [{ url: "u3a" }, { url: "u3b" }] },
    { runId: "r2", createdAtMs: 200, isMockRun: false, images: [{ url: "u2", label: "Square" }] },
    { runId: "r1", createdAtMs: 100, isMockRun: false, images: [{ url: "u1" }] },
  ];

  it("flattens every run after the one on the card, newest first", () => {
    expect(listEarlierImages({ runs, currentUrls: ["u3a", "u3b"] })).toEqual([
      { key: "r2:0", url: "u2", label: "Square", createdAtMs: 200 },
      { key: "r1:0", url: "u1", createdAtMs: 100 },
    ]);
  });

  it("skips whatever the card already shows, even when it is an older run", () => {
    /*
      A failed run keeps the previous output, so the card can be showing a
      run that is not the newest one in the list.
    */
    expect(listEarlierImages({ runs, currentUrls: ["u2"] }).map((image) => image.url)).toEqual(["u3a", "u3b", "u1"]);
  });

  it("shows every run when the card has no output", () => {
    expect(listEarlierImages({ runs, currentUrls: [] })).toHaveLength(4);
  });
});
