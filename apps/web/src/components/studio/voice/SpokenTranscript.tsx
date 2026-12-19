"use client";

import {
  CircleDashedIcon,
  CircleHelpIcon,
  HeadingIcon,
  ImageIcon,
  MailIcon,
  RectangleHorizontalIcon,
  Rows2Icon,
  TypeIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { TargetDescription } from "@/lib/voice-references/canvas-targets";
import { parseCssColor } from "@/lib/voice-references/color-names";
import type { ResolvedReference } from "@/lib/voice-references/resolve-reference";
import type { ReferenceMatch } from "@/lib/voice-references/scan-references";
import { cn } from "@/lib/utils";
import { targetKey, useSpokenReferencesStore } from "./spoken-references-store";

/*
  The dictated message with every reference shown as a pill in place of the
  words that made it: "Copy [Section] into [Draft email]". The pill says
  what KIND of thing was understood; hovering it names the exact thing,
  says why it was chosen and outlines it on the canvas. An ambiguous pill
  ("the blue one" with two blue sections in view) opens a numbered choice.
*/

const KIND_ICONS: Record<TargetDescription["kind"], typeof MailIcon> = {
  draft: MailIcon,
  section: Rows2Icon,
  image: ImageIcon,
  button: RectangleHorizontalIcon,
  heading: HeadingIcon,
  text: TypeIcon,
  block: Rows2Icon,
};

const LEVEL_PILL_CLASS_NAMES = {
  draft: "bg-muted text-foreground",
  section:
    "bg-[color-mix(in_oklab,var(--canvas-level-section)_16%,transparent)] text-(--canvas-level-section-strong) dark:text-(--canvas-level-section)",
  block:
    "bg-[color-mix(in_oklab,var(--canvas-level-content)_16%,transparent)] text-(--canvas-level-content-strong) dark:text-(--canvas-level-content)",
} as const;

const PILL_BASE_CLASS_NAME = cn(
  "mx-0.5 inline-flex h-5.5 translate-y-[-1px] items-center gap-1 rounded-full px-2 align-middle",
  "text-xs leading-none font-medium whitespace-nowrap",
  "animate-in fade-in-0 zoom-in-90 duration-200",
);

function Swatch({ color }: { color: string | null }) {
  /*
    A white or empty fill would read as an unchecked checkbox in the pill.
  */
  const parsed = parseCssColor(color);
  if (parsed === null || parsed.alpha < 0.05 || parsed.lightness > 0.94) {
    return null;
  }
  return (
    <span
      aria-hidden
      className="size-2.5 shrink-0 rounded-[3px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.15)]"
      style={{ backgroundColor: color ?? undefined }}
    />
  );
}

function HoverCard({
  match,
  reference,
  description,
}: {
  match: ReferenceMatch;
  reference: ResolvedReference;
  description: TargetDescription | undefined;
}) {
  return (
    <div className="flex w-60 flex-col gap-1 text-left" data-testid="spoken-reference-card">
      {description !== undefined && (
        <span className="text-[11px] text-muted-foreground">
          {description.label} · {description.draftName}
        </span>
      )}
      <span className="text-sm leading-snug font-semibold text-popover-foreground">
        {description?.title ?? "Not sure what you meant"}
      </span>
      <span className="mt-1 border-t pt-1.5 text-[11px] leading-snug text-muted-foreground">
        You said “{match.text}”. {reference.reason}.
      </span>
    </div>
  );
}

function ReferencePill({
  match,
  reference,
}: {
  match: ReferenceMatch;
  reference: ResolvedReference;
}) {
  const descriptions = useSpokenReferencesStore((state) => state.descriptions);
  const choosingKey = useSpokenReferencesStore((state) => state.choosingKey);
  const setHoveredKey = useSpokenReferencesStore((state) => state.setHoveredKey);
  const setChoosingKey = useSpokenReferencesStore((state) => state.setChoosingKey);
  const chooseCandidate = useSpokenReferencesStore((state) => state.chooseCandidate);

  if (reference.status === "pending") {
    return (
      <span
        className={cn(PILL_BASE_CLASS_NAME, "bg-muted text-muted-foreground")}
        data-testid="spoken-reference-pill"
        data-status="pending"
      >
        <CircleDashedIcon className="size-3 animate-spin" />
        {match.text}
      </span>
    );
  }

  if (reference.status === "ambiguous") {
    return (
      <Popover open={choosingKey === match.key} onOpenChange={(open) => setChoosingKey(open ? match.key : null)}>
        <PopoverTrigger
          render={
            <button
              type="button"
              className={cn(
                PILL_BASE_CLASS_NAME,
                "cursor-pointer bg-warning/15 text-warning outline-1.5 outline-warning outline-dashed",
              )}
              data-testid="spoken-reference-pill"
              data-status="ambiguous"
            />
          }
        >
          <CircleHelpIcon className="size-3" />
          {match.text}?
        </PopoverTrigger>
        <PopoverContent side="top" className="w-72 p-2" data-testid="spoken-reference-choices">
          <p className="px-1 pb-2 text-xs text-muted-foreground">{reference.reason}</p>
          <div className="flex flex-col gap-1">
            {reference.candidates.map((candidate, index) => {
              const description = descriptions[targetKey(candidate)];
              return (
                <button
                  key={targetKey(candidate)}
                  type="button"
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted"
                  onClick={() => chooseCandidate({ key: match.key, target: candidate })}
                  data-testid="spoken-reference-choice"
                >
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-warning text-[11px] font-semibold text-white">
                    {index + 1}
                  </span>
                  <Swatch color={description?.swatch ?? null} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm">{description?.title ?? "Section"}</span>
                    <span className="truncate text-[11px] text-muted-foreground">{description?.draftName}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
    );
  }

  const description = reference.target === null ? undefined : descriptions[targetKey(reference.target)];
  const Icon = description === undefined ? CircleHelpIcon : KIND_ICONS[description.kind];
  const levelClassName =
    reference.target === null ? "bg-muted text-muted-foreground" : LEVEL_PILL_CLASS_NAMES[reference.target.level];
  return (
    <TooltipProvider delay={120}>
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              className={cn(
                PILL_BASE_CLASS_NAME,
                levelClassName,
                reference.status === "guess" && "outline-1 outline-current outline-dashed",
              )}
              data-testid="spoken-reference-pill"
              data-status={reference.status}
              onPointerEnter={() => setHoveredKey(match.key)}
              onPointerLeave={() => setHoveredKey(null)}
            />
          }
        >
          <Icon className="size-3" />
          {description?.label ?? "Not sure"}
          <Swatch color={description?.swatch ?? null} />
        </TooltipTrigger>
        <TooltipContent
          side="top"
          align="start"
          alignOffset={-4}
          className="border bg-popover px-3 py-2.5 text-popover-foreground shadow-md [&>:last-child]:hidden"
        >
          <HoverCard match={match} reference={reference} description={description} />
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/*
  Splits `text` into plain runs and pills. References without a resolution
  yet render as their words.
*/
export function SpokenTranscript({ text, className }: { text: string; className?: string }) {
  const matches = useSpokenReferencesStore((state) => state.matches);
  const references = useSpokenReferencesStore((state) => state.references);
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of matches) {
    const reference = references[match.key];
    if (reference === undefined || match.start < cursor || text.slice(match.start, match.end) !== match.text) {
      continue;
    }
    parts.push(text.slice(cursor, match.start));
    parts.push(<ReferencePill key={match.key} match={match} reference={reference} />);
    cursor = match.end;
  }
  parts.push(text.slice(cursor));
  return (
    <div className={cn("text-sm leading-6 break-words whitespace-pre-wrap", className)} data-testid="spoken-transcript">
      {parts}
    </div>
  );
}

/*
  Just the pills, for the composer's chip row once the person starts editing
  the text by hand (a textarea cannot hold them inline).
*/
export function SpokenReferenceChips({ text }: { text: string }) {
  const matches = useSpokenReferencesStore((state) => state.matches);
  const references = useSpokenReferencesStore((state) => state.references);
  const visible = matches.filter(
    (match) => references[match.key] !== undefined && text.slice(match.start, match.end) === match.text,
  );
  if (visible.length === 0) {
    return null;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-0.5" data-testid="spoken-reference-chips">
      {visible.map((match) => (
        <ReferencePill key={match.key} match={match} reference={references[match.key]} />
      ))}
    </span>
  );
}
