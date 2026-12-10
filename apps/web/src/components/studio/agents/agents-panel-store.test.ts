import { beforeEach, describe, expect, it } from "vitest";
import { openAgentsPanel, useAgentsPanelStore } from "./agents-panel-store";

/*
  Every way into the Agents panel names the tab and filter it wants; the
  store makes each open land on exactly that, whatever the last visit left.
*/
describe("agents panel store", () => {
  beforeEach(() => {
    useAgentsPanelStore.setState({ isOpen: false, tab: "suggestions", filterSlug: null });
  });

  it("starts closed on Suggestions with no filter", () => {
    const state = useAgentsPanelStore.getState();
    expect(state.isOpen).toBe(false);
    expect(state.tab).toBe("suggestions");
    expect(state.filterSlug).toBeNull();
  });

  it("opens on Suggestions, unfiltered, by default", () => {
    useAgentsPanelStore.setState({ tab: "agents", filterSlug: "builtin/tone-police" });
    openAgentsPanel();
    expect(useAgentsPanelStore.getState()).toMatchObject({
      isOpen: true,
      tab: "suggestions",
      filterSlug: null,
    });
  });

  it("opens filtered to one agent (a facepile avatar click)", () => {
    openAgentsPanel({ tab: "suggestions", slug: "builtin/tone-police" });
    expect(useAgentsPanelStore.getState()).toMatchObject({
      isOpen: true,
      tab: "suggestions",
      filterSlug: "builtin/tone-police",
    });
  });

  it("opens on the Agents tab and clears an old filter", () => {
    openAgentsPanel({ tab: "suggestions", slug: "builtin/tone-police" });
    openAgentsPanel({ tab: "agents" });
    expect(useAgentsPanelStore.getState()).toMatchObject({
      isOpen: true,
      tab: "agents",
      filterSlug: null,
    });
  });

  it("closes without forgetting the tab, and switches tab and filter in place", () => {
    openAgentsPanel({ tab: "agents" });
    useAgentsPanelStore.getState().closeAgentsPanel();
    expect(useAgentsPanelStore.getState()).toMatchObject({ isOpen: false, tab: "agents" });

    useAgentsPanelStore.getState().setTab("suggestions");
    useAgentsPanelStore.getState().setFilterSlug("builtin/qa-reviewer");
    expect(useAgentsPanelStore.getState()).toMatchObject({
      isOpen: false,
      tab: "suggestions",
      filterSlug: "builtin/qa-reviewer",
    });
  });
});
