"use client";

import { useState } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@convex/_generated/api";
import { cn } from "@/lib/utils";
import { AgentAvatar, type AgentAvatarValue } from "../personas/AgentAvatar";
import { getRecommendationOutcome } from "../personas/recommendation-outcome";

/*
  One past suggestion in the Agents panel's "Earlier" list: what the agent
  said, about which blocks, when, and what happened to it (Applied,
  Dismissed or Outdated). Moved here from the old recommendations dialog; pending
  suggestions are never rows, they are cards in "To review".
*/

export type FindingHistoryRow = FunctionReturnType<
  typeof api.personaFindings.listFindingsForDocument
>[number];

/*
  Coarse, user-facing recency ("just now", "5 minutes ago", "2 hours ago").
*/
export function formatRelativeTime({ atMs, nowMs }: { atMs: number; nowMs: number }): string {
  const elapsedMs = Math.max(0, nowMs - atMs);
  const elapsedMinutes = Math.floor(elapsedMs / 60_000);
  if (elapsedMinutes < 1) {
    return "just now";
  }
  if (elapsedMinutes < 60) {
    return elapsedMinutes === 1 ? "1 minute ago" : `${elapsedMinutes} minutes ago`;
  }
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) {
    return elapsedHours === 1 ? "1 hour ago" : `${elapsedHours} hours ago`;
  }
  const elapsedDays = Math.floor(elapsedHours / 24);
  return elapsedDays === 1 ? "1 day ago" : `${elapsedDays} days ago`;
}

export function RecommendationRow({
  row,
  avatar,
  isAgentShown = true,
  isOutdated = false,
}: {
  row: FindingHistoryRow;
  /*
    An open finding the controller found outdated (recommendation-outcome.ts).
  */
  isOutdated?: boolean;
  avatar: AgentAvatarValue | undefined;
  /*
    Off when the list is already filtered to this row's agent.
  */
  isAgentShown?: boolean;
}) {
  /*
    Recency is captured at row mount (section expand), purity over ticking.
  */
  const [mountedAtMs] = useState(() => Date.now());
  const outcome = getRecommendationOutcome({ ...row, isOutdated });
  return (
    <div
      className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5"
      data-testid="recommendation-row"
      data-finding-status={isOutdated && row.status === "open" ? "outdated" : row.status}
    >
      {isAgentShown && (
        <AgentAvatar
          name={row.personaName}
          color={row.personaColor}
          avatar={avatar}
          size="sm"
          className="mt-0.5"
        />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 text-sm font-medium">{row.title}</p>
          <span
            className={cn("shrink-0 rounded-full border px-1.5 py-px text-xs", outcome.className)}
            data-testid="recommendation-status"
            {...(outcome.description !== undefined ? { title: outcome.description } : {})}
          >
            {outcome.label}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {isAgentShown && <>{row.personaName} · </>}
          {row.targetBlockNames.length > 0 && <>{row.targetBlockNames.join(", ")} · </>}
          {formatRelativeTime({ atMs: row.createdAtMs, nowMs: mountedAtMs })}
        </p>
      </div>
    </div>
  );
}
