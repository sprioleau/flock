"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useEditorStore } from "@/lib/editor-store";

/*
  The canvas open in the studio and whether the person looking at it owns it.
  Only the owner may choose the picture on the email's card, so every entry
  point to the thumbnail picker hides itself until this says yes (a visitor
  on a shared link never sees it, not even briefly while it loads).
*/
export function useThumbnailOwner(): {
  canvasId: Id<"canvases"> | null;
  sessionId: string | null;
  isOwner: boolean;
} {
  const canvasId = useEditorStore((state) => state.canvasId);
  const sessionId = useEditorStore((state) => state.authorId);
  const viewerContext = useQuery(
    api.canvases.getCanvasViewerContext,
    canvasId !== null && sessionId !== null ? { canvasId, sessionId } : "skip",
  );
  return { canvasId, sessionId, isOwner: viewerContext?.isOwner === true };
}
