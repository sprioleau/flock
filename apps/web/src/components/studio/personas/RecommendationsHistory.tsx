"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { MessageSquarePlusIcon } from "lucide-react";
import { api } from "@convex/_generated/api";
import { handOffPromptToComposer } from "@/components/studio/chat/composer-handoff";
import { EmptyState, LoadingState } from "@/components/ui/async-state";
import { Button } from "@/components/ui/button";
import { useEditorStore } from "@/lib/editor-store";
import {
  selectPersonaCheckState,
  usePersonaRunFailures,
} from "@/lib/personas/use-persona-check-state";
import { cn } from "@/lib/utils";
import { AgentAvatar, type AgentAvatarValue } from "./AgentAvatar";
import { PersonaCheckStatus } from "./PersonaCheckStatus";
import { getRecommendationOutcome } from "./recommendation-outcome";

/*
  The Agents side panel's History tab: EVERY recommendation the agents have
  made for this document, newest first, each labeled with what happened to
  it (Pending / Applied / Dismissed for actionable ones; Informational for
  advice that carries no ops). The panel's agent chips filter it (null =
  all agents).

  Data is the reactive personaFindings.listFindingsForDocument feed, so a
  dismissal or apply anywhere (cards, another collaborator, this list)
  updates it live. The per-row Dismiss reuses the SAME dismissFinding
  mutation the suggestion cards call — no new write path. Pending op-less
  rows that carry a runner-authored suggestedPrompt get the cards' "Ask in
  chat" handoff: the prompt lands in the chat composer (focused, editable,
  never auto-sent). The panel stays open beside the chat, so there is no
  focus restore to work around.
*/

type FindingHistoryRow = FunctionReturnType<
  typeof api.personaFindings.listFindingsForDocument
>[number];

type PersonaListRow = FunctionReturnType<typeof api.personas.listPersonas>[number];

export function RecommendationsHistoryList({
  selectedSlug,
  personas,
}: {
  selectedSlug: string | null;
  personas: readonly PersonaListRow[] | undefined;
}) {
  const documentId = useEditorStore((state) => state.documentId);
  const findingRows = useQuery(
    api.personaFindings.listFindingsForDocument,
    documentId !== null ? { documentId } : "skip",
  );

  const visibleRows = (findingRows ?? []).filter(
    (row) => selectedSlug === null || row.personaSlug === selectedSlug,
  );

  /*
    Agents whose last check on this email failed, filtered like the list:
    a failed check must not read as "no recommendations here yet".
  */
  const runFailures = usePersonaRunFailures(documentId);
  const visibleFailures = [...runFailures.values()].filter(
    (failure) => selectedSlug === null || failure.personaSlug === selectedSlug,
  );

  return (
    <div className="flex flex-col gap-2" data-testid="recommendations-history">
      {visibleFailures.map((failure) => {
        const persona = personas?.find((row) => row.slug === failure.personaSlug);
        const name = persona?.name ?? "This agent";
        return (
          <div key={failure.personaSlug} className="flex flex-col gap-1">
            {selectedSlug === null && (
              <p className="text-xs font-medium text-muted-foreground">{name}</p>
            )}
            <PersonaCheckStatus
              documentId={documentId}
              slug={failure.personaSlug}
              name={name}
              state={selectPersonaCheckState({ personaStatus: undefined, failure })}
            />
          </div>
        );
      })}
      {findingRows === undefined ? (
        <LoadingState label="Loading recommendations…" className="justify-center py-6" />
      ) : visibleRows.length === 0 ? (
        <EmptyState
          title="No recommendations here yet"
          description="They appear as agents review your edits."
        />
      ) : (
        visibleRows.map((row) => (
          <RecommendationRow
            key={row.findingId}
            row={row}
            avatar={personas?.find((persona) => persona.slug === row.personaSlug)?.avatar}
            onAskInChat={handOffPromptToComposer}
          />
        ))
      )}
    </div>
  );
}

/*
  The panel's agent filter: "All" plus one chip per registry persona
  (derived from personas.listPersonas, never hardcoded slugs). Agents that
  are switched off stay listed, dashed, so their history is still reachable.
*/
export function AgentFilterChips({
  personas,
  enabledSlugs,
  selectedSlug,
  onSelect,
  counts,
}: {
  personas: readonly PersonaListRow[] | undefined;
  enabledSlugs: readonly string[];
  selectedSlug: string | null;
  onSelect: (slug: string | null) => void;
  /*
    Optional per-agent counts (the To review tab's pending suggestions).
  */
  counts?: ReadonlyMap<string, number>;
}) {
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-1.5"
      role="toolbar"
      aria-label="Filter by agent"
    >
      <RecommendationsTab
        label="All"
        isSelected={selectedSlug === null}
        onSelect={() => onSelect(null)}
        testId="agent-filter-all"
      />
      {(personas ?? []).map((persona) => (
        <RecommendationsTab
          key={persona.slug}
          label={persona.name}
          color={persona.color}
          avatar={persona.avatar}
          count={counts?.get(persona.slug)}
          isSelected={selectedSlug === persona.slug}
          isInactive={!enabledSlugs.includes(persona.slug)}
          onSelect={() => onSelect(persona.slug)}
          testId={`agent-filter-${persona.slug.replaceAll("/", "-")}`}
        />
      ))}
    </div>
  );
}

function RecommendationsTab({
  label,
  color,
  avatar,
  count,
  isSelected,
  isInactive = false,
  onSelect,
  testId,
}: {
  label: string;
  color?: string;
  avatar?: AgentAvatarValue;
  count?: number;
  isSelected: boolean;
  /*
    Registry persona that isn't currently enabled — history stays browsable.
  */
  isInactive?: boolean;
  onSelect: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      onClick={onSelect}
      title={isInactive ? `${label} isn't currently enabled — its history is still here.` : undefined}
      className={cn(
        "flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
        isSelected
          ? "border-foreground/20 bg-foreground text-background"
          : "text-muted-foreground hover:text-foreground",
        /*
          Inactive agents keep full-opacity muted text (whole-element opacity
          failed contrast) and read as set aside through a dashed border.
        */
        isInactive && !isSelected && "border-dashed",
      )}
      data-testid={testId}
      data-inactive={isInactive || undefined}
    >
      {color !== undefined && (
        <AgentAvatar name={label} color={color} avatar={avatar} size="xs" />
      )}
      {label}
      {count !== undefined && count > 0 && (
        <span className="tabular-nums opacity-70">{count}</span>
      )}
    </button>
  );
}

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

function RecommendationRow({
  row,
  avatar,
  onAskInChat,
}: {
  row: FindingHistoryRow;
  avatar: AgentAvatarValue | undefined;
  onAskInChat: (prompt: string) => void;
}) {
  const dismissFinding = useMutation(api.personaFindings.dismissFinding);
  /*
    Recency is captured at row mount — purity over ticking.
  */
  const [mountedAtMs] = useState(() => Date.now());
  const outcome = getRecommendationOutcome(row);
  return (
    <div
      className="rounded-lg border px-3 py-2.5"
      data-testid="recommendation-row"
      data-finding-status={row.status}
    >
      <div className="flex items-start gap-2.5">
        <AgentAvatar
          name={row.personaName}
          color={row.personaColor}
          avatar={avatar}
          size="sm"
          className="mt-0.5"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <p className="text-sm font-medium">{row.title}</p>
            <span
              className={cn("rounded-full border px-1.5 py-px text-xs", outcome.className)}
              data-testid="recommendation-status"
            >
              {outcome.label}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">{row.description}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {row.personaName}
            {row.targetBlockNames.length > 0 && <> · {row.targetBlockNames.join(", ")}</>}
            {" · "}
            {formatRelativeTime({ atMs: row.createdAtMs, nowMs: mountedAtMs })}
          </p>
        </div>
        {row.status === "open" && row.isActionable && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="shrink-0 text-muted-foreground"
            onClick={() => {
              /*
                The cards' exact dismissal write path — every tab converges.
              */
              dismissFinding({ findingId: row.findingId }).catch((error: unknown) => {
                console.warn("[personas] dismissFinding from history failed", error);
              });
            }}
            data-testid="recommendation-dismiss"
          >
            Dismiss
          </Button>
        )}
        {/*
          Pending op-less advice with a handoff prompt: the cards' "Ask in
          chat" affordance — land in the composer. Older rows without the
          field simply show no CTA.
        */}
        {row.status === "open" && !row.isActionable && row.suggestedPrompt !== undefined && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="shrink-0 text-muted-foreground"
            onClick={() => onAskInChat(row.suggestedPrompt!)}
            data-testid="recommendation-ask-in-chat"
          >
            <MessageSquarePlusIcon className="size-3" />
            Ask in chat
          </Button>
        )}
      </div>
    </div>
  );
}
