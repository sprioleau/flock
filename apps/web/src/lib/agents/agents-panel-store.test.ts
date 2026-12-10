import { describe, expect, it } from "vitest";
import {
  INITIAL_AGENTS_PANEL_STATE,
  getTabForAgentAvatar,
  openAgentsPanelState,
  type AgentsPanelState,
} from "./agents-panel-store";

describe("openAgentsPanelState", () => {
  it("opens on To review the first time, unfiltered", () => {
    expect(openAgentsPanelState(INITIAL_AGENTS_PANEL_STATE)).toEqual({
      isOpen: true,
      tab: "review",
      personaFilter: null,
      detail: null,
    });
  });

  it("filters to the agent whose avatar was clicked", () => {
    const opened = openAgentsPanelState(INITIAL_AGENTS_PANEL_STATE, {
      tab: "history",
      personaSlug: "tone-police",
    });
    expect(opened.tab).toBe("history");
    expect(opened.personaFilter).toBe("tone-police");
  });

  it("reopens where it was left when no tab or agent is named", () => {
    const closed: AgentsPanelState = {
      isOpen: false,
      tab: "history",
      personaFilter: "qa-reviewer",
      detail: null,
    };
    expect(openAgentsPanelState(closed)).toMatchObject({
      tab: "history",
      personaFilter: "qa-reviewer",
    });
  });

  it("clears the filter when asked to show every agent", () => {
    const filtered: AgentsPanelState = { ...INITIAL_AGENTS_PANEL_STATE, personaFilter: "qa-reviewer" };
    expect(openAgentsPanelState(filtered, { personaSlug: null }).personaFilter).toBeNull();
  });

  it("closes an open agent sheet when another tab is opened", () => {
    const onTeam: AgentsPanelState = {
      isOpen: true,
      tab: "team",
      personaFilter: null,
      detail: { kind: "agent", slug: "tone-police" },
    };
    expect(openAgentsPanelState(onTeam, { tab: "review" }).detail).toBeNull();
    expect(openAgentsPanelState(onTeam, { tab: "team" }).detail).toEqual({
      kind: "agent",
      slug: "tone-police",
    });
  });
});

describe("getTabForAgentAvatar", () => {
  it("lands on the agent's pending suggestions when it has some", () => {
    expect(
      getTabForAgentAvatar({ personaSlug: "tone-police", pendingPersonaSlugs: ["tone-police"] }),
    ).toBe("review");
  });

  it("lands on the agent's history when nothing is pending, never on an empty list", () => {
    expect(
      getTabForAgentAvatar({ personaSlug: "tone-police", pendingPersonaSlugs: ["qa-reviewer"] }),
    ).toBe("history");
  });
});
