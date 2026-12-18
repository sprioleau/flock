"use client";

import { useCallback, useEffect, useRef } from "react";
import { useTheme } from "next-themes";
import posthog from "posthog-js";
import { getActiveEditorStore } from "@/lib/editor-store";
import {
  INSTANT_COMMAND_LABELS,
  matchInstantCommand,
  type InstantCommandId,
} from "@/lib/voice-mode/instant-commands";
import {
  markVoiceActionApplied,
  summarizeVoiceTrace,
  useVoiceLatencyStore,
  type VoiceTrace,
} from "@/lib/voice-mode/voice-latency";
import {
  configureVoiceRecognition,
  probeVoiceRecognitionEngine,
  VOICE_ENGINE_LABELS,
  type VoiceRecognitionEngine,
} from "@/lib/voice-mode/voice-recognition";
import { useIsAgentBusy } from "../chat/agent-status";
import { sendVoicePromptThroughComposer } from "../chat/composer-handoff";
import {
  createSpeechInputController,
  getSpeechRecognitionConstructor,
  type SpeechInputController,
} from "../chat/speech-input-controller";
import { useDraftGroupCanvasBridge } from "../drafts/draft-group-canvas-bridge";
import { updatePanelPreferences } from "../panel-preferences";
import { collectSpokenReferences, useSpokenReferencesStore } from "../voice/spoken-references-store";
import { useSpokenReferences } from "../voice/use-spoken-references";
import { useVoiceModeStore } from "./voice-mode-store";

/*
  The voice command loop: one hold of the talk key in, one action out.

    hold ─▶ listen (words stream into the bar, "this" binds to the pointer)
    release ─▶ the recogniser hands over its final transcript
            ─▶ an INSTANT command runs on the spot, with no model
            ─▶ anything else goes to the Flock agent through the chat's own
               send path, carrying what was pointed at

  The agent here is the chat agent. Nothing in this file talks to a model:
  it hands the words to the composer seam (composer-handoff.ts) and watches
  the same busy signal the rest of the studio watches.

  Every step stamps the latency trace (lib/voice-mode/voice-latency.ts).
*/

/*
  How long to wait for the recogniser to finish after the key comes up
  before taking the words already heard. Chrome usually answers in well
  under half a second; this only guards the times it never answers.
*/
const FINISH_TIMEOUT_MS = 1500;
/*
  A press shorter than this with nothing heard was a tap, not a hold.
*/
const TAP_THRESHOLD_MS = 350;
/*
  How long a "done" line stays in the bar before it returns to its prompt.
*/
const NOTICE_LINGER_MS = 3200;
/*
  An answer from the agent is a sentence to read, so it stays longer.
*/
const REPLY_LINGER_MS = 7000;

/*
  The agent's answer, cut to what one line of the bar can hold. The whole
  answer is in the chat thread.
*/
const REPLY_MAX_LENGTH = 140;

function summarizeReply(reply: string | null): string {
  const firstLine = (reply ?? "").split("\n").find((line) => line.trim().length > 0)?.trim() ?? "";
  if (firstLine.length === 0) {
    return "Done";
  }
  return firstLine.length > REPLY_MAX_LENGTH ? `${firstLine.slice(0, REPLY_MAX_LENGTH - 1).trimEnd()}…` : firstLine;
}

function reportTrace(trace: VoiceTrace): void {
  const isPostHogLoaded = (posthog as unknown as { __loaded?: boolean }).__loaded === true;
  if (!isPostHogLoaded) {
    return;
  }
  const summary = summarizeVoiceTrace(trace);
  /*
    Timings and shape only. What the person said never leaves the browser
    through analytics.
  */
  posthog.capture("voice_command", {
    path: trace.path,
    instant_command: trace.instantCommandId,
    engine: trace.engine,
    word_count: trace.words.length,
    speaking_ms: summary.speakingMs,
    finalize_ms: summary.finalizeMs,
    route_ms: summary.routeMs,
    action_ms: summary.actionMs,
    paint_ms: summary.paintMs,
    felt_ms: summary.feltMs,
    total_ms: summary.totalMs,
  });
}

export function useVoiceCommands(): {
  isSpeechSupported: boolean;
  beginHold: () => void;
  endHold: () => void;
  cancelHold: () => void;
} {
  const transcript = useVoiceModeStore((state) => state.transcript);
  const phase = useVoiceModeStore((state) => state.phase);
  const isAgentBusy = useIsAgentBusy();
  const { setTheme } = useTheme();
  const setThemeRef = useRef(setTheme);
  useEffect(() => {
    setThemeRef.current = setTheme;
  });

  /*
    Spoken references (PR 97's machinery): while the key is held the pointer
    is sampled and "this", "the third one" and "the purple one" resolve to
    real blocks, exactly as they do for the composer's mic.
  */
  const spokenReferences = useSpokenReferences({ text: transcript, isListening: phase === "listening" });
  const { beginSession: beginSpokenSession, endSession: endSpokenSession } = spokenReferences;

  const engineRef = useRef<VoiceRecognitionEngine>("cloud");
  useEffect(() => {
    let isCurrent = true;
    void probeVoiceRecognitionEngine(navigator.language).then((engine) => {
      if (isCurrent) {
        engineRef.current = engine;
      }
    });
    return () => {
      isCurrent = false;
    };
  }, []);

  const controllerRef = useRef<SpeechInputController | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const hasAgentBeenBusyRef = useRef(false);
  /*
    The loop's steps call each other across renders and timers, so they are
    reached through a ref that always holds the latest closures.
  */
  const stepsRef = useRef<{ finalize: () => void }>({ finalize: () => {} });

  const showNotice = useCallback((
    notice: { text: string; tone: "done" | "hint" | "error" },
    lingerMs: number = NOTICE_LINGER_MS,
  ): void => {
    useVoiceModeStore.getState().setNotice(notice);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      if (useVoiceModeStore.getState().phase === "idle") {
        useVoiceModeStore.getState().setNotice(null);
      }
    }, lingerMs);
  }, []);

  const closeTrace = useCallback((): void => {
    const trace = useVoiceLatencyStore.getState().closeTrace();
    if (trace !== null && trace.path !== "dropped") {
      reportTrace(trace);
    }
  }, []);

  /*
    The paint mark lands two frames after a change is applied (see
    voice-latency.ts), and a fast turn can settle inside those frames.
    Closing a frame later keeps the paint time on the trace. Only the trace
    that was open when this was called is closed: a new hold may have begun.
  */
  const closeTraceAfterPaint = useCallback((): void => {
    const traceId = useVoiceLatencyStore.getState().openTrace?.id;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (useVoiceLatencyStore.getState().openTrace?.id === traceId) {
            closeTrace();
          }
        });
      });
    });
  }, [closeTrace]);

  /*
    Runs an instant command against the app's own state. Returns the line
    for the bar, and whether anything actually changed.
  */
  const runInstantCommand = useCallback((commandId: InstantCommandId): { text: string; didAct: boolean } => {
    const label = INSTANT_COMMAND_LABELS[commandId];
    const editor = getActiveEditorStore().getState();
    const canvas = useDraftGroupCanvasBridge.getState();
    switch (commandId) {
      case "undo":
        if (!editor.canUndo) {
          return { text: "Nothing to undo", didAct: false };
        }
        void editor.undo();
        return { text: label, didAct: true };
      case "redo":
        if (!editor.canRedo) {
          return { text: "Nothing to redo", didAct: false };
        }
        void editor.redo();
        return { text: label, didAct: true };
      case "openChat":
        updatePanelPreferences({ isChatPanelExpanded: true });
        return { text: label, didAct: true };
      case "closeChat":
        updatePanelPreferences({ isChatPanelExpanded: false });
        return { text: label, didAct: true };
      case "lightMode":
        setThemeRef.current("light");
        return { text: label, didAct: true };
      case "darkMode":
        setThemeRef.current("dark");
        return { text: label, didAct: true };
      case "zoomIn":
      case "zoomOut":
        if (canvas.zoomCanvas === null) {
          return { text: "The canvas is not ready", didAct: false };
        }
        canvas.zoomCanvas(commandId === "zoomIn" ? "in" : "out");
        return { text: label, didAct: true };
      case "zoomToFit":
        if (canvas.fitCanvasToView === null) {
          return { text: "The canvas is not ready", didAct: false };
        }
        canvas.fitCanvasToView();
        return { text: label, didAct: true };
      case "showMobile":
        editor.setViewport("mobile");
        return { text: label, didAct: true };
      case "showDesktop":
        editor.setViewport("desktop");
        return { text: label, didAct: true };
      case "discard":
        return { text: label, didAct: false };
    }
  }, []);

  const finalize = useCallback((): void => {
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
    const voice = useVoiceModeStore.getState();
    if (voice.phase !== "listening" && voice.phase !== "finishing") {
      return;
    }
    const latency = useVoiceLatencyStore.getState();
    const now = performance.now();
    /*
      A session that ended on its own (an error, a recogniser that gave up)
      never saw the key come up; its release is now.
    */
    latency.mark("release", now);
    latency.mark("finalTranscript", now);
    const heldMs = now - (latency.openTrace?.marks.holdStart ?? now);
    const spokenText = voice.transcript.trim();

    if (spokenText.length === 0) {
      latency.setPath({ path: "dropped" });
      closeTrace();
      endSpokenSession();
      voice.setPhase("idle");
      /*
        An error from the recogniser already wrote its own line.
      */
      if (useVoiceModeStore.getState().notice?.tone !== "error") {
        showNotice({
          text: heldMs < TAP_THRESHOLD_MS ? "Hold the key down while you speak" : "I did not catch that. Try again",
          tone: "hint",
        });
      }
      return;
    }

    const instantCommandId = matchInstantCommand(spokenText);
    if (instantCommandId !== null) {
      latency.setPath({
        path: instantCommandId === "discard" ? "dropped" : "instant",
        instantCommandId,
      });
      latency.mark("routed", performance.now());
      const outcome = runInstantCommand(instantCommandId);
      endSpokenSession();
      voice.setTranscript("");
      voice.setPhase("idle");
      showNotice({ text: outcome.text, tone: outcome.didAct ? "done" : "hint" });
      if (!outcome.didAct) {
        closeTrace();
        return;
      }
      markVoiceActionApplied();
      closeTraceAfterPaint();
      return;
    }

    /*
      Before the handoff: a direct send flips this to "sent" inside it.
    */
    voice.setVoiceTurn("handed");
    const wasSent = sendVoicePromptThroughComposer({
      prompt: spokenText,
      spokenReferences: collectSpokenReferences({ text: spokenText }),
    });
    latency.mark("routed", performance.now());
    endSpokenSession();
    if (!wasSent) {
      voice.setVoiceTurn("none");
      latency.setPath({ path: "dropped" });
      closeTrace();
      voice.setPhase("idle");
      showNotice({ text: "Flock is not ready yet. Try again in a moment", tone: "error" });
      return;
    }
    latency.setPath({ path: "agent" });
    hasAgentBeenBusyRef.current = false;
    voice.setPhase("working");
  }, [closeTrace, closeTraceAfterPaint, endSpokenSession, runInstantCommand, showNotice]);

  useEffect(() => {
    stepsRef.current = { finalize };
  });

  /*
    The agent turn a spoken command started has settled once ITS request
    has gone out and the shared busy signal has gone up and come back down.
    A command spoken over a working agent waits in the chat's queue first
    (voiceTurn "handed"); the end of the turn ahead of it is not its own.
  */
  const voiceTurn = useVoiceModeStore((state) => state.voiceTurn);
  useEffect(() => {
    if (phase !== "working" || voiceTurn !== "sent") {
      hasAgentBeenBusyRef.current = false;
      return;
    }
    if (isAgentBusy) {
      hasAgentBeenBusyRef.current = true;
      return;
    }
    if (!hasAgentBeenBusyRef.current) {
      return;
    }
    hasAgentBeenBusyRef.current = false;
    useVoiceLatencyStore.getState().mark("settled", performance.now());
    closeTraceAfterPaint();
    const voice = useVoiceModeStore.getState();
    voice.setTranscript("");
    voice.setVoiceTurn("none");
    voice.setPhase("idle");
    if (voice.lastReply === null) {
      /*
        The turn ended with nothing from the agent: it failed or was stopped.
        The chat thread has the reason.
      */
      showNotice({ text: "Flock did not answer. Say “open chat” to see why", tone: "error" }, REPLY_LINGER_MS);
      return;
    }
    showNotice({ text: summarizeReply(voice.lastReply), tone: "done" }, REPLY_LINGER_MS);
  }, [phase, voiceTurn, isAgentBusy, closeTraceAfterPaint, showNotice]);

  const getController = useCallback((): SpeechInputController => {
    controllerRef.current ??= createSpeechInputController({
      createRecognition: () => {
        const RecognitionConstructor = getSpeechRecognitionConstructor();
        return RecognitionConstructor === null ? null : new RecognitionConstructor();
      },
      configureRecognition: (recognition) => {
        configureVoiceRecognition({ recognition, engine: engineRef.current });
      },
      onTranscriptChange: (text) => {
        useVoiceModeStore.getState().setTranscript(text);
        useVoiceLatencyStore.getState().recordTranscript({ transcript: text, now: performance.now() });
      },
      onListeningChange: (isListening) => {
        if (!isListening) {
          stepsRef.current.finalize();
        }
      },
      onError: (message) => {
        useVoiceModeStore.getState().setNotice({ text: message, tone: "error" });
      },
    });
    return controllerRef.current;
  }, []);

  const beginHold = useCallback((): void => {
    if (useVoiceModeStore.getState().phase === "listening") {
      return;
    }
    if (useVoiceModeStore.getState().phase === "finishing") {
      /*
        The key went down again before the recogniser had finished the last
        command. Take that command as heard so far and start the next one;
        a fast talker must not have a press ignored.
      */
      controllerRef.current?.abort();
      stepsRef.current.finalize();
    }
    const voice = useVoiceModeStore.getState();
    if (getSpeechRecognitionConstructor() === null) {
      showNotice({ text: "This browser has no speech recognition. Try Chrome", tone: "error" });
      return;
    }
    /*
      Talking over a working agent is allowed: the new command queues behind
      the turn in flight, the way a typed message would. Its trace replaces
      the unfinished one.
    */
    useVoiceLatencyStore.getState().closeTrace();
    useVoiceLatencyStore.getState().beginTrace({
      now: performance.now(),
      engine: VOICE_ENGINE_LABELS[engineRef.current],
    });
    voice.setNotice(null);
    voice.setTranscript("");
    beginSpokenSession(0);
    voice.setPhase("listening");
    getController().start("");
  }, [beginSpokenSession, getController, showNotice]);

  const endHold = useCallback((): void => {
    const voice = useVoiceModeStore.getState();
    if (voice.phase !== "listening") {
      return;
    }
    useVoiceLatencyStore.getState().mark("release", performance.now());
    voice.setPhase("finishing");
    getController().stop();
    finishTimerRef.current = window.setTimeout(() => {
      finishTimerRef.current = null;
      /*
        The recogniser never reported back. Take what was heard.
      */
      controllerRef.current?.abort();
      stepsRef.current.finalize();
    }, FINISH_TIMEOUT_MS);
  }, [getController]);

  const cancelHold = useCallback((): void => {
    const voice = useVoiceModeStore.getState();
    if (voice.phase !== "listening" && voice.phase !== "finishing") {
      return;
    }
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
    /*
      Idle FIRST. Aborting makes the recogniser report that it stopped, and
      that report is what normally finalises a command: with the phase still
      "listening" the cancelled words would be sent.
    */
    voice.setTranscript("");
    voice.setPhase("idle");
    controllerRef.current?.abort();
    useVoiceLatencyStore.getState().setPath({ path: "dropped" });
    closeTrace();
    endSpokenSession();
    showNotice({ text: "Cancelled", tone: "hint" });
  }, [closeTrace, endSpokenSession, showNotice]);

  /*
    Leaving the studio mid-sentence must not leave a microphone open or a
    session bound to the canvas.
  */
  useEffect(() => {
    return () => {
      /*
        Idle before the abort, for the same reason as cancelHold.
      */
      useVoiceModeStore.getState().setTranscript("");
      useVoiceModeStore.getState().setPhase("idle");
      controllerRef.current?.abort();
      if (finishTimerRef.current !== null) {
        window.clearTimeout(finishTimerRef.current);
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      if (useSpokenReferencesStore.getState().fromIndex !== null) {
        useSpokenReferencesStore.getState().endSession();
      }
      const voice = useVoiceModeStore.getState();
      voice.setTranscript("");
      voice.setPhase("idle");
    };
  }, []);

  return {
    isSpeechSupported: getSpeechRecognitionConstructor() !== null,
    beginHold,
    endHold,
    cancelHold,
  };
}
