import { create } from "zustand";

/*
  The Agents side panel (owner pick, 2026-12-10: "option A"): ONE surface
  for everything the agents do, docked on the right beside the canvas so a
  fix can be watched landing on the email. It replaced four separate
  pieces: the suggestions inbox popover, the recommendations history modal,
  the agents picker modal and the facepile's per-agent modal.

  Tabs, in order of how often they are needed:
    review  — pending suggestions to apply or dismiss (the primary job)
    history — everything suggested for this email and what happened to it
    team    — which agents are on, plus each one's settings in a detail
              sheet that slides out beside the panel

  `personaFilter` is shared by To review and History: opening the panel
  from an agent's avatar filters both to that agent. `detail` is the Team
  tab's open sheet: an agent's slug, "create" for the new-agent form, or
  null for none.
*/
export type AgentsPanelTab = "review" | "history" | "team";

export type AgentsPanelDetail = { kind: "agent"; slug: string } | { kind: "create" } | null;

export interface AgentsPanelState {
  isOpen: boolean;
  tab: AgentsPanelTab;
  personaFilter: string | null;
  detail: AgentsPanelDetail;
}

export const INITIAL_AGENTS_PANEL_STATE: AgentsPanelState = {
  isOpen: false,
  tab: "review",
  personaFilter: null,
  detail: null,
};

/*
  Opening is a pure transition so the rules are testable without React:
  - a named tab wins; otherwise the panel reopens where it was left
  - a named agent sets the filter; `personaSlug: null` clears it; leaving
    it out keeps whatever filter was there
  - the Team sheet closes unless the caller is opening Team itself
*/
export function openAgentsPanelState(
  state: AgentsPanelState,
  request: { tab?: AgentsPanelTab; personaSlug?: string | null } = {},
): AgentsPanelState {
  const tab = request.tab ?? state.tab;
  return {
    isOpen: true,
    tab,
    personaFilter: request.personaSlug === undefined ? state.personaFilter : request.personaSlug,
    detail: tab === "team" ? state.detail : null,
  };
}

/*
  Which tab an agent's avatar should land on: its pending suggestions when
  it has any (the thing to act on), otherwise its history (what it said
  before), so the click never opens on an empty list.
*/
export function getTabForAgentAvatar({
  personaSlug,
  pendingPersonaSlugs,
}: {
  personaSlug: string;
  pendingPersonaSlugs: readonly string[];
}): AgentsPanelTab {
  return pendingPersonaSlugs.includes(personaSlug) ? "review" : "history";
}

interface AgentsPanelActions {
  openAgentsPanel: (request?: { tab?: AgentsPanelTab; personaSlug?: string | null }) => void;
  closeAgentsPanel: () => void;
  toggleAgentsPanel: () => void;
  setTab: (tab: AgentsPanelTab) => void;
  setPersonaFilter: (personaSlug: string | null) => void;
  setDetail: (detail: AgentsPanelDetail) => void;
}

export const useAgentsPanelStore = create<AgentsPanelState & AgentsPanelActions>((set) => ({
  ...INITIAL_AGENTS_PANEL_STATE,
  openAgentsPanel: (request) => set((state) => openAgentsPanelState(state, request)),
  closeAgentsPanel: () => set({ isOpen: false, detail: null }),
  toggleAgentsPanel: () =>
    set((state) => (state.isOpen ? { isOpen: false, detail: null } : openAgentsPanelState(state))),
  setTab: (tab) => set((state) => ({ tab, detail: tab === "team" ? state.detail : null })),
  setPersonaFilter: (personaFilter) => set({ personaFilter }),
  setDetail: (detail) => set({ detail }),
}));
