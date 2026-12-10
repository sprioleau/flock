"use client";

import { create } from "zustand";

/*
  The Agents side panel's open state, shared by every way in: the toolbar's
  Agents button, a facepile avatar (filtered to that agent), a pin's "See
  all", the More menu and the copilot's openPanel("recommendations" |
  "agents") requests. One store so each entry point names the tab and
  filter it wants, and the panel answers the latest ask.
*/

export type AgentsPanelTab = "suggestions" | "agents";

interface AgentsPanelState {
  isOpen: boolean;
  tab: AgentsPanelTab;
  /*
    The agent the Suggestions list is narrowed to; null shows everyone.
  */
  filterSlug: string | null;
  /*
    Opens the panel on `tab` (Suggestions by default), filtered to `slug`
    when given and unfiltered otherwise, so every entry point lands on
    exactly what it asked for.
  */
  openAgentsPanel: (input?: { tab?: AgentsPanelTab; slug?: string | null }) => void;
  closeAgentsPanel: () => void;
  setTab: (tab: AgentsPanelTab) => void;
  setFilterSlug: (slug: string | null) => void;
}

export const useAgentsPanelStore = create<AgentsPanelState>()((set) => ({
  isOpen: false,
  tab: "suggestions",
  filterSlug: null,
  openAgentsPanel: ({ tab = "suggestions", slug = null } = {}) =>
    set({ isOpen: true, tab, filterSlug: slug }),
  closeAgentsPanel: () => set({ isOpen: false }),
  setTab: (tab) => set({ tab }),
  setFilterSlug: (filterSlug) => set({ filterSlug }),
}));

/*
  Imperative entry point for callers outside React render (menus, pins).
*/
export function openAgentsPanel(input?: { tab?: AgentsPanelTab; slug?: string | null }): void {
  useAgentsPanelStore.getState().openAgentsPanel(input);
}

/*
  The panel's width in pixels. Exported so surfaces docked over the canvas
  (the /demo card) can step out of its way while it is open.
*/
export const AGENTS_PANEL_WIDTH_PX = 380;
