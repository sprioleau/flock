"use client";

import { create } from "zustand";
import type { Id } from "@convex/_generated/dataModel";

/*
  The frames canvas owns what only it can do with draft groups: framing a
  group (it holds the scroller and the zoom) and activating a draft (it is
  handed the shell's switcher). Chrome that lives outside the canvas, like
  the breadcrumb bar's group picker and the drafts menu, reaches those
  through this bridge. It also carries which group is being renamed in
  place, so a "Rename group" picked from a menu opens the editor on the
  group's own label, and likewise which draft is being renamed, so "Rename"
  in a draft's action menu opens the editor on the draft's title bar.
*/
export interface DraftGroupCanvasBridge {
  focusGroup: ((groupKey: string) => void) | null;
  activateDraft: ((documentId: Id<"documents">) => void) | null;
  /*
    The canvas's own zoom, for callers with no pointer to zoom around:
    voice mode's "zoom in", "zoom out" and "fit to view".
  */
  zoomCanvas: ((direction: "in" | "out") => void) | null;
  fitCanvasToView: (() => void) | null;
  renamingGroupKey: string | null;
  renamingDraftId: string | null;
  setCanvasHandlers: (handlers: {
    focusGroup: ((groupKey: string) => void) | null;
    activateDraft: ((documentId: Id<"documents">) => void) | null;
    zoomCanvas: ((direction: "in" | "out") => void) | null;
    fitCanvasToView: (() => void) | null;
  }) => void;
  setRenamingGroupKey: (groupKey: string | null) => void;
  setRenamingDraftId: (documentId: string | null) => void;
}

export const useDraftGroupCanvasBridge = create<DraftGroupCanvasBridge>()((set) => ({
  focusGroup: null,
  activateDraft: null,
  zoomCanvas: null,
  fitCanvasToView: null,
  renamingGroupKey: null,
  renamingDraftId: null,
  setCanvasHandlers: (handlers) => set(handlers),
  setRenamingGroupKey: (groupKey) => set({ renamingGroupKey: groupKey }),
  setRenamingDraftId: (documentId) => set({ renamingDraftId: documentId }),
}));
