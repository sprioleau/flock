"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { PauseIcon, PlayIcon, PlusIcon, XIcon } from "lucide-react";
import { api } from "@convex/_generated/api";
import { EmptyState } from "@/components/ui/async-state";
import { Button } from "@/components/ui/button";
import { UnderlineTab } from "@/components/ui/underline-tab";
import {
  useAgentsPanelStore,
  type AgentsPanelDetail,
  type AgentsPanelTab,
} from "@/lib/agents/agents-panel-store";
import { useEditorStore } from "@/lib/editor-store";
import {
  setPersonasPaused,
  useArePersonasPaused,
  useEnabledPersonaSlugs,
} from "@/lib/personas/enabled-personas";
import { getOrCreateSessionId } from "@/lib/session";
import { useSuggestionInboxStore } from "@/lib/suggestions/suggestion-inbox-store";
import { cn } from "@/lib/utils";
import { AgentAvatar, usePersonaAvatars } from "../personas/AgentAvatar";
import {
  PERSONA_DETAIL_SCROLL_REGION_CLASS_NAME,
  PersonaCreateForm,
  PersonaDefinition,
  PersonaRow,
  type PersonaPayload,
} from "../personas/AgentSettings";
import { PersonaCheckNowButton } from "../personas/PersonaCheckNowButton";
import { AgentFilterChips, RecommendationsHistoryList } from "../personas/RecommendationsHistory";
import { SuggestionInboxCard } from "../suggestions/SuggestionInboxCard";

/*
  The Agents side panel (agents-panel-store.ts has the why): docked right
  of the canvas, left of the Blocks/Properties rail, animating its width
  open and shut like the other rails. The body stays mounted while closed
  (inert), so tab, filter and scroll survive a close.

  The Team tab's agent sheet is drawn OUTSIDE the clipped rail, floating
  over the canvas edge beside it, so the panel keeps its list in view while
  one agent's settings are open.
*/
export const AGENTS_PANEL_WIDTH_PX = 340;

export function AgentsPanel() {
  const isOpen = useAgentsPanelStore((state) => state.isOpen);
  const tab = useAgentsPanelStore((state) => state.tab);
  const personaFilter = useAgentsPanelStore((state) => state.personaFilter);
  const detail = useAgentsPanelStore((state) => state.detail);
  const { closeAgentsPanel, setTab, setPersonaFilter, setDetail } = useAgentsPanelStore.getState();

  /*
    Anonymous session id (localStorage), read once the panel has opened:
    opening is a user gesture, so this never runs during SSR.
  */
  const [sessionId, setSessionId] = useState<string | null>(null);
  if (isOpen && sessionId === null) {
    setSessionId(getOrCreateSessionId());
  }
  const personas = useQuery(
    api.personas.listPersonas,
    sessionId !== null ? { sessionId } : "skip",
  );
  const seedBuiltInPersonas = useMutation(api.personas.seedBuiltInPersonas);
  /*
    Idempotent built-in seed on first open (insert-if-missing; never overwrites).
  */
  useEffect(() => {
    if (isOpen) {
      seedBuiltInPersonas({}).catch((error: unknown) => {
        console.error("[personas] built-in seed failed:", error);
      });
    }
  }, [isOpen, seedBuiltInPersonas]);

  const enabledSlugs = useEnabledPersonaSlugs();
  const arePersonasPaused = useArePersonasPaused();
  const items = useSuggestionInboxStore((state) => state.items);
  const pendingCounts = new Map<string, number>();
  for (const item of items) {
    pendingCounts.set(item.personaSlug, (pendingCounts.get(item.personaSlug) ?? 0) + 1);
  }

  const tabs: { id: AgentsPanelTab; label: string }[] = [
    { id: "review", label: items.length > 0 ? `To review · ${items.length}` : "To review" },
    { id: "history", label: "History" },
    { id: "team", label: "Team" },
  ];

  return (
    <div className="relative flex shrink-0" data-testid="agents-panel-dock">
      {isOpen && detail !== null && sessionId !== null && (
        <AgentDetailSheet
          detail={detail}
          personas={personas}
          sessionId={sessionId}
          onDetailChange={setDetail}
        />
      )}
      <aside
        aria-label="Agents"
        data-testid="agents-panel"
        className={cn(
          "overflow-hidden bg-background transition-[width] duration-300 ease-in-out",
          isOpen && "border-l",
        )}
        style={{ width: isOpen ? AGENTS_PANEL_WIDTH_PX : 0 }}
        aria-hidden={!isOpen}
        inert={!isOpen}
      >
        <div className="flex h-full flex-col" style={{ width: AGENTS_PANEL_WIDTH_PX }}>
          <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
            <h2 className="text-sm font-semibold">Agents</h2>
            <span
              className={cn(
                "text-xs",
                arePersonasPaused ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground",
              )}
              data-testid="agents-panel-status"
            >
              {arePersonasPaused
                ? "Paused"
                : enabledSlugs.length === 1
                  ? "1 on"
                  : `${enabledSlugs.length} on`}
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="ml-auto gap-1"
              onClick={() => setPersonasPaused(!arePersonasPaused)}
              data-testid="personas-paused-button"
            >
              {arePersonasPaused ? <PlayIcon /> : <PauseIcon />}
              {arePersonasPaused ? "Resume" : "Pause all"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close agents panel"
              onClick={closeAgentsPanel}
              data-testid="agents-panel-close"
            >
              <XIcon />
            </Button>
          </div>

          <div
            role="tablist"
            aria-label="Agents panel"
            className="flex h-10 shrink-0 items-stretch gap-1 border-b px-2 pt-1.5"
          >
            {tabs.map((tabItem) => (
              <UnderlineTab
                key={tabItem.id}
                label={tabItem.label}
                isActive={tab === tabItem.id}
                isReachable={isOpen}
                onSelect={() => setTab(tabItem.id)}
                testId={`agents-panel-tab-${tabItem.id}`}
              />
            ))}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3" role="tabpanel">
            {tab !== "team" && (
              <AgentFilterChips
                personas={personas}
                enabledSlugs={enabledSlugs}
                selectedSlug={personaFilter}
                onSelect={setPersonaFilter}
                counts={tab === "review" ? pendingCounts : undefined}
              />
            )}
            {tab === "review" && (
              <ReviewList personaFilter={personaFilter} isPaused={arePersonasPaused} />
            )}
            {tab === "history" && (
              <RecommendationsHistoryList selectedSlug={personaFilter} personas={personas} />
            )}
            {tab === "team" && (
              <TeamList
                personas={personas}
                enabledSlugs={enabledSlugs}
                detail={detail}
                onDetailChange={setDetail}
              />
            )}
          </div>

          {tab !== "team" && (
            <CheckNowFooter personaFilter={personaFilter} enabledSlugs={enabledSlugs} />
          )}
        </div>
      </aside>
    </div>
  );
}

/*
  To review: the pending suggestions (the inbox store's items), newest
  first, each naming its agent. Acting on one leaves the panel open, so
  the next suggestion is right there.
*/
function ReviewList({
  personaFilter,
  isPaused,
}: {
  personaFilter: string | null;
  isPaused: boolean;
}) {
  const items = useSuggestionInboxStore((state) => state.items);
  const visibleItems = items
    .filter((item) => personaFilter === null || item.personaSlug === personaFilter)
    .sort((left, right) => right.createdAtMs - left.createdAtMs);
  const avatars = usePersonaAvatars(visibleItems.map((item) => item.personaSlug));

  if (visibleItems.length === 0) {
    return (
      <EmptyState
        title="Nothing to review"
        description={
          isPaused
            ? "Agents are paused. Resume them to get new suggestions."
            : "Your agents leave suggestions here as they check your edits."
        }
      />
    );
  }
  return (
    <ul className="flex flex-col gap-2.5" aria-label="Suggestions to review">
      {visibleItems.map((item) => (
        <li key={item.id} className="rounded-lg border bg-card p-3">
          <SuggestionInboxCard
            item={item}
            avatar={avatars.get(item.personaSlug)}
            isAgentShown
            onAfterAction={() => undefined}
          />
        </li>
      ))}
    </ul>
  );
}

/*
  The footer's sweep: every enabled agent (or just the filtered one, when
  it is on) reviews the email as it is, right now.
*/
function CheckNowFooter({
  personaFilter,
  enabledSlugs,
}: {
  personaFilter: string | null;
  enabledSlugs: readonly string[];
}) {
  const documentId = useEditorStore((state) => state.documentId);
  const personaSlugs =
    personaFilter === null
      ? enabledSlugs
      : enabledSlugs.filter((slug) => slug === personaFilter);
  return (
    <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2.5">
      <p className="min-w-0 flex-1 text-xs text-muted-foreground">
        {enabledSlugs.length === 0
          ? "Turn agents on in Team to get suggestions."
          : personaFilter !== null && personaSlugs.length === 0
            ? "This agent is off."
            : "Agents check after you edit."}
      </p>
      <PersonaCheckNowButton documentId={documentId} personaSlugs={personaSlugs} />
    </div>
  );
}

function TeamList({
  personas,
  enabledSlugs,
  detail,
  onDetailChange,
}: {
  personas: readonly PersonaPayload[] | undefined;
  enabledSlugs: readonly string[];
  detail: AgentsPanelDetail;
  onDetailChange: (detail: AgentsPanelDetail) => void;
}) {
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Agents that are on review your edits and leave suggestions. Choose one to see what it
        checks.
      </p>
      <div className="flex flex-col gap-1.5" role="list" aria-label="Agents">
        {personas === undefined ? (
          <p className="py-4 text-center text-xs text-muted-foreground">Loading agents…</p>
        ) : personas.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted-foreground">No agents yet.</p>
        ) : (
          personas.map((persona) => (
            <PersonaRow
              key={persona.slug}
              persona={persona}
              isEnabled={enabledSlugs.includes(persona.slug)}
              isSelected={detail?.kind === "agent" && detail.slug === persona.slug}
              onSelect={() =>
                onDetailChange(
                  detail?.kind === "agent" && detail.slug === persona.slug
                    ? null
                    : { kind: "agent", slug: persona.slug },
                )
              }
            />
          ))
        )}
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full gap-1.5"
        aria-expanded={detail?.kind === "create"}
        onClick={() => onDetailChange(detail?.kind === "create" ? null : { kind: "create" })}
        data-testid="persona-create-button"
      >
        <PlusIcon />
        Create agent
      </Button>
    </>
  );
}

/*
  One agent's settings (or the create form), sliding out beside the panel
  over the canvas edge. Read mode first; Edit swaps in the structured form.
*/
function AgentDetailSheet({
  detail,
  personas,
  sessionId,
  onDetailChange,
}: {
  detail: Exclude<AgentsPanelDetail, null>;
  personas: readonly PersonaPayload[] | undefined;
  sessionId: string;
  onDetailChange: (detail: AgentsPanelDetail) => void;
}) {
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const persona =
    detail.kind === "agent" ? personas?.find((row) => row.slug === detail.slug) : undefined;
  if (detail.kind === "agent" && persona === undefined) {
    /*
      Still loading, or the agent was just deleted or reset (its row is gone).
    */
    return null;
  }
  const isEditing = persona !== undefined && editingSlug === persona.slug;

  return (
    <section
      aria-label={persona !== undefined ? `${persona.name} settings` : "Create agent"}
      className="absolute top-2 right-full bottom-2 z-30 mr-2 flex w-[440px] flex-col overflow-hidden rounded-xl border bg-background shadow-xl"
      data-testid="agent-detail-sheet"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !isEditing) {
          event.stopPropagation();
          onDetailChange(null);
        }
      }}
    >
      <div className="flex shrink-0 items-center gap-2.5 border-b px-5 py-4">
        {persona !== undefined ? (
          <>
            <AgentAvatar
              name={persona.name}
              color={persona.color}
              avatar={persona.avatar}
              size="md"
            />
            <h3 className="min-w-0 truncate text-base font-semibold">{persona.name}</h3>
            {!isEditing && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="ml-auto shrink-0"
                onClick={() => setEditingSlug(persona.slug)}
                data-testid={`persona-edit-${persona.slug}`}
              >
                Edit
              </Button>
            )}
          </>
        ) : (
          <div className="min-w-0">
            <h3 className="text-base font-semibold">Create agent</h3>
            <p className="text-xs text-muted-foreground">
              A teammate with a focused job and clear review guidelines.
            </p>
          </div>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={cn("shrink-0", (isEditing || persona === undefined) && "ml-auto")}
          aria-label="Close agent settings"
          onClick={() => onDetailChange(null)}
        >
          <XIcon />
        </Button>
      </div>
      <div className={PERSONA_DETAIL_SCROLL_REGION_CLASS_NAME} data-testid="persona-detail-scroll">
        {persona !== undefined ? (
          <PersonaDefinition
            key={persona.slug}
            persona={persona}
            sessionId={sessionId}
            isEditing={isEditing}
            onClose={() => setEditingSlug(null)}
            onSaved={(savedSlug) => {
              setEditingSlug(null);
              onDetailChange({ kind: "agent", slug: savedSlug });
            }}
          />
        ) : (
          <PersonaCreateForm sessionId={sessionId} onClose={() => onDetailChange(null)} />
        )}
      </div>
    </section>
  );
}
