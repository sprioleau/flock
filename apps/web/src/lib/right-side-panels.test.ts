import { describe, expect, it } from "vitest";
import { getShouldYieldRightEdge, useRightSidePanelStore } from "./right-side-panels";

describe("one right-side panel at a time", () => {
  it("an open panel yields when another panel claims the edge", () => {
    expect(
      getShouldYieldRightEdge({
        panelId: "history",
        isOpen: true,
        claim: { panelId: "agents", claimId: 2 },
      }),
    ).toBe(true);
  });

  it("never yields to its own claim, and a closed panel has nothing to yield", () => {
    expect(
      getShouldYieldRightEdge({
        panelId: "agents",
        isOpen: true,
        claim: { panelId: "agents", claimId: 2 },
      }),
    ).toBe(false);
    expect(
      getShouldYieldRightEdge({
        panelId: "brand-kit",
        isOpen: false,
        claim: { panelId: "agents", claimId: 2 },
      }),
    ).toBe(false);
  });

  it("numbers every claim, so re-claiming by the same panel is still news", () => {
    const store = useRightSidePanelStore.getState();
    store.claimEdge("agents");
    const first = useRightSidePanelStore.getState().claim!.claimId;
    useRightSidePanelStore.getState().claimEdge("agents");
    expect(useRightSidePanelStore.getState().claim).toEqual({
      panelId: "agents",
      claimId: first + 1,
    });
  });
});
