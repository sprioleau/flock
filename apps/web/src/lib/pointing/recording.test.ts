import { describe, expect, it } from "vitest";
import { MAX_RECORDING_STEPS } from "./pointed-context";
import { addWords, createWordClock, pickPictured, readTranscript, trimMoments, type RecordedMoment } from "./recording";

function moment({ atMs, id, action = "click" }: { atMs: number; id: string; action?: "click" | "point" }): RecordedMoment {
  return {
    step: { atMs, action, documentId: "doc", draftName: "Spring", block: { id, label: "Text", title: id } },
    box: { left: 0, top: 0, width: 1, height: 1 },
    spot: { x: 0.5, y: 0.5 },
  };
}

describe("createWordClock", () => {
  it("keeps when a word was first heard while the guess is rewritten", () => {
    const clock = createWordClock();
    clock.hear({ phrases: ["make"], atMs: 1500 });
    clock.hear({ phrases: ["Make this"], atMs: 2500 });
    clock.hear({ phrases: ["Make this bigger"], atMs: 3500 });
    expect(clock.read()).toEqual([
      { text: "Make", atMs: 1000 },
      { text: "this", atMs: 2000 },
      { text: "bigger", atMs: 3000 },
    ]);
  });

  it("carries on after the browser stops listening and starts again", () => {
    const clock = createWordClock();
    clock.hear({ phrases: ["first part"], atMs: 1000 });
    clock.endSession();
    clock.hear({ phrases: ["second part"], atMs: 9000 });
    expect(readTranscript(clock.read())).toBe("first part second part");
    expect(clock.read()[2]?.atMs).toBe(8500);
  });
});

describe("addWords", () => {
  it("gives each word to the moment it was said at", () => {
    const words = [
      { text: "make", atMs: 1600 },
      { text: "this", atMs: 2000 },
      { text: "bigger", atMs: 2400 },
      { text: "and", atMs: 4500 },
      { text: "drop", atMs: 4800 },
      { text: "that", atMs: 5100 },
    ];
    const said = addWords({ moments: [moment({ atMs: 2000, id: "a" }), moment({ atMs: 5000, id: "b" })], words });
    expect(said.map((entry) => entry.said)).toEqual(["make this bigger", "and drop that"]);
  });

  it("says nothing for a silent click", () => {
    expect(addWords({ moments: [moment({ atMs: 2000, id: "a" })], words: [] })[0]).not.toHaveProperty("said");
  });
});

describe("choosing what the agent sees", () => {
  it("drops resting places before clicks when there are too many", () => {
    const moments = Array.from({ length: MAX_RECORDING_STEPS + 5 }, (_, index) => moment({ atMs: index * 1000, id: `b${index}`, action: index < 10 ? "point" : "click" }));
    const kept = trimMoments(moments);
    expect(kept).toHaveLength(MAX_RECORDING_STEPS);
    expect(kept.filter((entry) => entry.step.action === "click")).toHaveLength(MAX_RECORDING_STEPS - 5);
    expect(kept.map((entry) => entry.step.atMs)).toEqual([...kept].map((entry) => entry.step.atMs).sort((a, b) => a - b));
  });

  it("pictures clicks first and each block once, in the order they happened", () => {
    const said = [
      { moment: moment({ atMs: 0, id: "rested", action: "point" }) },
      { moment: moment({ atMs: 1000, id: "talked", action: "point" }), said: "this" },
      { moment: moment({ atMs: 2000, id: "clicked" }) },
      { moment: moment({ atMs: 3000, id: "clicked" }) },
    ];
    expect(pickPictured({ said, limit: 2 })).toEqual([1, 2]);
  });
});
