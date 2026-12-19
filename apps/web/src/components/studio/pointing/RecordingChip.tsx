"use client";

import { MousePointerClickIcon, PlayIcon, XIcon } from "lucide-react";
import { useRef, useState, type SyntheticEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { cn } from "@/lib/utils";
import { formatClock } from "@/lib/pointing/format-clock";
import type { MadeRecording } from "./pointing-store";

/*
  A recording as a small card that opens to play it back, next to the list
  of what the agent was told.
*/
export function RecordingChip({ made, isReachable, onRemove }: { made: MadeRecording; isReachable: boolean; onRemove?: () => void }) {
  const { recording, media } = made;
  const count = recording.steps.length;
  return (
    <div className="flex max-w-full items-center gap-1 rounded-md bg-muted pr-1.5" data-testid="recording-chip">
      <Dialog>
        <DialogTrigger
          className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md p-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          tabIndex={isReachable ? 0 : -1}
          aria-label={`Open the ${formatClock(recording.durationMs)} recording`}
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-destructive text-white">
            {media === null ? <MousePointerClickIcon className="size-3.5" aria-hidden /> : <PlayIcon className="size-3 translate-x-px fill-current" aria-hidden />}
          </span>
          <span className="tabular-nums">{formatClock(recording.durationMs)}</span>
          <span className="truncate text-muted-foreground">{count === 1 ? "1 spot" : `${count} spots`}</span>
        </DialogTrigger>
        <RecordingDialog made={made} />
      </Dialog>
      {onRemove === undefined ? null : (
        <IconButtonTooltip label="Remove this recording">
          <button type="button" aria-label="Remove this recording" tabIndex={isReachable ? 0 : -1} onClick={onRemove} className="cursor-pointer rounded-sm text-muted-foreground hover:text-foreground">
            <XIcon className="size-3" />
          </button>
        </IconButtonTooltip>
      )}
    </div>
  );
}

/*
  A recording made in the browser does not know how long it is until its
  end has been read once.
*/
function learnDuration(event: SyntheticEvent<HTMLMediaElement>) {
  const player = event.currentTarget;
  if (player.duration !== Number.POSITIVE_INFINITY) {
    return;
  }
  player.addEventListener("timeupdate", () => (player.currentTime = 0), { once: true });
  player.currentTime = Number.MAX_SAFE_INTEGER;
}

function RecordingDialog({ made }: { made: MadeRecording }) {
  const { recording, media } = made;
  const playerRef = useRef<HTMLVideoElement | null>(null);
  const [openStep, setOpenStep] = useState<number | null>(null);
  /*
    The system can allow the share and still send nothing, which leaves
    sound with no picture.
  */
  const [hasPicture, setHasPicture] = useState(media?.hasVideo === true);

  function show(index: number) {
    setOpenStep(index);
    const player = playerRef.current;
    if (player !== null) {
      player.currentTime = Math.max(0, recording.steps[index]!.atMs / 1000 - 0.5);
      void player.play().catch(() => undefined);
    }
  }

  return (
    <DialogContent className={cn("flex max-h-[85vh] flex-col gap-4 overflow-hidden", hasPicture ? "sm:max-w-4xl" : "sm:max-w-lg")}>
      <DialogHeader>
        <DialogTitle>Your recording</DialogTitle>
        <DialogDescription>
          {media === null ? "The agent gets what you clicked and pointed at." : "The agent gets your words, the spots below and a picture of each. The recording itself stays in this tab."}
        </DialogDescription>
      </DialogHeader>
      <div className={cn("grid min-h-0 gap-4", hasPicture && "sm:grid-cols-[1fr_16rem]")}>
        {media === null ? null : (
          <video
            ref={playerRef}
            src={media.url}
            controls
            playsInline
            onLoadedMetadata={(event) => {
              setHasPicture(event.currentTarget.videoWidth > 0);
              learnDuration(event);
            }}
            className={cn("w-full rounded-md border bg-black", hasPicture ? "max-h-[60vh] object-contain" : "h-14")}
            aria-label="Recording"
          />
        )}
        {recording.steps.length === 0 ? (
          <p className="text-sm text-muted-foreground">You didn&apos;t point at anything in this one.</p>
        ) : (
          <ol className="flex min-h-0 flex-col gap-1 overflow-y-auto p-0.5" aria-label="What you pointed at">
            {recording.steps.map((step, index) => (
              <li key={`${step.atMs}-${index}`}>
                <button
                  type="button"
                  onClick={() => show(index)}
                  aria-pressed={openStep === index}
                  className={cn("flex w-full cursor-pointer gap-2.5 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring", openStep === index && "bg-muted")}
                >
                  <span className="shrink-0 pt-px text-xs leading-5 text-muted-foreground tabular-nums">{formatClock(step.atMs)}</span>
                  <span className="min-w-0">
                    <span className="block">
                      {step.action === "click" ? "Clicked" : "Pointed at"} {step.block === undefined ? "empty space" : step.block.label.toLowerCase()}
                    </span>
                    {step.said === undefined ? null : <span className="block text-xs text-pretty text-muted-foreground">“{step.said}”</span>}
                  </span>
                  {hasPicture || step.frameIndex === undefined || recording.frames[step.frameIndex] === undefined ? null : (
                    // eslint-disable-next-line @next/next/no-img-element -- made in this tab, nothing to optimize
                    <img src={recording.frames[step.frameIndex]} alt="" className="ml-auto h-14 w-auto max-w-32 shrink-0 rounded-sm border" />
                  )}
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </DialogContent>
  );
}
