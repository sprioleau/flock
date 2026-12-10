"use client";

import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AgentAvatar } from "../personas/AgentAvatar";
import { PersonaToggle, PersonasPausedToggle } from "../personas/PersonaPickerDialog";
import { AGENT_STATUS_DOT_CLASSES, AGENT_STATUS_LABELS } from "./agent-status";
import { toTestIdSlug, type AgentFilterOption } from "./AgentFilterRow";

/*
  The Agents tab: the pause switch for every agent, then the roster (each
  row switches its agent on or off, and opens its settings), then Create
  agent. Settings and the create form are the existing agent settings
  dialog, opened on the row that was clicked.
*/
export function AgentsRosterTab({
  agents,
  isLoading,
  onOpenAgent,
  onCreateAgent,
}: {
  agents: readonly AgentFilterOption[];
  isLoading: boolean;
  onOpenAgent: (slug: string) => void;
  onCreateAgent: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 px-4 py-4" data-testid="agents-roster-tab">
      <PersonasPausedToggle />
      {isLoading ? (
        <p className="py-4 text-center text-xs text-muted-foreground">Loading agents…</p>
      ) : agents.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted-foreground">No agents yet.</p>
      ) : (
        <ul className="flex flex-col gap-1" aria-label="Your agents">
          {agents.map((agent) => {
            const isEnabled = agent.status !== "off";
            const detail =
              agent.pendingCount > 0
                ? `${AGENT_STATUS_LABELS[agent.status]} · ${agent.pendingCount} to review`
                : AGENT_STATUS_LABELS[agent.status];
            return (
              <li
                key={agent.slug}
                className="flex items-center gap-2 rounded-lg border px-2.5 py-2 transition-colors hover:bg-muted/50"
                data-testid={`agents-roster-row-${toTestIdSlug(agent.slug)}`}
              >
                <button
                  type="button"
                  onClick={() => onOpenAgent(agent.slug)}
                  className={cn(
                    "flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-sm text-left",
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  )}
                  aria-label={`${agent.name} settings`}
                >
                  <AgentAvatar
                    name={agent.name}
                    color={agent.color}
                    avatar={agent.avatar}
                    size="sm"
                    className={cn(!isEnabled && "opacity-60")}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{agent.name}</span>
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      {isEnabled && (
                        <span
                          className={cn("size-1.5 rounded-full", AGENT_STATUS_DOT_CLASSES[agent.status])}
                          aria-hidden
                        />
                      )}
                      {detail}
                    </span>
                  </span>
                  <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
                <PersonaToggle slug={agent.slug} name={agent.name} isEnabled={isEnabled} />
              </li>
            );
          })}
        </ul>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full gap-1.5"
        onClick={onCreateAgent}
        data-testid="agents-create-button"
      >
        <PlusIcon />
        Create agent
      </Button>
    </div>
  );
}
