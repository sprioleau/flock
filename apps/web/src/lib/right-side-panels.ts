"use client";

import { useEffect, useRef } from "react";
import { create } from "zustand";

/*
  One right-side panel at a time. The Agents panel, History (the replay
  slider and the debug version log) and the brand kit all slide in from the
  right edge; two of them open at once would stack on top of each other.
  Each panel claims the edge when it opens, and any other open panel closes
  itself in answer.

  A claim carries a counter so re-opening the panel that already holds the
  edge still reads as news to whichever panel opened in between.
*/
export type RightSidePanelId = "agents" | "history" | "replay" | "brand-kit";

interface RightSidePanelState {
  claim: { panelId: RightSidePanelId; claimId: number } | null;
  claimEdge: (panelId: RightSidePanelId) => void;
}

export const useRightSidePanelStore = create<RightSidePanelState>()((set) => ({
  claim: null,
  claimEdge: (panelId) =>
    set((state) => ({ claim: { panelId, claimId: (state.claim?.claimId ?? 0) + 1 } })),
}));

/*
  Whether a panel that is open should close because another one claimed
  the edge after it. Pure so the rule is testable without React.
*/
export function getShouldYieldRightEdge({
  panelId,
  isOpen,
  claim,
}: {
  panelId: RightSidePanelId;
  isOpen: boolean;
  claim: RightSidePanelState["claim"];
}): boolean {
  return isOpen && claim !== null && claim.panelId !== panelId;
}

/*
  Wire one panel into the rule: claim the edge on open, close when another
  panel claims it. `close` is read through a ref so callers can pass an
  inline closure.
*/
export function useExclusiveRightSidePanel({
  panelId,
  isOpen,
  close,
}: {
  panelId: RightSidePanelId;
  isOpen: boolean;
  close: () => void;
}): void {
  const claim = useRightSidePanelStore((state) => state.claim);
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    if (isOpen) {
      useRightSidePanelStore.getState().claimEdge(panelId);
    }
  }, [isOpen, panelId]);

  /*
    Only claims made while this panel is open count; the claim id this panel
    last saw keeps an old claim from closing it again on re-open.
  */
  const lastSeenClaimIdRef = useRef(claim?.claimId ?? 0);
  useEffect(() => {
    if (claim === null || claim.claimId <= lastSeenClaimIdRef.current) {
      return;
    }
    lastSeenClaimIdRef.current = claim.claimId;
    if (getShouldYieldRightEdge({ panelId, isOpen, claim })) {
      closeRef.current();
    }
  }, [claim, isOpen, panelId]);
}
