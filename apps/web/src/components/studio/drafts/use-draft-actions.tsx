"use client";

import { useState } from "react";
import { useConvex } from "convex/react";
import { Loader2Icon } from "lucide-react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { requestUiSurfaceOpen } from "@/lib/ui-surfaces";
import { useClearDraftContent } from "../use-clear-draft-content";
import type { DraftActionHandlers } from "./DraftActionsMenu";
import { useDraftGroupCanvasBridge } from "./draft-group-canvas-bridge";
import type { DraftListEntry } from "./use-canvas-drafts";

/*
  What each item in a draft's action menu does, for ANY draft on the canvas
  (the drafts menu in the toolbar, DraftSelector, only ever acts on the
  active one). Same mutations and the same rules as the drafts menu:
  duplicating opens the copy, deleting asks first because it cannot be
  undone, and deleting the active draft hands the frame to a neighbour before
  the server cascade runs. History follows the active draft, so it activates
  the draft first.
*/
export function useDraftActions({
  drafts,
  activeDocumentId,
  onActivateDraft,
  onMoveDraft,
}: {
  drafts: readonly DraftListEntry[];
  activeDocumentId: string | null;
  onActivateDraft: (documentId: Id<"documents">) => void;
  onMoveDraft: (input: { draftId: string; fromGroupId: string; toGroupId: string }) => void;
}) {
  const convexClient = useConvex();
  const clearDraftContent = useClearDraftContent();
  const setRenamingDraftId = useDraftGroupCanvasBridge((state) => state.setRenamingDraftId);
  const [draftPendingDelete, setDraftPendingDelete] = useState<DraftListEntry | null>(null);
  const [isDeletePending, setIsDeletePending] = useState(false);

  function duplicateDraft(draft: DraftListEntry): void {
    convexClient
      .mutation(api.documents.duplicateDocument, { documentId: draft._id })
      .then((newDocumentId) => {
        if (newDocumentId !== null) {
          onActivateDraft(newDocumentId);
        }
      })
      .catch((error: unknown) => {
        console.error("duplicateDocument (draft actions) failed", error);
        toast.error("Couldn't duplicate the draft.");
      });
  }

  function confirmDeleteDraft(): void {
    const draft = draftPendingDelete;
    if (draft === null || isDeletePending) {
      return;
    }
    if (draft._id === activeDocumentId) {
      const draftIndex = drafts.findIndex((candidate) => candidate._id === draft._id);
      const fallbackDraft = drafts[draftIndex + 1] ?? drafts[draftIndex - 1] ?? null;
      if (fallbackDraft === null) {
        setDraftPendingDelete(null);
        return;
      }
      onActivateDraft(fallbackDraft._id);
    }
    setIsDeletePending(true);
    convexClient
      .mutation(api.documents.deleteDocument, { documentId: draft._id })
      .then((result) => {
        if (!result.isOk) {
          toast.error(
            result.reason === "last_draft"
              ? "A canvas keeps at least one draft, so this one stays."
              : "This draft was already deleted.",
          );
        }
      })
      .catch((error: unknown) => {
        console.error("deleteDocument (draft actions) failed", error);
        toast.error("Couldn't delete the draft.");
      })
      .finally(() => {
        setIsDeletePending(false);
        setDraftPendingDelete(null);
      });
  }

  function getDraftActionHandlers({
    draft,
    groupKey,
  }: {
    draft: DraftListEntry;
    groupKey: string;
  }): DraftActionHandlers {
    return {
      onRename: () => setRenamingDraftId(draft._id),
      onDuplicate: () => duplicateDraft(draft),
      onMoveToGroup: (toGroupId) =>
        onMoveDraft({ draftId: draft._id, fromGroupId: groupKey, toGroupId }),
      onOpenHistory: () => {
        onActivateDraft(draft._id);
        requestUiSurfaceOpen("history");
      },
      onClearContent: () => {
        void clearDraftContent({ documentId: draft._id, activateDraft: onActivateDraft });
      },
      onDelete: () => setDraftPendingDelete(draft),
    };
  }

  const deleteDialog = (
    <Dialog
      open={draftPendingDelete !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen && !isDeletePending) {
          setDraftPendingDelete(null);
        }
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Delete this draft?</DialogTitle>
          <DialogDescription>
            {`“${draftPendingDelete?.name ?? "This draft"}” and its entire edit history will be permanently deleted. This can’t be undone.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={isDeletePending} />}>
            Cancel
          </DialogClose>
          <Button
            variant="destructive"
            size="sm"
            disabled={isDeletePending}
            onClick={confirmDeleteDraft}
          >
            {isDeletePending ? <Loader2Icon className="animate-spin" /> : null}
            Delete draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { getDraftActionHandlers, deleteDialog };
}
