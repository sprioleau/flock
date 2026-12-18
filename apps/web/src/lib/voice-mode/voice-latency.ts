import { create } from "zustand";

/*
  Latency tracing for voice commands: one trace per hold of the talk key,
  from the key going down to the canvas having repainted.

  Every mark is a `performance.now()` reading. The stages the trace splits a
  command into, in the order they happen:

    holdStart ── firstWord ── lastWord ── release ── finalTranscript ── routed ── firstAction ── uiPainted ── settled
       │  waiting to speak │  speaking   │ trailing │   recogniser      │ deciding │  the model  │  React    │ agent idle
                                                       finalising                     (or nothing,
                                                                                       for an instant
                                                                                       command)

  The number that matters to the person is RELEASE → UI PAINTED: how long
  after they stopped talking the canvas changed. `summarizeVoiceTrace` calls
  that `feltMs`.

  Each word also keeps the time its transcript update ARRIVED. That is when
  the recogniser reported it, not when it was said: browsers do not expose
  per-word audio timestamps. It is still what the app could act on, which is
  what latency work needs.
*/

export type VoiceMark =
  | "holdStart"
  | "firstWord"
  | "lastWord"
  | "release"
  | "finalTranscript"
  | "routed"
  | "firstAction"
  | "uiPainted"
  | "settled";

export type VoiceCommandPath = "instant" | "agent" | "dropped";

export interface VoiceTraceWord {
  text: string;
  /*
    Milliseconds after holdStart that the word first appeared.
  */
  atMs: number;
}

export interface VoiceTrace {
  id: number;
  path: VoiceCommandPath | null;
  /*
    The instant command that ran, when the path is "instant".
  */
  instantCommandId: string | null;
  /*
    Which recogniser heard it ("on-device with word list" and so on).
  */
  engine: string;
  /*
    Agent commands only: the slimmer-prompt experiment arm.
  */
  promptVariant: "full" | "slim" | null;
  transcript: string;
  words: VoiceTraceWord[];
  marks: Partial<Record<VoiceMark, number>>;
}

export interface VoiceTraceSummary {
  /*
    First word heard to last word heard.
  */
  speakingMs: number | null;
  /*
    Key released to the recogniser handing over its final transcript.
  */
  finalizeMs: number | null;
  /*
    Final transcript to the app deciding where the command goes.
  */
  routeMs: number | null;
  /*
    Decision to the first change being applied (the model, for agent turns).
  */
  actionMs: number | null;
  /*
    First change applied to the browser having painted it.
  */
  paintMs: number | null;
  /*
    Key released to the canvas having changed.
  */
  feltMs: number | null;
  /*
    Key released to the agent being idle again (agent turns only). This is
    the felt wait for a spoken question, which changes nothing on the canvas.
  */
  answerMs: number | null;
  /*
    Key down to the agent being idle again.
  */
  totalMs: number | null;
}

function span(marks: VoiceTrace["marks"], [from, to]: [VoiceMark, VoiceMark]): number | null {
  const start = marks[from];
  const end = marks[to];
  if (start === undefined || end === undefined) {
    return null;
  }
  return Math.max(0, Math.round(end - start));
}

export function summarizeVoiceTrace(trace: VoiceTrace): VoiceTraceSummary {
  return {
    speakingMs: span(trace.marks, ["firstWord", "lastWord"]),
    finalizeMs: span(trace.marks, ["release", "finalTranscript"]),
    routeMs: span(trace.marks, ["finalTranscript", "routed"]),
    actionMs: span(trace.marks, ["routed", "firstAction"]),
    paintMs: span(trace.marks, ["firstAction", "uiPainted"]),
    feltMs: span(trace.marks, ["release", "uiPainted"]),
    answerMs: span(trace.marks, ["release", "settled"]),
    totalMs: span(trace.marks, ["holdStart", trace.marks.settled === undefined ? "uiPainted" : "settled"]),
  };
}

/*
  Adds the words of `transcript` that `words` does not have yet, stamped
  with `atMs`. A recogniser revises its interim text, so a word that changed
  in place keeps its first position's time and only genuinely new positions
  get a new stamp.
*/
export function appendTraceWords({
  words,
  transcript,
  atMs,
}: {
  words: VoiceTraceWord[];
  transcript: string;
  atMs: number;
}): VoiceTraceWord[] {
  const spoken = transcript.trim().split(/\s+/).filter((word) => word.length > 0);
  return spoken.map((text, index) => {
    const known = words[index];
    return known === undefined ? { text, atMs: Math.max(0, Math.round(atMs)) } : { text, atMs: known.atMs };
  });
}

export function formatLatencyMs(milliseconds: number | null): string {
  if (milliseconds === null) {
    return "n/a";
  }
  return milliseconds < 1000 ? `${milliseconds} ms` : `${(milliseconds / 1000).toFixed(2)} s`;
}

const MAX_KEPT_TRACES = 20;

interface VoiceLatencyState {
  /*
    The trace of the command in flight, or null between commands.
  */
  openTrace: VoiceTrace | null;
  /*
    Finished traces, newest first.
  */
  traces: VoiceTrace[];
  beginTrace: (input: { now: number; engine: string }) => void;
  mark: (mark: VoiceMark, now: number) => void;
  recordTranscript: (input: { transcript: string; now: number }) => void;
  setPath: (input: { path: VoiceCommandPath; instantCommandId?: string | null }) => void;
  setPromptVariant: (promptVariant: "full" | "slim") => void;
  /*
    Moves the open trace into the finished list and returns it.
  */
  closeTrace: () => VoiceTrace | null;
}

let nextTraceId = 1;

export const useVoiceLatencyStore = create<VoiceLatencyState>()((set, get) => ({
  openTrace: null,
  traces: [],
  beginTrace: ({ now, engine }) =>
    set({
      openTrace: {
        id: nextTraceId++,
        path: null,
        instantCommandId: null,
        engine,
        promptVariant: null,
        transcript: "",
        words: [],
        marks: { holdStart: now },
      },
    }),
  mark: (mark, now) =>
    set((state) => {
      const trace = state.openTrace;
      if (trace === null) {
        return state;
      }
      /*
        The first reading of a mark wins. "lastWord" is the one exception:
        it has to keep moving while words arrive.
      */
      if (trace.marks[mark] !== undefined && mark !== "lastWord") {
        return state;
      }
      return { openTrace: { ...trace, marks: { ...trace.marks, [mark]: now } } };
    }),
  recordTranscript: ({ transcript, now }) =>
    set((state) => {
      const trace = state.openTrace;
      if (trace === null || transcript.trim().length === 0) {
        return state;
      }
      const holdStart = trace.marks.holdStart ?? now;
      return {
        openTrace: {
          ...trace,
          transcript,
          words: appendTraceWords({ words: trace.words, transcript, atMs: now - holdStart }),
          marks: { ...trace.marks, firstWord: trace.marks.firstWord ?? now, lastWord: now },
        },
      };
    }),
  setPath: ({ path, instantCommandId = null }) =>
    set((state) =>
      state.openTrace === null ? state : { openTrace: { ...state.openTrace, path, instantCommandId } },
    ),
  setPromptVariant: (promptVariant) =>
    set((state) => (state.openTrace === null ? state : { openTrace: { ...state.openTrace, promptVariant } })),
  closeTrace: () => {
    const trace = get().openTrace;
    if (trace === null) {
      return null;
    }
    set((state) => ({ openTrace: null, traces: [trace, ...state.traces].slice(0, MAX_KEPT_TRACES) }));
    return trace;
  },
}));

/*
  Called wherever a voice command's first change lands on the canvas: the
  instant command runner, and the chat transport when it applies the turn's
  first tool call. Stamps `firstAction` now and `uiPainted` two animation
  frames later (one frame for React to commit, one for the browser to paint
  it). A no-op when no voice command is in flight, so the typed chat path
  pays nothing for it.
*/
export function markVoiceActionApplied(): void {
  const store = useVoiceLatencyStore.getState();
  if (store.openTrace === null || store.openTrace.marks.firstAction !== undefined) {
    return;
  }
  store.mark("firstAction", performance.now());
  if (typeof requestAnimationFrame === "undefined") {
    return;
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      useVoiceLatencyStore.getState().mark("uiPainted", performance.now());
    });
  });
}
