import { beforeEach, describe, expect, it } from "vitest";
import {
  appendTraceWords,
  formatLatencyMs,
  summarizeVoiceTrace,
  useVoiceLatencyStore,
  type VoiceTrace,
} from "./voice-latency";

function buildTrace(marks: VoiceTrace["marks"]): VoiceTrace {
  return { id: 1, path: "agent", instantCommandId: null, engine: "test", promptVariant: null, transcript: "", words: [], marks };
}

describe("summarizeVoiceTrace", () => {
  it("splits a command into its stages", () => {
    const summary = summarizeVoiceTrace(
      buildTrace({
        holdStart: 0,
        firstWord: 300,
        lastWord: 1500,
        release: 1600,
        finalTranscript: 1750,
        routed: 1752,
        firstAction: 2400,
        uiPainted: 2433,
        settled: 3000,
      }),
    );
    expect(summary).toEqual({
      speakingMs: 1200,
      finalizeMs: 150,
      routeMs: 2,
      actionMs: 648,
      paintMs: 33,
      feltMs: 833,
      answerMs: 1400,
      totalMs: 3000,
    });
  });

  it("reports a stage as null when either end is missing", () => {
    const summary = summarizeVoiceTrace(buildTrace({ holdStart: 0, release: 900 }));
    expect(summary.feltMs).toBeNull();
    expect(summary.actionMs).toBeNull();
    expect(summary.totalMs).toBeNull();
  });

  it("ends the total at the paint when the command never reached the agent", () => {
    const summary = summarizeVoiceTrace(buildTrace({ holdStart: 0, release: 500, uiPainted: 540 }));
    expect(summary.totalMs).toBe(540);
  });
});

describe("appendTraceWords", () => {
  it("stamps only the words that are new", () => {
    const first = appendTraceWords({ words: [], transcript: "make this", atMs: 400 });
    const second = appendTraceWords({ words: first, transcript: "make this green", atMs: 900 });
    expect(second).toEqual([
      { text: "make", atMs: 400 },
      { text: "this", atMs: 400 },
      { text: "green", atMs: 900 },
    ]);
  });

  it("keeps a revised word's first time", () => {
    const first = appendTraceWords({ words: [], transcript: "flak", atMs: 200 });
    expect(appendTraceWords({ words: first, transcript: "Flock", atMs: 600 })).toEqual([{ text: "Flock", atMs: 200 }]);
  });
});

describe("formatLatencyMs", () => {
  it("switches to seconds at one second", () => {
    expect(formatLatencyMs(38)).toBe("38 ms");
    expect(formatLatencyMs(1240)).toBe("1.24 s");
    expect(formatLatencyMs(null)).toBe("n/a");
  });
});

describe("useVoiceLatencyStore", () => {
  beforeEach(() => {
    useVoiceLatencyStore.setState({ openTrace: null, traces: [] });
  });

  it("keeps the first reading of a mark and lets lastWord move", () => {
    const store = useVoiceLatencyStore.getState();
    store.beginTrace({ now: 100, engine: "test" });
    store.mark("release", 500);
    store.mark("release", 900);
    store.recordTranscript({ transcript: "undo", now: 300 });
    store.recordTranscript({ transcript: "undo that", now: 450 });
    const trace = useVoiceLatencyStore.getState().openTrace;
    expect(trace?.marks.release).toBe(500);
    expect(trace?.marks.firstWord).toBe(300);
    expect(trace?.marks.lastWord).toBe(450);
    expect(trace?.words).toEqual([
      { text: "undo", atMs: 200 },
      { text: "that", atMs: 350 },
    ]);
  });

  it("moves a closed trace to the front of the list", () => {
    const store = useVoiceLatencyStore.getState();
    store.beginTrace({ now: 0, engine: "test" });
    store.setPath({ path: "instant", instantCommandId: "undo" });
    const closed = store.closeTrace();
    expect(closed?.path).toBe("instant");
    expect(useVoiceLatencyStore.getState().openTrace).toBeNull();
    expect(useVoiceLatencyStore.getState().traces[0]?.instantCommandId).toBe("undo");
  });

  it("ignores marks when no command is in flight", () => {
    useVoiceLatencyStore.getState().mark("release", 10);
    expect(useVoiceLatencyStore.getState().openTrace).toBeNull();
  });
});
