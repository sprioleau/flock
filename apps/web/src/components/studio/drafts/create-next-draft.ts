"use client";

import type { ConvexReactClient } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { getOrCreateSessionId } from "@/lib/session";
import { computeNextDraftName } from "./draft-naming";

/*
  "New draft": the next "Draft N" on the canvas, in the active draft's
  group. Shared by the drafts menu and the canvas right-click menu so both
  name and place a new draft the same way.
*/
export async function createNextDraft({
  convexClient,
  canvasId,
  existingNames,
  groupId,
}: {
  convexClient: ConvexReactClient;
  canvasId: Id<"canvases">;
  existingNames: string[];
  groupId?: Id<"draftGroups">;
}): Promise<Id<"documents">> {
  const { documentId } = await convexClient.mutation(api.documents.createDocument, {
    sessionId: getOrCreateSessionId(),
    canvasId,
    name: computeNextDraftName({ existingNames }),
    ...(groupId === undefined ? {} : { groupId }),
  });
  return documentId;
}
