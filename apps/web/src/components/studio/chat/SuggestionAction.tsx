"use client";

import type { ComponentProps, MouseEvent } from "react";
import { SparklesIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { buildRoundedPentagonPath } from "@/components/studio/presence/AgentAvatarPentagon";
import { cn } from "@/lib/utils";

/*
  The shared pieces of a suggestion, used by the canvas card
  (BlockSuggestionPill) and the chat tray (SuggestionCard) so an action looks
  the same wherever it shows up.

  - SuggestionMark: the agent-style pentagon with sparkles that says "this is
    a suggestion", same silhouette as an AgentAvatar.
  - SuggestionActionButton: the one action button. Primary for the main
    action (Apply), outline for the secondary one (Ask in chat, other
    scopes, Revert). Always the small button size.
  - SuggestionDismissButton: a visible icon button with a tooltip.
*/

const MARK_PATH = buildRoundedPentagonPath({
  centerX: 14,
  centerY: 14.6,
  radius: 13.6,
  cornerTrim: 3.3,
});

export function SuggestionMark({
  size = 24,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center text-primary-foreground",
        className,
      )}
      style={{ width: size, height: size }}
      data-testid="suggestion-mark"
    >
      <svg viewBox="0 0 28 28" className="absolute inset-0 size-full">
        <path d={MARK_PATH} className="fill-primary" />
      </svg>
      <SparklesIcon
        className="relative"
        style={{ width: size * 0.5, height: size * 0.5, marginTop: size * 0.04 }}
        strokeWidth={2.25}
      />
    </span>
  );
}

export function SuggestionActionButton({
  isPrimary = false,
  className,
  ...props
}: ComponentProps<typeof Button> & {
  isPrimary?: boolean;
}) {
  return (
    <Button
      type="button"
      variant={isPrimary ? "default" : "outline"}
      size="sm"
      className={cn("cursor-pointer", className)}
      {...props}
    />
  );
}

export function SuggestionDismissButton({
  label,
  tooltip,
  onClick,
  tabIndex,
  testId,
}: {
  label: string;
  tooltip: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  tabIndex?: number;
  testId: string;
}) {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={label}
              tabIndex={tabIndex}
              onClick={onClick}
              className="-mt-1 -mr-1.5 shrink-0 cursor-pointer text-muted-foreground hover:text-foreground"
              data-testid={testId}
            />
          }
        >
          <XIcon />
        </TooltipTrigger>
        <TooltipContent side="top">{tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
