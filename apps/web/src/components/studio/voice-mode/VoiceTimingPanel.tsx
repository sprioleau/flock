"use client";

import { TimerIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  formatLatencyMs,
  summarizeVoiceTrace,
  useVoiceLatencyStore,
  type VoiceTrace,
  type VoiceTraceSummary,
} from "@/lib/voice-mode/voice-latency";
import { cn } from "@/lib/utils";

/*
  Where the time went on a spoken command, for tuning voice mode while it
  is behind its flag.

    release ─▶ transcript ─▶ routed ─▶ first change ─▶ painted
       (finalize)    (route)    (model or none)  (paint)

  The chip in the bar shows the one number a person feels: key up to the
  canvas having changed. Opening it shows each stage of the last command,
  when each word was heard and the commands before it.
*/

const PATH_LABELS = {
  instant: "Instant",
  agent: "Agent",
  dropped: "Dropped",
} as const;

interface Stage {
  key: string;
  label: string;
  hint: string;
  milliseconds: number | null;
  barClassName: string;
}

/*
  The wait a person feels: until the canvas changed, or for a question that
  changes nothing, until the agent had answered.
*/
export function getFeltMs(summary: VoiceTraceSummary): number | null {
  return summary.feltMs ?? summary.answerMs;
}

function getStages(summary: VoiceTraceSummary, path: VoiceTrace["path"]): Stage[] {
  return [
    {
      key: "finalize",
      label: "Transcript",
      hint: "Key up to final words",
      milliseconds: summary.finalizeMs,
      barClassName: "bg-sky-500",
    },
    {
      key: "route",
      label: "Routing",
      hint: "Instant command or agent",
      milliseconds: summary.routeMs,
      barClassName: "bg-violet-500",
    },
    {
      key: "action",
      label: path === "agent" ? "Agent" : "Command",
      hint: path === "agent" ? "Sent to first change" : "Decision to change",
      milliseconds: summary.actionMs,
      barClassName: "bg-amber-500",
    },
    {
      key: "paint",
      label: "Paint",
      hint: "Change to pixels",
      milliseconds: summary.paintMs,
      barClassName: "bg-emerald-500",
    },
  ];
}

function StageRows({ trace }: { trace: VoiceTrace }) {
  const summary = summarizeVoiceTrace(trace);
  const stages = getStages(summary, trace.path);
  const longest = Math.max(1, ...stages.map((stage) => stage.milliseconds ?? 0));
  return (
    <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1.5" data-testid="voice-timing-stages">
      {stages.map((stage) => (
        <div key={stage.key} className="contents" data-testid={`voice-timing-stage-${stage.key}`}>
          <dt className="text-xs" title={stage.hint}>
            {stage.label}
          </dt>
          <dd className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <span
              className={cn("block h-full rounded-full", stage.barClassName)}
              style={{
                /*
                  A stage that ran in under a frame still gets a visible sliver.
                */
                width: stage.milliseconds === null ? 0 : `${Math.max(2, (stage.milliseconds / longest) * 100)}%`,
              }}
            />
          </dd>
          <dd className="text-right text-xs text-muted-foreground tabular-nums">{formatLatencyMs(stage.milliseconds)}</dd>
        </div>
      ))}
    </dl>
  );
}

function WordTimeline({ trace }: { trace: VoiceTrace }) {
  if (trace.words.length === 0) {
    return null;
  }
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">When each word was heard</h4>
      <ol className="flex flex-wrap gap-1" data-testid="voice-timing-words">
        {trace.words.map((word, index) => (
          <li
            // Words repeat, so position is the identity.
            key={`${index}-${word.text}`}
            className="flex flex-col items-center rounded-md bg-muted px-1.5 py-1 leading-none"
          >
            <span className="text-xs">{word.text}</span>
            <span className="mt-1 text-[10px] text-muted-foreground tabular-nums">{(word.atMs / 1000).toFixed(1)}s</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function RecentCommands({ traces }: { traces: VoiceTrace[] }) {
  if (traces.length === 0) {
    return null;
  }
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">Earlier commands</h4>
      <ul className="space-y-1" data-testid="voice-timing-recent">
        {traces.map((trace) => (
          <li key={trace.id} className="flex items-baseline gap-2 text-xs">
            <span className="min-w-0 flex-1 truncate">{trace.transcript}</span>
            <span className="shrink-0 text-muted-foreground">{trace.path === null ? "" : PATH_LABELS[trace.path]}</span>
            <span className="w-14 shrink-0 text-right text-muted-foreground tabular-nums">
              {formatLatencyMs(getFeltMs(summarizeVoiceTrace(trace)))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function VoiceTimingPanel() {
  const traces = useVoiceLatencyStore((state) => state.traces);
  /*
    Dropped holds (a tap, a cancel, nothing heard) have no timings to show.
  */
  const measured = traces.filter((trace) => trace.path === "instant" || trace.path === "agent");
  /*
    The store keeps the newest trace first.
  */
  const latest = measured[0];
  if (latest === undefined) {
    return null;
  }
  const summary = summarizeVoiceTrace(latest);
  const earlier = measured.slice(1, 6);
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          /*
            Dropped when the canvas is too narrow to hold it beside the words.
          */
          "hidden h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground tabular-nums @xs/voice:flex",
          "outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          "data-popup-open:bg-muted data-popup-open:text-foreground",
        )}
        aria-label="Voice command timing"
        data-testid="voice-timing-chip"
      >
        <TimerIcon className="size-3.5" aria-hidden />
        {formatLatencyMs(getFeltMs(summary))}
      </PopoverTrigger>
      {/*
        Focus is not handed back to the chip on close: the next thing the
        person presses is the talk key, and a focused button would take it.
      */}
      <PopoverContent
        side="top"
        align="end"
        sideOffset={12}
        finalFocus={false}
        className="w-80 space-y-3"
        data-testid="voice-timing-panel"
      >
        <div>
          <h3 className="text-sm font-medium">Last command</h3>
          <p className="mt-1 text-sm">“{latest.transcript}”</p>
          <p className="mt-1 text-xs text-muted-foreground" data-testid="voice-timing-path">
            {latest.path === null ? "" : PATH_LABELS[latest.path]} · {latest.engine}
            {latest.promptVariant === null ? "" : ` · ${latest.promptVariant === "slim" ? "slim" : "full"} prompt`}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            { label: "Speaking", value: summary.speakingMs },
            { label: summary.feltMs === null ? "Key up to answer" : "Key up to change", value: getFeltMs(summary) },
            { label: "Start to finish", value: summary.totalMs },
          ].map((figure) => (
            <div key={figure.label} className="rounded-lg bg-muted px-2 py-1.5">
              <div className="text-sm font-medium tabular-nums">{formatLatencyMs(figure.value)}</div>
              <div className="mt-0.5 text-[10px] leading-tight text-muted-foreground">{figure.label}</div>
            </div>
          ))}
        </div>
        <StageRows trace={latest} />
        <WordTimeline trace={latest} />
        <RecentCommands traces={earlier} />
      </PopoverContent>
    </Popover>
  );
}
