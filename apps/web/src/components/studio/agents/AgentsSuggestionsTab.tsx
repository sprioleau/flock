"use client";

import { useState } from "react";
import { ChevronRightIcon, InboxIcon } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { EmptyState } from "@/components/ui/async-state";
import type { PersonaRunFailureRow } from "@/lib/personas/use-persona-check-state";
import { selectPersonaCheckState } from "@/lib/personas/use-persona-check-state";
import type { InboxSuggestion } from "@/lib/suggestions/suggestion-inbox-store";
import { cn } from "@/lib/utils";
import type { AgentAvatarValue } from "../personas/AgentAvatar";
import { PersonaCheckNowButton } from "../personas/PersonaCheckNowButton";
import { PersonaCheckStatus } from "../personas/PersonaCheckStatus";
import { SuggestionInboxCard } from "../suggestions/SuggestionInboxCard";
import { RecommendationRow, type FindingHistoryRow } from "./RecommendationRow";

/*
  The Suggestions tab: agents whose last check failed, then "To review"
  (the pending cards, the same card the canvas pins show, with Apply as the
  primary action), then a count of suggestions the list's cap is holding
  back, then a collapsed "Earlier" list of what was applied, dismissed or
  went outdated (a later edit changed its blocks, so its fix no longer
  applies).
  Every list here is already narrowed to the panel's agent filter.
*/
const EMPTY_IDS: ReadonlySet<string> = new Set();

export function AgentsSuggestionsTab({
  documentId,
  filterSlug,
  filterName,
  items,
  waitingCount,
  earlierRows,
  outdatedIds = EMPTY_IDS,
  failures,
  personaNames,
  avatars,
  checkNowSlugs,
  checkNowNames,
}: {
  documentId: Id<"documents"> | null;
  filterSlug: string | null;
  /*
    The filtered agent's name, for the empty state; null when unfiltered.
  */
  filterName: string | null;
  items: readonly InboxSuggestion[];
  waitingCount: number;
  /*
    Applied and dismissed findings, newest first. Undefined while loading.
  */
  earlierRows: readonly FindingHistoryRow[] | undefined;
  /*
    Open findings the controller found outdated; their Earlier rows say so.
  */
  outdatedIds?: ReadonlySet<string>;
  failures: readonly PersonaRunFailureRow[];
  personaNames: ReadonlyMap<string, string>;
  avatars: ReadonlyMap<string, AgentAvatarValue>;
  checkNowSlugs: readonly string[];
  checkNowNames?: readonly string[];
}) {
  const [isEarlierOpen, setIsEarlierOpen] = useState(false);
  const isAgentShown = filterSlug === null;
  const hasNothingToReview = items.length === 0 && waitingCount === 0;

  return (
    <div className="flex flex-col gap-4 px-4 py-4" data-testid="agents-suggestions-tab">
      {failures.length > 0 && (
        <div className="flex flex-col gap-2">
          {failures.map((failure) => {
            const name = personaNames.get(failure.personaSlug) ?? "This agent";
            return (
              <div key={failure.personaSlug} className="flex flex-col gap-1">
                {isAgentShown && <p className="text-xs font-medium text-muted-foreground">{name}</p>}
                <PersonaCheckStatus
                  documentId={documentId}
                  slug={failure.personaSlug}
                  name={name}
                  state={selectPersonaCheckState({ personaStatus: undefined, failure })}
                />
              </div>
            );
          })}
        </div>
      )}

      {hasNothingToReview ? (
        <EmptyState
          icon={InboxIcon}
          title="Nothing to review"
          description={
            filterName === null
              ? "Your agents leave suggestions here as they read your edits."
              : `${filterName} has nothing for you right now.`
          }
          action={
            <PersonaCheckNowButton
              documentId={documentId}
              personaSlugs={checkNowSlugs}
              {...(checkNowNames !== undefined ? { personaNames: checkNowNames } : {})}
            />
          }
          className="py-8"
        />
      ) : (
        <section aria-labelledby="agents-to-review-heading" className="flex flex-col gap-2">
          <h3
            id="agents-to-review-heading"
            className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
          >
            To review
            <span className="tabular-nums">{items.length + waitingCount}</span>
          </h3>
          <ul className="flex flex-col gap-2" data-testid="agents-to-review-list">
            {items.map((item) => (
              <li
                key={item.id}
                className="rounded-lg border bg-card px-3 py-3"
                data-suggestion-id={item.id}
              >
                <SuggestionInboxCard
                  item={item}
                  avatar={avatars.get(item.personaSlug)}
                  isAgentShown={isAgentShown}
                />
              </li>
            ))}
          </ul>
          {waitingCount > 0 && (
            <p
              className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground"
              data-testid="agents-waiting-count"
            >
              <span className="font-medium text-foreground">+{waitingCount} more waiting.</span>{" "}
              {waitingCount === 1 ? "It moves up" : "They move up"} as you apply or dismiss the
              ones above.
            </p>
          )}
        </section>
      )}

      {earlierRows !== undefined && earlierRows.length > 0 && (
        <section className="flex flex-col gap-2 border-t pt-3" data-testid="agents-earlier">
          <button
            type="button"
            aria-expanded={isEarlierOpen}
            onClick={() => setIsEarlierOpen((current) => !current)}
            className={cn(
              "flex cursor-pointer items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            )}
            data-testid="agents-earlier-toggle"
          >
            <ChevronRightIcon
              className={cn("size-3.5 transition-transform", isEarlierOpen && "rotate-90")}
              aria-hidden
            />
            Earlier
            <span className="tabular-nums">{earlierRows.length}</span>
          </button>
          {isEarlierOpen && (
            <div className="flex flex-col gap-2" data-testid="agents-earlier-list">
              {earlierRows.map((row) => (
                <RecommendationRow
                  key={row.findingId}
                  row={row}
                  isOutdated={outdatedIds.has(row.findingId)}
                  avatar={avatars.get(row.personaSlug)}
                  isAgentShown={isAgentShown}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
