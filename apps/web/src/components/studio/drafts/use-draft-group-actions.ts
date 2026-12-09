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

/*
  One group list with the edited group's new name and description; every
  other group is returned untouched. An empty description is dropped, the
  same as the server stores it.
*/
export function applyDraftGroupUpdate<Group extends { _id: string; name: string; description?: string }>(
  groups: readonly Group[],
  update: { groupId: string; name: string; description: string | null },
): Group[] {
  return groups.map((group) => {
    if (group._id !== update.groupId) {
      return group;
    }
    const updatedGroup: Group = { ...group, name: update.name };
    const description = update.description?.trim() ?? "";
    if (description.length > 0) {
      updatedGroup.description = description;
    } else {
      delete updatedGroup.description;
    }
    return updatedGroup;
  });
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

  /*
    Saves a group's name and description with a Convex optimistic update on
    every loaded group list, so the canvas header, the breadcrumb picker and
    the drafts menu all show the edit at once. Convex rolls it back if the
    save fails; the caller says so (DraftGroupHeader's rename toast).
  */
  function renameGroup(groupKey: string, value: { name: string; description?: string }): Promise<boolean> {
    const groupId = groupKey as Id<"draftGroups">;
    const description = value.description ?? null;
    return convexClient.mutation(
      api.draftGroups.update,
      { groupId, name: value.name, description },
      {
        optimisticUpdate: (localStore) => {
          for (const { args, value: groups } of localStore.getAllQueries(api.draftGroups.list)) {
            if (groups === undefined) {
              continue;
            }
            localStore.setQuery(
              api.draftGroups.list,
              args,
              applyDraftGroupUpdate(groups, { groupId, name: value.name, description }),
            );
          }
        },
      },
    );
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
