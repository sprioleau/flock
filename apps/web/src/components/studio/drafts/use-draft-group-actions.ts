"use client";

import { useConvex } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { getActiveEditorStore } from "@/lib/editor-store";
import { useDraftGroupCanvasBridge } from "./draft-group-canvas-bridge";
import { getReorderedDraftGroupIds, UNGROUPED_DRAFT_GROUP_KEY } from "./draft-group-layout";
import { useCanvasDrafts } from "./use-canvas-drafts";

/*
  "Group 1", "Group 2" and so on, skipping any name already taken, so a new
  group never shares a name with an existing one.
*/
export function getNextDraftGroupName(existingNames: readonly string[]): string {
  const takenNames = new Set(existingNames.map((name) => name.trim().toLowerCase()));
  let number = existingNames.length + 1;
  while (takenNames.has(`group ${number}`)) {
    number += 1;
  }
  return `Group ${number}`;
}

function showNotice(message: string): void {
  getActiveEditorStore().getState().showNotice(message);
}

/*
  The draft-group writes, shared by every surface that offers them (the
  group regions on the canvas, the breadcrumb's group picker and the drafts
  menu), so each one creates, renames, reorders and moves the same way.
*/
export function useDraftGroupActions() {
  const convexClient = useConvex();
  const { draftGroups, canvasId } = useCanvasDrafts();

  /*
    Creates the group, then frames it and opens its name for editing: a new
    group's first job is getting a real name.
  */
  function createGroup(): void {
    if (canvasId === null) {
      return;
    }
    const name = getNextDraftGroupName((draftGroups ?? []).map((group) => group.name));
    void convexClient
      .mutation(api.draftGroups.create, { canvasId, name })
      .then((groupId) => {
        const bridge = useDraftGroupCanvasBridge.getState();
        bridge.setRenamingGroupKey(groupId);
        bridge.focusGroup?.(groupId);
      })
      .catch((error: unknown) => {
        console.error("create draft group failed", error);
        showNotice("Couldn't create the group.");
      });
  }

  /*
    "Group selected draft" from the canvas menu: a new group holding the
    draft, then the same frame-and-rename as New group.
  */
  function createGroupWithDraft(draftId: string): void {
    if (canvasId === null) {
      return;
    }
    const name = getNextDraftGroupName((draftGroups ?? []).map((group) => group.name));
    void convexClient
      .mutation(api.draftGroups.create, { canvasId, name })
      .then(async (groupId) => {
        await convexClient.mutation(api.draftGroups.moveDraft, {
          documentId: draftId as Id<"documents">,
          groupId,
        });
        const bridge = useDraftGroupCanvasBridge.getState();
        bridge.setRenamingGroupKey(groupId);
        bridge.focusGroup?.(groupId);
      })
      .catch((error: unknown) => {
        console.error("group draft failed", error);
        showNotice("Couldn't group the draft.");
      });
  }

  function renameGroup(groupKey: string, value: { name: string; description?: string }): void {
    void convexClient
      .mutation(api.draftGroups.update, {
        groupId: groupKey as Id<"draftGroups">,
        name: value.name,
        description: value.description ?? null,
      })
      .catch((error: unknown) => {
        console.error("update draft group failed", error);
        showNotice("Couldn't update the group.");
      });
  }

  function moveGroup(groupKey: string, direction: "up" | "down"): void {
    if (canvasId === null || draftGroups === undefined) {
      return;
    }
    const groupIds = getReorderedDraftGroupIds({
      groupIds: draftGroups.map((group) => group._id),
      groupId: groupKey,
      direction,
    }) as Id<"draftGroups">[];
    void convexClient.mutation(api.draftGroups.reorderGroups, { canvasId, groupIds }).catch(
      (error: unknown) => {
        console.error("reorder draft groups failed", error);
        showNotice("Couldn't reorder the groups.");
      },
    );
  }

  function moveDraftToGroup({ draftId, toGroupId }: { draftId: string; toGroupId: string }): void {
    void convexClient
      .mutation(api.draftGroups.moveDraft, {
        documentId: draftId as Id<"documents">,
        groupId:
          toGroupId === UNGROUPED_DRAFT_GROUP_KEY ? null : (toGroupId as Id<"draftGroups">),
      })
      .catch((error: unknown) => {
        console.error("move draft to group failed", error);
        showNotice("Couldn't move the draft.");
      });
  }

  return {
    isCreateGroupAvailable: canvasId !== null,
    createGroup,
    createGroupWithDraft,
    renameGroup,
    moveGroup,
    moveDraftToGroup,
  };
}
