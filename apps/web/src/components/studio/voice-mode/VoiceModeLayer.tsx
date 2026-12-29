"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CheckIcon, InfoIcon, Loader2Icon, MicIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import {
  CANVAS_PILL_SURFACE_CLASS_NAME,
  TALK_BAR_BOTTOM_PX,
} from "../canvas-pill/CanvasPill";
import { updatePanelPreferences } from "../panel-preferences";
import { SpokenTranscript } from "../voice/SpokenTranscript";
import { getCanTalkFrom, getIsTalkKey } from "./talk-key";
import { usePointingStore } from "../pointing/pointing-store";
import { useVoiceCommands } from "./use-voice-commands";
import { useVoiceModeStore, type VoiceNoticeTone } from "./voice-mode-store";
import { VoiceTimingPanel } from "./VoiceTimingPanel";

/*
  Voice mode's surface: one bar over the canvas.

    off ─▶ a small "Voice mode" pill
    on  ─▶ [mic] what Flock heard / is doing / answered   [timing] [x]

  ONE AGENT. Turning the mode on folds the chat panel away, because the
  Flock agent that lives there is the one being spoken to here. Everything
  said and answered still lands in that thread; the bar is a second way to
  reach the same agent, not a second agent.

  The bar sits one row above the corner dock so it never fights the zoom
  and settings pills for the canvas's bottom edge on a narrow window.
*/
const BAR_BOTTOM_PX = TALK_BAR_BOTTOM_PX;

/*
  The timing panel is for building voice mode, not for using it.
*/
const IS_TIMING_PANEL_SHOWN = process.env.NODE_ENV !== "production";

const FOLDED_CHAT_SELECTOR = '[data-testid="chat-panel"][data-expanded="false"]';

const NOTICE_ICONS: Record<VoiceNoticeTone, typeof CheckIcon> = {
  done: CheckIcon,
  hint: InfoIcon,
  error: TriangleAlertIcon,
};

const NOTICE_ICON_CLASS_NAMES: Record<VoiceNoticeTone, string> = {
  done: "text-emerald-600 dark:text-emerald-400",
  hint: "text-muted-foreground",
  error: "text-destructive",
};

/*
  At most three lines, anchored to the newest words: a long hold lets its
  start scroll away under a fade instead of growing the bar up the screen.
*/
function CappedTranscript({ text, isFinishing }: { text: string; isFinishing: boolean }) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const [isClipped, setIsClipped] = useState(false);
  useLayoutEffect(() => {
    const container = containerRef.current;
    const content = container?.firstElementChild;
    if (container !== null && content !== null && content !== undefined) {
      /*
        justify-end pushes the overflow out of the top, which scrollHeight
        does not count, so compare the content's own height.
      */
      setIsClipped(content.getBoundingClientRect().height > container.clientHeight + 1);
    }
  }, [text]);
  return (
    <span
      ref={containerRef}
      className={cn(
        "flex max-h-[4.5rem] min-w-0 flex-col justify-end overflow-hidden",
        isClipped && "[mask-image:linear-gradient(to_bottom,transparent,black_1.5rem)]",
      )}
      data-testid="voice-bar-transcript"
      data-clipped={isClipped}
    >
      <SpokenTranscript text={text} className={cn(isFinishing && "opacity-70")} />
    </span>
  );
}

function VoiceBarStatus() {
  const phase = useVoiceModeStore((state) => state.phase);
  const transcript = useVoiceModeStore((state) => state.transcript);
  const notice = useVoiceModeStore((state) => state.notice);

  if (phase === "listening" || phase === "finishing") {
    if (transcript.trim().length === 0) {
      return <span className="text-muted-foreground">Listening…</span>;
    }
    return <CappedTranscript text={transcript} isFinishing={phase === "finishing"} />;  }
  if (phase === "working") {
    return (
      <span className="flex min-w-0 items-center gap-2">
        <Loader2Icon className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden />
        <span className="min-w-0 truncate">
          <span className="text-muted-foreground">Flock is on it: </span>“{transcript}”
        </span>
      </span>
    );
  }
  if (notice !== null) {
    const NoticeIcon = NOTICE_ICONS[notice.tone];
    return (
      <span className="flex min-w-0 items-start gap-2" data-tone={notice.tone} data-testid="voice-bar-notice">
        <NoticeIcon className={cn("mt-1 size-3.5 shrink-0", NOTICE_ICON_CLASS_NAMES[notice.tone])} aria-hidden />
        <span className="min-w-0">{notice.text}</span>
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
      Hold <Kbd>Space</Kbd> to change it as you talk, or press <Kbd>R</Kbd> to talk first
    </span>
  );
}

function VoiceBar() {
  const { beginHold, endHold, cancelHold } = useVoiceCommands();
  const phase = useVoiceModeStore((state) => state.phase);
  const isListening = phase === "listening";
  /*
    Which input is holding the microphone open, so a key release never ends
    a hold the mouse started (and the other way round).
  */
  const holdSourceRef = useRef<"key" | "pointer" | null>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && holdSourceRef.current !== null) {
        holdSourceRef.current = null;
        cancelHold();
        return;
      }
      if (!getIsTalkKey(event)) {
        return;
      }
      /*
        Sending a command leaves focus in the chat composer, which is folded
        out of sight in voice mode. A field nobody can see must not swallow
        the talk key, so focus is taken back from it.
      */
      const foldedChatField =
        event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(FOLDED_CHAT_SELECTOR) : null;
      if (foldedChatField !== null && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      } else if (!getCanTalkFrom(event.target)) {
        return;
      }
      /*
        The talk key belongs to voice mode while it is on: the page must not
        scroll under it, and a held key repeats.
      */
      event.preventDefault();
      if (event.repeat || holdSourceRef.current !== null) {
        return;
      }
      holdSourceRef.current = "key";
      beginHold();
    };
    const handleKeyUp = (event: KeyboardEvent): void => {
      if (event.code !== "Space" || holdSourceRef.current !== "key") {
        return;
      }
      event.preventDefault();
      holdSourceRef.current = null;
      endHold();
    };
    /*
      A window that loses focus never sees the key come up.
    */
    const handleBlur = (): void => {
      if (holdSourceRef.current !== null) {
        holdSourceRef.current = null;
        endHold();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [beginHold, endHold, cancelHold]);

  const beginPointerHold = (): void => {
    if (holdSourceRef.current !== null) {
      return;
    }
    holdSourceRef.current = "pointer";
    beginHold();
  };
  const endPointerHold = (): void => {
    if (holdSourceRef.current !== "pointer") {
      return;
    }
    holdSourceRef.current = null;
    endHold();
  };

  return (
    <div
      className={cn(
        "pointer-events-auto flex min-h-12 max-w-full items-center gap-1 py-1.5 pr-1.5 pl-1.5",
        "animate-in fade-in-0 slide-in-from-bottom-2 duration-200",
        CANVAS_PILL_SURFACE_CLASS_NAME,
        isListening && "border-primary/60 ring-3 ring-primary/15",
      )}
      role="region"
      aria-label="Voice mode"
      data-phase={phase}
      data-testid="voice-bar"
    >
      <IconButtonTooltip label="Hold to talk" delay={600}>
        <button
          type="button"
          className={cn(
            "relative flex size-9 shrink-0 touch-none items-center justify-center rounded-lg outline-none select-none",
            "focus-visible:ring-2 focus-visible:ring-ring",
            isListening
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-foreground hover:bg-muted-foreground/20",
          )}
          aria-label="Hold to talk"
          aria-pressed={isListening}
          onPointerDown={(event) => {
            if (event.button !== 0) {
              return;
            }
            event.currentTarget.setPointerCapture(event.pointerId);
            beginPointerHold();
          }}
          onPointerUp={endPointerHold}
          onPointerCancel={endPointerHold}
          onKeyDown={(event) => {
            if ((event.key === " " || event.key === "Enter") && !event.repeat) {
              event.preventDefault();
              beginPointerHold();
            }
          }}
          onKeyUp={(event) => {
            if (event.key === " " || event.key === "Enter") {
              event.preventDefault();
              endPointerHold();
            }
          }}
          onBlur={endPointerHold}
          data-testid="voice-bar-mic"
        >
          {isListening ? (
            <span className="absolute inset-0 animate-ping rounded-lg bg-primary/40 motion-reduce:hidden" aria-hidden />
          ) : null}
          <MicIcon className="relative size-4" aria-hidden />
        </button>
      </IconButtonTooltip>
      <div
        className="min-w-0 flex-1 px-2 text-sm leading-6"
        aria-live="polite"
        data-testid="voice-bar-status"
      >
        <VoiceBarStatus />
      </div>
      {IS_TIMING_PANEL_SHOWN ? <VoiceTimingPanel /> : null}
      <IconButtonTooltip label="Turn voice mode off">
        <button
          type="button"
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none",
            "hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          )}
          aria-label="Turn voice mode off"
          onClick={() => useVoiceModeStore.getState().setIsOn(false)}
          data-testid="voice-bar-off"
        >
          <XIcon className="size-4" aria-hidden />
        </button>
      </IconButtonTooltip>
    </div>
  );
}

function turnVoiceModeOn(): void {
  const voice = useVoiceModeStore.getState();
  voice.setIsOn(true);
  /*
    One agent: the chat folds away and the bar takes over as the way to
    reach it. The thread is still there behind the chat button.
  */
  updatePanelPreferences({ isChatPanelExpanded: false });
  voice.setNotice({
    text: "Same Flock agent as the chat. Hold Space to change it as you talk, or press R to talk first and review.",
    tone: "hint",
  });
}

export function VoiceModeLayer() {
  const isOn = useVoiceModeStore((state) => state.isOn);
  /*
    One bar at a time: while a message is being recorded, its bar is the
    talk bar.
  */
  const isRecording = usePointingStore((state) => state.mode === "record");
  useEffect(() => {
    useVoiceModeStore.getState().hydrateIsOn();
  }, []);

  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-50 flex justify-center px-4"
      style={{ bottom: BAR_BOTTOM_PX }}
      data-testid="voice-mode-layer"
    >
      {isRecording ? null : isOn ? (
        <div className="@container/voice flex w-full max-w-xl justify-center">
          <VoiceBar />
        </div>
      ) : (
        <button
          type="button"
          className={cn(
            "pointer-events-auto flex h-9 items-center gap-2 rounded-full border bg-background pr-3.5 pl-3 text-sm shadow-lg outline-none",
            "text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          )}
          onClick={turnVoiceModeOn}
          data-testid="voice-mode-on"
        >
          <MicIcon className="size-4" aria-hidden />
          Voice mode
        </button>
      )}
    </div>
  );
}
