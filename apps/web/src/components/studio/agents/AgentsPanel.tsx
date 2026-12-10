"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { PlayIcon } from "lucide-react";
import { api } from "@convex/_generated/api";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { UnderlineTab } from "@/components/ui/underline-tab";
import { useEditorStore } from "@/lib/editor-store";
import {
  setPersonasPaused,
  useArePersonasPaused,
  useEnabledPersonaSlugs,
} from "@/lib/personas/enabled-personas";
import { usePersonaRunFailures } from "@/lib/personas/use-persona-check-state";
import { useOptionalPresenceRoster } from "@/lib/presence";
import { useExclusiveRightSidePanel } from "@/lib/right-side-panels";
import { getOrCreateSessionId } from "@/lib/session";
import { useSuggestionInboxStore } from "@/lib/suggestions/suggestion-inbox-store";
import { useUiSurfaceAttentionRequest, useUiSurfaceOpenRequest } from "@/lib/ui-surfaces";
import { type AgentAvatarValue, usePersonaAvatars } from "../personas/AgentAvatar";
import { PersonaCheckNowButton } from "../personas/PersonaCheckNowButton";
import { PersonaPickerDialog, type PersonaPickerMode } from "../personas/PersonaPickerDialog";
import { selectEarlierFindingRows } from "../personas/recommendation-outcome";
import { extractPersonaSlugFromPresenceUserId } from "../presence/persona-cursor-helpers";
import { AgentFilterRow, type AgentFilterOption } from "./AgentFilterRow";
import { AgentsRosterTab } from "./AgentsRosterTab";
import { AgentsSuggestionsTab } from "./AgentsSuggestionsTab";
import { getAgentPanelStatus, getCheckNowScope } from "./agent-status";
import { AGENTS_PANEL_WIDTH_PX, useAgentsPanelStore } from "./agents-panel-store";

/*
  The Agents side panel (owner decision: one place for the agents and what
  they suggest). A non-modal sheet that slides in from the right edge below
  the toolbar while the email stays visible and editable beside it, so
  "Show me" can highlight a block without the panel getting in the way.

  It answers every way in: the toolbar's Agents button and the More menu
  (Suggestions), a facepile avatar (Suggestions filtered to that agent),
  a pin's "See all", the copilot's openPanel("recommendations") (Suggestions)
  and openPanel("agents") (the Agents tab), and the /demo's "suggestions"
  attention cue. The UiPanel names stay as they were so the published
  editor commands do not change.

  It shares the right edge with History and the brand kit: opening one
  closes the others (lib/right-side-panels.ts).
*/
export function AgentsPanel() {
  const isOpen = useAgentsPanelStore((state) => state.isOpen);
  const tab = useAgentsPanelStore((state) => state.tab);
  const filterSlug = useAgentsPanelStore((state) => state.filterSlug);
  const documentId = useEditorStore((state) => state.documentId);
  const enabledSlugs = useEnabledPersonaSlugs();
  const arePersonasPaused = useArePersonasPaused();
  const roster = useOptionalPresenceRoster();
  const items = useSuggestionInboxStore((state) => state.items);
  const waitingSlugs = useSuggestionInboxStore((state) => state.waitingSlugs);
  const outdatedIds = useSuggestionInboxStore((state) => state.outdatedIds);

  const [picker, setPicker] = useState<{
    isOpen: boolean;
    slug: string | null;
    mode: PersonaPickerMode;
  }>({ isOpen: false, slug: null, mode: "view" });

  useUiSurfaceOpenRequest("recommendations", () =>
    useAgentsPanelStore.getState().openAgentsPanel({ tab: "suggestions" }),
  );
  useUiSurfaceOpenRequest("agents", () =>
    useAgentsPanelStore.getState().openAgentsPanel({ tab: "agents" }),
  );
  /*
    The /demo's "Show the agents' cards": the cards are here now.
  */
  useUiSurfaceAttentionRequest("suggestions", () =>
    useAgentsPanelStore.getState().openAgentsPanel({ tab: "suggestions" }),
  );
  useExclusiveRightSidePanel({
    panelId: "agents",
    isOpen,
    close: () => useAgentsPanelStore.getState().closeAgentsPanel(),
  });

  /*
    Session id read only while open (opening is a user gesture, never SSR).
  */
  const sessionId = isOpen ? getOrCreateSessionId() : null;
  const personas = useQuery(
    api.personas.listPersonas,
    isOpen && sessionId !== null ? { sessionId } : "skip",
  );
  const findingRows = useQuery(
    api.personaFindings.listFindingsForDocument,
    isOpen && documentId !== null ? { documentId } : "skip",
  );
  const runFailures = usePersonaRunFailures(isOpen ? documentId : null);
  /*
    Idempotent built-in seed on open, so a first visit's roster is not empty.
  */
  const seedBuiltInPersonas = useMutation(api.personas.seedBuiltInPersonas);
  useEffect(() => {
    if (isOpen) {
      seedBuiltInPersonas({}).catch((error: unknown) => {
        console.error("[personas] built-in seed failed:", error);
      });
    }
  }, [isOpen, seedBuiltInPersonas]);

  /*
    Thumbnails for agents that have suggestions but are not in the registry
    list yet (still loading), so their cards never lose their faces.
  */
  const fallbackAvatars = usePersonaAvatars(
    isOpen && personas === undefined ? items.map((item) => item.personaSlug) : [],
  );

  const presenceStatusBySlug = new Map<string, "idle" | "reading" | "thinking" | undefined>();
  for (const entry of roster ?? []) {
    const slug = entry.isOnline ? extractPersonaSlugFromPresenceUserId(entry.userId) : null;
    if (slug !== null) {
      presenceStatusBySlug.set(slug, entry.data.status);
    }
  }
  const pendingCountBySlug = new Map<string, number>();
  for (const slug of [...items.map((item) => item.personaSlug), ...waitingSlugs]) {
    pendingCountBySlug.set(slug, (pendingCountBySlug.get(slug) ?? 0) + 1);
  }

  const agents = buildAgentOptions({
    personas: personas ?? [],
    items,
    enabledSlugs,
    arePersonasPaused,
    presenceStatusBySlug,
    pendingCountBySlug,
  });
  const avatars = new Map<string, AgentAvatarValue>(fallbackAvatars);
  const personaNames = new Map<string, string>();
  for (const agent of agents) {
    personaNames.set(agent.slug, agent.name);
    if (agent.avatar !== undefined) {
      avatars.set(agent.slug, agent.avatar);
    }
  }

  const matchesFilter = (slug: string): boolean => filterSlug === null || slug === filterSlug;
  const visibleItems = items.filter((item) => matchesFilter(item.personaSlug));
  const waitingCount = waitingSlugs.filter(matchesFilter).length;
  const outdatedIdSet = new Set(outdatedIds);
  const earlierRows =
    findingRows === undefined
      ? undefined
      : selectEarlierFindingRows({ rows: findingRows, outdatedIds: outdatedIdSet }).filter((row) =>
          matchesFilter(row.personaSlug),
        );
  const visibleFailures = [...runFailures.values()].filter((failure) =>
    matchesFilter(failure.personaSlug),
  );
  const checkNowSlugs = getCheckNowScope({ filterSlug, enabledSlugs });
  const pendingCount = items.length + waitingSlugs.length;

  const openPicker = (input: { slug: string | null; mode: PersonaPickerMode }): void =>
    setPicker({ isOpen: true, ...input });

  return (
    <>
      <Sheet
        open={isOpen}
        onOpenChange={(nextIsOpen) => {
          /*
            The settings dialog sits on top: its Escape must not also close
            the panel underneath it.
          */
          if (!nextIsOpen && picker.isOpen) {
            return;
          }
          const store = useAgentsPanelStore.getState();
          if (nextIsOpen) {
            store.openAgentsPanel({ tab: store.tab, slug: store.filterSlug });
          } else {
            store.closeAgentsPanel();
          }
        }}
        modal={false}
        /*
          Clicking the canvas (a block "Show me" pointed at, say) keeps the
          panel open; close is the X, Escape or the Agents button.
        */
        disablePointerDismissal
      >
        <SheetContent
          side="right"
          hasOverlay={false}
          /*
            Opens below the 48px studio toolbar so the Agents button (its
            badge and the agents' hand-off target) stays visible.
          */
          className="top-12 h-auto max-w-[calc(100vw-2rem)]"
          style={{ width: AGENTS_PANEL_WIDTH_PX }}
          initialFocus={false}
          data-testid="agents-panel"
          data-tab={tab}
        >
          <SheetHeader
            className="items-center px-4 py-3"
            actions={
              <>
                {arePersonasPaused && (
                  <button
                    type="button"
                    onClick={() => setPersonasPaused(false)}
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 text-xs font-medium text-amber-700 hover:bg-amber-500/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:text-amber-400"
                    aria-label="Agents are paused. Resume"
                    title="Agents stay on but stop checking. Click to resume."
                    data-testid="agents-paused-chip"
                  >
                    <PlayIcon className="size-3" aria-hidden />
                    Paused
                  </button>
                )}
                <PersonaCheckNowButton
                  documentId={documentId}
                  personaSlugs={checkNowSlugs}
                  personaNames={checkNowSlugs.map((slug) => personaNames.get(slug) ?? slug)}
                />
              </>
            }
          >
            <SheetTitle className="pt-0">Agents</SheetTitle>
            <SheetDescription className="sr-only">
              Your agents and the suggestions they left on this email.
            </SheetDescription>
          </SheetHeader>

          <div className="border-b">
            <AgentFilterRow
              options={agents}
              filterSlug={filterSlug}
              onFilterChange={(slug) => useAgentsPanelStore.getState().setFilterSlug(slug)}
            />
          </div>
          <div className="flex h-10 shrink-0 items-stretch border-b px-2" role="tablist">
            <UnderlineTab
              label="Suggestions"
              isActive={tab === "suggestions"}
              onSelect={() => useAgentsPanelStore.getState().setTab("suggestions")}
              testId="agents-tab-suggestions"
              trailing={
                pendingCount > 0 ? (
                  <span
                    className="rounded-full bg-primary px-1.5 py-px type-badge leading-none text-primary-foreground tabular-nums"
                    data-testid="agents-tab-suggestions-count"
                  >
                    {pendingCount}
                  </span>
                ) : undefined
              }
            />
            <UnderlineTab
              label="Agents"
              isActive={tab === "agents"}
              onSelect={() => useAgentsPanelStore.getState().setTab("agents")}
              testId="agents-tab-agents"
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto" role="tabpanel">
            {tab === "suggestions" ? (
              <AgentsSuggestionsTab
                documentId={documentId}
                filterSlug={filterSlug}
                filterName={filterSlug === null ? null : (personaNames.get(filterSlug) ?? null)}
                items={visibleItems}
                waitingCount={waitingCount}
                earlierRows={earlierRows}
                outdatedIds={outdatedIdSet}
                failures={visibleFailures}
                personaNames={personaNames}
                avatars={avatars}
                checkNowSlugs={checkNowSlugs}
                checkNowNames={checkNowSlugs.map((slug) => personaNames.get(slug) ?? slug)}
              />
            ) : (
              <AgentsRosterTab
                agents={agents}
                isLoading={personas === undefined}
                onOpenAgent={(slug) => openPicker({ slug, mode: "view" })}
                onCreateAgent={() => openPicker({ slug: null, mode: "create" })}
              />
            )}
          </div>
        </SheetContent>
      </Sheet>
      <PersonaPickerDialog
        isOpen={picker.isOpen}
        onOpenChange={(nextIsOpen) => setPicker((current) => ({ ...current, isOpen: nextIsOpen }))}
        initialSlug={picker.slug}
        initialMode={picker.mode}
      />
    </>
  );
}

type PersonaListRow = FunctionReturnType<typeof api.personas.listPersonas>[number];

/*
  One option per registry agent, in registry order, plus any agent that has
  suggestions here but is not in the list (the list is still loading, or the
  agent left the registry), so a filter never hides a pending card.
*/
export function buildAgentOptions({
  personas,
  items,
  enabledSlugs,
  arePersonasPaused,
  presenceStatusBySlug,
  pendingCountBySlug,
}: {
  personas: readonly Pick<PersonaListRow, "slug" | "name" | "color" | "avatar">[];
  items: readonly { personaSlug: string; personaName: string; personaColor: string }[];
  enabledSlugs: readonly string[];
  arePersonasPaused: boolean;
  presenceStatusBySlug: ReadonlyMap<string, "idle" | "reading" | "thinking" | undefined>;
  pendingCountBySlug: ReadonlyMap<string, number>;
}): AgentFilterOption[] {
  const options: AgentFilterOption[] = [];
  const seen = new Set<string>();
  const add = (agent: {
    slug: string;
    name: string;
    color: string;
    avatar: AgentAvatarValue | undefined;
  }): void => {
    if (seen.has(agent.slug)) {
      return;
    }
    seen.add(agent.slug);
    options.push({
      ...agent,
      status: getAgentPanelStatus({
        isEnabled: enabledSlugs.includes(agent.slug),
        arePersonasPaused,
        presenceStatus: presenceStatusBySlug.get(agent.slug),
      }),
      pendingCount: pendingCountBySlug.get(agent.slug) ?? 0,
    });
  };
  for (const persona of personas) {
    add({ slug: persona.slug, name: persona.name, color: persona.color, avatar: persona.avatar });
  }
  for (const item of items) {
    add({
      slug: item.personaSlug,
      name: item.personaName,
      color: item.personaColor,
      avatar: undefined,
    });
  }
  return options;
}
