"use client";

import { useCallback, useEffect, useRef } from "react";
import { useTheme } from "next-themes";
import posthog from "posthog-js";
import { ROOT_BLOCK_ID } from "@flock/email-sdk";
import type { BlockId } from "@flock/email-sdk";
import type { Id } from "@convex/_generated/dataModel";
import { getActiveEditorStore, peekEditorStore, useEditorStore } from "@/lib/editor-store";
import { collapseRepeatedPhrases } from "@/lib/voice-mode/collapse-repeats";
import { attachOtherDraftMarkup, pickVoiceTurnDocumentId } from "@/lib/voice-mode/voice-turn-target";
import type { SpokenReference } from "@/lib/voice-references/spoken-references-context";
import { deleteBlockAndReselect } from "@/lib/block-deletion";
import { planBlockCommand, type BlockCommandId } from "@/lib/voice-mode/block-commands";
import {
  INSTANT_COMMAND_LABELS,
  matchInstantCommand,
  TARGETED_INSTANT_COMMANDS,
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
  How long a draft switch may take before a spoken command gives up on it.
  A switch is a URL change the studio picks up and loads; it is usually a
  frame or two because every draft on the canvas is already loaded.
*/
const DRAFT_SWITCH_TIMEOUT_MS = 3000;

async function activateDraftAndWait(documentId: string): Promise<boolean> {
  const activateDraft = useDraftGroupCanvasBridge.getState().activateDraft;
  if (activateDraft === null) {
    return false;
  }
  activateDraft(documentId as Id<"documents">);
  const startedAt = performance.now();
  while (performance.now() - startedAt < DRAFT_SWITCH_TIMEOUT_MS) {
    const state = useEditorStore.getState();
    if (state.documentId === documentId && state.storedDoc[ROOT_BLOCK_ID] !== undefined) {
      return true;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 30));
  }
  return false;
}

const TARGET_VERBS: Partial<Record<InstantCommandId, string>> = {
  deleteTarget: "delete",
  duplicateTarget: "duplicate",
  moveUp: "move",
  moveDown: "move",
  twoColumns: "split into columns",
};

/*
  What a block command acts on: the last block or section pointed at while
  it was said ("delete THIS"), else the selected block.
*/
function pickCommandTarget(references: SpokenReference[]): { documentId: string; blockId: BlockId } | null {
  const pointed = [...references].reverse().find((reference) => reference.blockId !== undefined);
  if (pointed?.blockId !== undefined) {
    return {
      documentId: pointed.documentId,
      blockId: pointed.blockId as BlockId,
    };
  }
  const editor = getActiveEditorStore().getState();
  if (
    editor.documentId !== null &&
    editor.selectedBlockId !== null &&
    editor.doc[editor.selectedBlockId] !== undefined
  ) {
    return { documentId: editor.documentId, blockId: editor.selectedBlockId };
  }
  return null;
}

function readDocOf(documentId: string) {
  const active = getActiveEditorStore().getState();
  if (active.documentId === documentId) {
    return active.doc;
  }
  return peekEditorStore(documentId as Id<"documents">)?.getState().doc ?? null;
}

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
  Acting while the key is still held. Each pause in speech commits the
  words since the last one: an instant command after a short pause, a
  request to the agent after a longer one, so a breath in the middle of a
  sentence ("put this image… beside that one") is not sent half-said.
*/
const INSTANT_PAUSE_MS = 600;
const AGENT_PAUSE_MS = 1200;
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
  const firstLine =
    (reply ?? "")
      .split("\n")
      .find((line) => line.trim().length > 0)
      ?.trim() ?? "";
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
    prompt_variant: trace.promptVariant,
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
  const spokenReferences = useSpokenReferences({
    text: transcript,
    isListening: phase === "listening",
  });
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
  /*
    How much of this hold's transcript has already been acted on, and
    whether anything was. Reset on every new hold.
  */
  const committedLengthRef = useRef(0);
  const hasCommittedRef = useRef(false);
  const pauseTimerRef = useRef<number | null>(null);
  const isAgentBusyRef = useRef(isAgentBusy);
  useEffect(() => {
    isAgentBusyRef.current = isAgentBusy;
  });
  const finishTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const hasAgentBeenBusyRef = useRef(false);
  /*
    The loop's steps call each other across renders and timers, so they are
    reached through a ref that always holds the latest closures.
  */
  const stepsRef = useRef<{ finalize: () => void }>({ finalize: () => {} });
  const settleRef = useRef<() => void>(() => {});

  const showNotice = useCallback(
    (notice: { text: string; tone: "done" | "hint" | "error" }, lingerMs: number = NOTICE_LINGER_MS): void => {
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
    },
    [],
  );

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
      /*
        canUndo comes back from the server after each save, so right after a
        spoken edit it can still say false. The server orders this undo
        after that edit's save anyway, so ask it and correct the bar if
        there was nothing to undo.
      */
      case "undo":
        void editor.undo().then((outcome) => {
          if (!outcome.isOk) {
            showNotice({ text: "Nothing to undo", tone: "hint" });
          }
        });
        return { text: label, didAct: true };
      case "redo":
        void editor.redo().then((outcome) => {
          if (!outcome.isOk) {
            showNotice({ text: "Nothing to redo", tone: "hint" });
          }
        });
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
      case "deleteTarget":
      case "duplicateTarget":
      case "moveUp":
      case "moveDown":
      case "twoColumns":
        /*
          Block commands need a target and run through runBlockCommand.
        */
        return { text: label, didAct: false };
    }
  }, [showNotice]);

  /*
    Runs a block command on its target, opening the target's draft first
    when it is not the active one. Same ops as the block toolbar.
  */
  const runBlockCommand = useCallback(
    async ({
      commandId,
      target,
    }: {
      commandId: InstantCommandId;
      target: { documentId: string; blockId: BlockId };
    }): Promise<{ text: string; didAct: boolean }> => {
      if (getActiveEditorStore().getState().documentId !== target.documentId) {
        const isActive = await activateDraftAndWait(target.documentId);
        if (!isActive) {
          return {
            text: "I could not open that email. Click it and try again",
            didAct: false,
          };
        }
      }
      const state = getActiveEditorStore().getState();
      if (state.doc[target.blockId] === undefined) {
        return { text: "That is no longer there", didAct: false };
      }
      if (commandId === "deleteTarget") {
        const didDelete = deleteBlockAndReselect({
          state,
          blockId: target.blockId,
        });
        return didDelete
          ? { text: INSTANT_COMMAND_LABELS.deleteTarget, didAct: true }
          : { text: "That can't be deleted", didAct: false };
      }
      const plan = planBlockCommand({
        doc: state.doc,
        blockId: target.blockId,
        command: commandId as BlockCommandId,
      });
      if (plan.kind !== "op") {
        return {
          text: plan.kind === "nothing" ? plan.reason : "That needs Flock",
          didAct: false,
        };
      }
      const result = state.dispatch(plan.op);
      if (!result.isOk) {
        return {
          text: "That didn't work. Try saying it another way",
          didAct: false,
        };
      }
      state.selectBlock(target.blockId);
      return { text: INSTANT_COMMAND_LABELS[commandId], didAct: true };
    },
    [],
  );

  /*
    Sends a spoken command to the Flock agent, on the right draft.

    A command that names two drafts edits the one named last (see
    lib/voice-mode/voice-turn-target.ts), so that draft is made active
    first, exactly as a click on it would, and the content pointed at in
    the other draft travels with the message as markup.
  */
  const handToAgent = useCallback(
    async ({ prompt, spokenReferences }: { prompt: string; spokenReferences: SpokenReference[] }): Promise<void> => {
      const voice = useVoiceModeStore.getState();
      const turnDocumentId = pickVoiceTurnDocumentId({
        references: spokenReferences,
        activeDocumentId: useEditorStore.getState().documentId,
      });
      if (turnDocumentId !== null && turnDocumentId !== useEditorStore.getState().documentId) {
        const isActive = await activateDraftAndWait(turnDocumentId);
        if (!isActive) {
          voice.setVoiceTurn("none");
          if (useVoiceModeStore.getState().phase === "working") {
            closeTrace();
            voice.setPhase("idle");
          }
          showNotice({
            text: "I could not open that draft. Click it and try again",
            tone: "error",
          });
          return;
        }
      }
      const references = attachOtherDraftMarkup({
        references: spokenReferences,
        activeDocumentId: useEditorStore.getState().documentId,
        readStoredDoc: (documentId) => peekEditorStore(documentId as Id<"documents">)?.getState().storedDoc ?? null,
      });
      /*
        Before the handoff: a direct send flips this to "sent" inside it.
      */
      voice.setVoiceTurn("handed");
      const wasSent = sendVoicePromptThroughComposer({
        prompt,
        spokenReferences: references,
      });
      useVoiceLatencyStore.getState().mark("routed", performance.now());
      if (!wasSent) {
        voice.setVoiceTurn("none");
        if (useVoiceModeStore.getState().phase === "working") {
          closeTrace();
          voice.setPhase("idle");
        }
        showNotice({
          text: "Flock is not ready yet. Try again in a moment",
          tone: "error",
        });
      }
    },
    [closeTrace, showNotice],
  );

  /*
    Acts on the words spoken since the last commit: an instant command on
    the spot, anything else to the agent. Returns false when there was
    nothing new to act on.
  */
  const commitSegment = useCallback(
    ({ isRelease }: { isRelease: boolean }): boolean => {
      const transcript = useVoiceModeStore.getState().transcript;
      const fromIndex = Math.min(committedLengthRef.current, transcript.length);
      const segment = transcript.slice(fromIndex).trim();
      if (segment.length === 0) {
        return false;
      }
      committedLengthRef.current = transcript.length;
      hasCommittedRef.current = true;
      const latency = useVoiceLatencyStore.getState();
      const instantCommandId = matchInstantCommand(segment);
      if (instantCommandId !== null && TARGETED_INSTANT_COMMANDS.has(instantCommandId)) {
        const references = collectSpokenReferences({
          text: transcript,
          fromIndex,
        });
        const target = pickCommandTarget(references);
        const doc = target === null ? null : readDocOf(target.documentId);
        /*
          A block command that needs judgement (a whole section into
          columns) goes to the agent with what was pointed at.
        */
        if (
          target !== null &&
          doc !== null &&
          instantCommandId !== "deleteTarget" &&
          planBlockCommand({
            doc,
            blockId: target.blockId,
            command: instantCommandId as BlockCommandId,
          }).kind === "needs-agent"
        ) {
          if (latency.openTrace?.path !== "agent") {
            latency.setPath({ path: "agent" });
          }
          void handToAgent({ prompt: segment, spokenReferences: references });
          if (!isRelease) {
            showNotice({ text: `Sent to Flock: “${segment}”`, tone: "hint" });
          }
          return true;
        }
        if (latency.openTrace?.path === null || latency.openTrace?.path === undefined) {
          latency.setPath({ path: "instant", instantCommandId });
        }
        latency.mark("routed", performance.now());
        if (target === null) {
          showNotice({
            text: `Point at what to ${TARGET_VERBS[instantCommandId] ?? "change"}, or select it`,
            tone: "hint",
          });
          return true;
        }
        void runBlockCommand({ commandId: instantCommandId, target }).then((outcome) => {
          showNotice({
            text: outcome.text,
            tone: outcome.didAct ? "done" : "hint",
          });
          if (outcome.didAct) {
            markVoiceActionApplied();
          }
        });
        return true;
      }
      if (instantCommandId !== null) {
        if (latency.openTrace?.path === null || latency.openTrace?.path === undefined) {
          latency.setPath({
            path: instantCommandId === "discard" ? "dropped" : "instant",
            instantCommandId,
          });
        }
        latency.mark("routed", performance.now());
        const outcome = runInstantCommand(instantCommandId);
        showNotice({
          text: outcome.text,
          tone: outcome.didAct ? "done" : "hint",
        });
        if (outcome.didAct) {
          markVoiceActionApplied();
        }
        return true;
      }
      /*
        Read what was pointed at before the session that tracks it ends.
      */
      const spokenReferences = collectSpokenReferences({
        text: transcript,
        fromIndex,
      });
      if (latency.openTrace?.path !== "agent") {
        latency.setPath({ path: "agent" });
      }
      void handToAgent({ prompt: segment, spokenReferences });
      if (!isRelease) {
        showNotice({ text: `Sent to Flock: “${segment}”`, tone: "hint" });
      }
      return true;
    },
    [handToAgent, runBlockCommand, runInstantCommand, showNotice],
  );

  /*
    While the key is held, a pause commits what was said so far.
  */
  useEffect(() => {
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
    if (phase !== "listening") {
      return;
    }
    const pending = transcript.slice(committedLengthRef.current).trim();
    if (pending.length === 0) {
      return;
    }
    const isInstant = matchInstantCommand(pending) !== null;
    pauseTimerRef.current = window.setTimeout(
      () => {
        pauseTimerRef.current = null;
        if (useVoiceModeStore.getState().phase === "listening") {
          commitSegment({ isRelease: false });
        }
      },
      isInstant ? INSTANT_PAUSE_MS : AGENT_PAUSE_MS,
    );
  }, [phase, transcript, commitSegment]);

  const finalize = useCallback((): void => {
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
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

    const didCommitNow = commitSegment({ isRelease: true });
    endSpokenSession();

    if (!didCommitNow && !hasCommittedRef.current) {
      latency.setPath({ path: "dropped" });
      closeTrace();
      voice.setTranscript("");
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

    const isWaitingOnAgent = useVoiceModeStore.getState().voiceTurn !== "none";
    if (!isWaitingOnAgent) {
      /*
        Only instant commands this hold: they are done already.
      */
      voice.setTranscript("");
      voice.setPhase("idle");
      closeTraceAfterPaint();
      return;
    }
    voice.setPhase("working");
    /*
      A command sent mid-hold whose turn already ended before the key came
      up: the settle step will not see the busy signal rise again.
    */
    if (!didCommitNow && !isAgentBusyRef.current && useVoiceModeStore.getState().voiceTurn === "sent") {
      settleRef.current();
    }
  }, [closeTrace, closeTraceAfterPaint, commitSegment, endSpokenSession, showNotice]);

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
  const settle = useCallback((): void => {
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
      showNotice(
        {
          text: "Flock did not answer. Say “open chat” to see why",
          tone: "error",
        },
        REPLY_LINGER_MS,
      );
      return;
    }
    showNotice({ text: summarizeReply(voice.lastReply), tone: "done" }, REPLY_LINGER_MS);
  }, [closeTraceAfterPaint, showNotice]);
  useEffect(() => {
    settleRef.current = settle;
  });
  useEffect(() => {
    if (phase !== "working" || voiceTurn !== "sent") {
      /*
        Busy seen before this command's own request went out belongs to
        another turn (page load, or the turn queued ahead of it).
      */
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
    settle();
  }, [phase, voiceTurn, isAgentBusy, settle]);

  const getController = useCallback((): SpeechInputController => {
    controllerRef.current ??= createSpeechInputController({
      createRecognition: () => {
        const RecognitionConstructor = getSpeechRecognitionConstructor();
        return RecognitionConstructor === null ? null : new RecognitionConstructor();
      },
      configureRecognition: (recognition) => {
        configureVoiceRecognition({ recognition, engine: engineRef.current });
      },
      onTranscriptChange: (heard) => {
        const text = collapseRepeatedPhrases(heard);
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
      showNotice({
        text: "This browser has no speech recognition. Try Chrome",
        tone: "error",
      });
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
    committedLengthRef.current = 0;
    hasCommittedRef.current = false;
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
