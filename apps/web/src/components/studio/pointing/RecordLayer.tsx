"use client";

import { ReferenceOutlines, readCanvasClip, type OutlineBox } from "../voice/SpokenReferenceHighlights";
import { liftRestingTarget } from "@/lib/voice-references/pointer-trail";
import { CANVAS_PILL_SURFACE_CLASS_NAME, TALK_BAR_BOTTOM_PX } from "../canvas-pill/CanvasPill";
import { cn } from "@/lib/utils";
import { CheckIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { drawCanvasArea } from "@/lib/pointing/canvas-picture";
import { formatClock } from "@/lib/pointing/format-clock";
import { MAX_RECORDING_FRAMES, MAX_RECORDING_MS, type PointedRecording, type RecordingStep } from "@/lib/pointing/pointed-context";
import { addWords, pickPictured, readTranscript, trimMoments, type RecordedMoment, type SpokenWord } from "@/lib/pointing/recording";
import { describeTarget, findTargetElement, hitTestCanvas } from "@/lib/voice-references/canvas-targets";
import { useEditorStore } from "@/lib/editor-store";
import { handOffPromptToComposer } from "../chat/composer-handoff";
import { CanvasPointerLayer, useCanvasClip } from "./CanvasPointerLayer";
import { placeMoment, readMoment } from "./read-moment";
import { startRecorder, type Recorder } from "./recorder";
import { usePointingStore } from "./pointing-store";

/*
  Record a message: talk while pointing and clicking on the canvas. Clicks
  are for showing, so nothing on the canvas changes while this is open.

  Finishing puts the words in the composer to check before sending, with
  the recording beside them.
*/

const REST_MS = 900;
const SAMPLE_MS = 150;
const RIPPLE_MS = 600;

export function RecordLayer() {
  const isRecording = usePointingStore((state) => state.mode === "record");
  return isRecording ? <CanvasRecorder /> : null;
}

type Phase = "asking" | "recording" | "finishing";

function CanvasRecorder() {
  const [phase, setPhase] = useState<Phase>("asking");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [transcript, setTranscript] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [ripples, setRipples] = useState<{ id: number; x: number; y: number }[]>([]);
  const recorderRef = useRef<Recorder | null>(null);
  const momentsRef = useRef<RecordedMoment[]>([]);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const isFinishingRef = useRef(false);

  useEffect(() => {
    let isWanted = true;
    useEditorStore.getState().selectBlock(null);
    /*
      After this effect has settled, so a double mount in development asks
      once.
    */
    const timer = setTimeout(() => {
      void startRecorder({ shouldRecordScreen: usePointingStore.getState().shouldRecordScreen, onTranscript: setTranscript, onProblem: setProblem, getIsStillWanted: () => isWanted }).then((recorder) => {
        if (recorder === null) {
          return;
        }
        recorderRef.current = recorder;
        if (!recorder.hasMicrophone) {
          setProblem("No microphone, so only your clicks are recorded. You can type the rest after.");
        } else if (!recorder.canWriteDownSpeech) {
          setProblem("This browser can't write down what you say. You can type it after.");
        }
        setPhase("recording");
      });
    }, 0);
    return () => {
      isWanted = false;
      clearTimeout(timer);
      if (!isFinishingRef.current) {
        recorderRef.current?.cancel();
      }
    };
  }, []);

  useEffect(() => {
    if (phase !== "recording") {
      return;
    }
    let restingOn: { key: string; since: number; isNoted: boolean } | null = null;
    const interval = setInterval(() => {
      const recorder = recorderRef.current;
      if (recorder === null) {
        return;
      }
      const atMs = performance.now() - recorder.startedAt;
      setElapsedMs(atMs);
      if (atMs >= MAX_RECORDING_MS) {
        void finish();
        return;
      }
      const point = pointerRef.current;
      const target = point === null ? null : hitTestCanvas(point);
      const key = target === null ? "" : `${target.documentId}/${target.blockId ?? ""}`;
      if (point === null || target === null || target.blockId === undefined) {
        restingOn = null;
        return;
      }
      if (restingOn?.key !== key) {
        restingOn = { key, since: atMs, isNoted: false };
        return;
      }
      if (!restingOn.isNoted && atMs - restingOn.since >= REST_MS) {
        restingOn.isNoted = true;
        const last = momentsRef.current.at(-1);
        if (last?.step.block?.id !== target.blockId || last.step.documentId !== target.documentId) {
          const moment = readMoment({ point, atMs: restingOn.since, action: "point" });
          if (moment !== null) {
            momentsRef.current.push(moment);
          }
        }
      }
    }, SAMPLE_MS);
    return () => clearInterval(interval);
     
  }, [phase]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      /*
        Escape keeps what was said, the same as it does for dictation.
      */
      if (event.key === "Escape" && phase === "asking") {
        event.preventDefault();
        cancel();
      } else if (event.key === "Escape") {
        event.preventDefault();
        void finish();
      }
      if (event.key === "Escape" || event.key.length === 1) {
        event.stopPropagation();
      }
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
     
  }, [phase]);

  function click(point: { x: number; y: number }) {
    const recorder = recorderRef.current;
    if (recorder === null || phase !== "recording") {
      return;
    }
    const moment = readMoment({ point, atMs: performance.now() - recorder.startedAt, action: "click" });
    if (moment !== null) {
      /*
        The rest that led up to a click is the click.
      */
      const last = momentsRef.current.at(-1);
      if (last?.step.action === "point" && last.step.block?.id === moment.step.block?.id && last.step.documentId === moment.step.documentId) {
        momentsRef.current.pop();
      }
      momentsRef.current.push(moment);
    }
    const id = performance.now();
    setRipples((current) => [...current, { id, ...point }]);
    setTimeout(() => setRipples((current) => current.filter((ripple) => ripple.id !== id)), RIPPLE_MS);
  }

  function cancel() {
    recorderRef.current?.cancel();
    usePointingStore.getState().setMode("off");
  }

  async function finish() {
    const recorder = recorderRef.current;
    if (recorder === null || isFinishingRef.current) {
      return;
    }
    isFinishingRef.current = true;
    const durationMs = Math.round(performance.now() - recorder.startedAt);
    setPhase("finishing");
    const { words, media } = await recorder.finish();
    keepRecording({ durationMs, words, media, moments: trimMoments(momentsRef.current) });
    usePointingStore.getState().setMode("off");
    handOffPromptToComposer(readTranscript(words), { shouldAppend: true });
  }

  return (
    <>
      <CanvasPointerLayer
        label="Recording. Talk and click on what you mean."
        testId="record-layer"
        onPointerMove={(event) => {
          pointerRef.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerDown={(event) => {
          if (event.button === 0) {
            click({ x: event.clientX, y: event.clientY });
          }
        }}
      >
        {phase === "recording" ? <PointedOutline pointerRef={pointerRef} /> : null}
        {ripples.map((ripple) => (
          <span
            key={ripple.id}
            className="pointer-events-none fixed size-10 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full border-2 border-destructive bg-destructive/20"
            style={{ left: ripple.x, top: ripple.y }}
          />
        ))}
      </CanvasPointerLayer>
      <RecordBar phase={phase} elapsedMs={elapsedMs} transcript={transcript} problem={problem} onFinish={() => void finish()} onCancel={cancel} />
    </>
  );
}

/*
  Puts the recording in the composer at once and draws its pictures after,
  so stopping never feels slow.
*/
function keepRecording({ durationMs, words, media, moments }: { durationMs: number; words: SpokenWord[]; media: { url: string; hasVideo: boolean } | null; moments: RecordedMoment[] }) {
  const said = addWords({ moments, words });
  const steps: RecordingStep[] = said.map(({ moment, said: spoken }) => ({ ...moment.step, ...(spoken === undefined ? {} : { said: spoken }) }));
  const id = crypto.randomUUID();
  const recording: PointedRecording = { durationMs, steps, frames: [] };
  usePointingStore.getState().setRecording({ id, recording, media, isDrawing: true });
  void drawFrames({ recording, moments, indexes: pickPictured({ said, limit: MAX_RECORDING_FRAMES }) })
    .catch(() => recording)
    .then((drawn) => usePointingStore.getState().finishRecording({ id, recording: drawn }));
}

async function drawFrames({ recording, moments, indexes }: { recording: PointedRecording; moments: RecordedMoment[]; indexes: number[] }): Promise<PointedRecording> {
  const frames: string[] = [];
  const steps = [...recording.steps];
  for (const index of indexes) {
    const moment = moments[index]!;
    const placed = placeMoment(moment);
    const picture = placed === null ? null : await drawCanvasArea({ documentId: moment.step.documentId, ...placed }).catch(() => null);
    if (picture !== null) {
      steps[index] = { ...steps[index]!, frameIndex: frames.length };
      frames.push(picture);
    }
  }
  return { ...recording, steps, frames };
}

/*
  Shows what resting or clicking would mean, so the person knows what the
  agent will get. Resting on text means its section and clicking marks the
  exact block, the same as while holding Space, drawn with the same outline.
*/
function PointedOutline({ pointerRef }: { pointerRef: React.RefObject<{ x: number; y: number } | null> }) {
  const [view, setView] = useState<{ boxes: OutlineBox[]; clip: ReturnType<typeof readCanvasClip> }>({ boxes: [], clip: null });
  useEffect(() => {
    let frame = 0;
    let previous = "";
    function tick() {
      const point = pointerRef.current;
      const rawHit = point === null ? null : hitTestCanvas(point);
      const hit = rawHit === null ? null : liftRestingTarget(rawHit);
      const level = hit?.blockId === undefined ? null : hit.blockType === "section" ? ("section" as const) : ("block" as const);
      const target = hit === null || level === null ? null : { ...hit, level };
      const found = target === null ? null : findTargetElement(target);
      const element = (found?.getAttribute("data-block-type") === "button" ? found.querySelector<HTMLElement>("a") : null) ?? found;
      const clip = readCanvasClip();
      const boxes: OutlineBox[] = [];
      if (target !== null && element !== null && element !== undefined) {
        const rect = element.getBoundingClientRect();
        const description = describeTarget(target);
        boxes.push({
          key: `${target.documentId}:${target.blockId}`,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          level: target.level,
          label: description === null ? "" : target.level === "block" ? description.label : `${description.label} · ${description.title}`,
          tagShiftX: clip === null ? 0 : Math.max(0, clip.left - rect.left),
          tagInside: clip !== null && rect.top - 18 < clip.top,
        });
      }
      const signature = JSON.stringify([boxes, clip]);
      if (signature !== previous) {
        previous = signature;
        setView({ boxes, clip });
      }
      frame = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(frame);
  }, [pointerRef]);
  return <ReferenceOutlines boxes={view.boxes} clip={view.clip} />;
}

/*
  The same bar as holding Space, in the same place, so talking to the agent
  looks like one thing. Its line says the promise of this ending: nothing
  changes until the message is sent.
*/
function RecordBar({ phase, elapsedMs, transcript, problem, onFinish, onCancel }: { phase: Phase; elapsedMs: number; transcript: string; problem: string | null; onFinish: () => void; onCancel: () => void }) {
  const clip = useCanvasClip();
  const isScreen = usePointingStore((state) => state.shouldRecordScreen);
  const hint =
    phase === "asking"
      ? isScreen
        ? "Choose what to share, or skip it to record your voice and clicks only"
        : "Starting the microphone…"
      : "Talk and click on what you mean. Nothing changes until you send.";
  return createPortal(
    <div
      className="pointer-events-none fixed z-50 flex justify-center px-4"
      style={{ left: clip.left, width: clip.right - clip.left, bottom: window.innerHeight - clip.bottom + TALK_BAR_BOTTOM_PX }}
    >
      <div
        role="dialog"
        aria-label="Recording a message"
        className={cn(
          "pointer-events-auto flex min-h-12 w-full max-w-xl items-center gap-1 py-1.5 pr-1.5 pl-1.5",
          "animate-in fade-in-0 slide-in-from-bottom-2 duration-200",
          CANVAS_PILL_SURFACE_CLASS_NAME,
          phase === "recording" && "border-destructive/50 ring-3 ring-destructive/10",
        )}
        data-phase={phase}
        data-testid="record-bar"
      >
        <span
          className={cn(
            "relative flex h-9 shrink-0 items-center gap-2 rounded-lg px-2.5 text-sm tabular-nums",
            phase === "recording" ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground",
          )}
        >
          <span className={cn("size-2 rounded-full", phase === "recording" ? "animate-pulse bg-destructive" : "bg-muted-foreground")} aria-hidden />
          {formatClock(elapsedMs)}
        </span>
        <p className="line-clamp-2 min-w-0 flex-1 px-2 text-sm leading-6 text-pretty" aria-live="polite">
          {transcript === "" ? <span className="text-muted-foreground">{problem ?? hint}</span> : readTail(transcript)}
        </p>
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={phase === "finishing"}>
          <XIcon />
          Discard
        </Button>
        <Button size="sm" onClick={onFinish} disabled={phase !== "recording"}>
          <CheckIcon />
          Done
        </Button>
      </div>
    </div>,
    document.body,
  );
}

const TAIL_LENGTH = 110;

/*
  The newest words, from the start of one.
*/
function readTail(transcript: string): string {
  if (transcript.length <= TAIL_LENGTH) {
    return transcript;
  }
  const tail = transcript.slice(-TAIL_LENGTH);
  return `…${tail.slice(tail.indexOf(" "))}`;
}
