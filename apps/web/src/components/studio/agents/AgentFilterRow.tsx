"use client";

import { cn } from "@/lib/utils";
import { AgentAvatar, type AgentAvatarValue } from "../personas/AgentAvatar";
import { AGENT_STATUS_DOT_CLASSES, AGENT_STATUS_LABELS, type AgentPanelStatus } from "./agent-status";

export interface AgentFilterOption {
  slug: string;
  name: string;
  color: string;
  avatar: AgentAvatarValue | undefined;
  status: AgentPanelStatus;
  pendingCount: number;
}

/*
  "All" then one avatar per agent. Choosing one narrows the Suggestions
  list (and Check now) to that agent; choosing it again, or All, widens it
  back. Agents that are off keep their place with a dashed outline, so
  their past suggestions stay one click away.
*/
export function AgentFilterRow({
  options,
  filterSlug,
  onFilterChange,
}: {
  options: readonly AgentFilterOption[];
  filterSlug: string | null;
  onFilterChange: (slug: string | null) => void;
}) {
  return (
    <div
      className="flex min-w-0 items-center gap-1.5 overflow-x-auto px-4 py-2.5"
      role="group"
      aria-label="Show suggestions from"
      data-testid="agents-filter-row"
    >
      <button
        type="button"
        aria-pressed={filterSlug === null}
        onClick={() => onFilterChange(null)}
        className={cn(
          "h-7 shrink-0 cursor-pointer rounded-full border px-3 text-xs font-medium transition-colors",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          filterSlug === null
            ? "border-foreground/20 bg-foreground text-background"
            : "text-muted-foreground hover:text-foreground",
        )}
        data-testid="agents-filter-all"
      >
        All
      </button>
      {options.map((option) => {
        const isSelected = filterSlug === option.slug;
        const isOff = option.status === "off";
        const statusLabel = AGENT_STATUS_LABELS[option.status].toLowerCase();
        const pendingLabel = option.pendingCount > 0 ? `, ${option.pendingCount} to review` : "";
        return (
          <button
            key={option.slug}
            type="button"
            aria-pressed={isSelected}
            aria-label={`${option.name}, ${statusLabel}${pendingLabel}`}
            title={`${option.name} · ${AGENT_STATUS_LABELS[option.status]}`}
            onClick={() => onFilterChange(isSelected ? null : option.slug)}
            className={cn(
              "relative flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              isSelected ? "border-foreground/60 bg-accent" : "border-transparent hover:bg-accent",
              isOff && !isSelected && "border-dashed border-muted-foreground/50",
            )}
            data-testid={`agents-filter-${toTestIdSlug(option.slug)}`}
            data-status={option.status}
          >
            <AgentAvatar
              name={option.name}
              color={option.color}
              avatar={option.avatar}
              size="sm"
              className={cn(isOff && "opacity-60")}
            />
            {!isOff && (
              <span
                className={cn(
                  "absolute right-0 bottom-0 size-2 rounded-full ring-2 ring-background",
                  AGENT_STATUS_DOT_CLASSES[option.status],
                )}
                aria-hidden
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

/*
  Slugs carry slashes (builtin/tone-police); test ids keep to dashes.
*/
export function toTestIdSlug(slug: string): string {
  return slug.replaceAll("/", "-");
}
