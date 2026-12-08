"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { Loader2Icon } from "lucide-react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InlineError } from "@/components/ui/async-state";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useEditorStore } from "@/lib/editor-store";

/*
  The Figma-style brand propagation prompt (brand-kit architecture §5.2):
  shown ONLY to the actor — after they bind a kit to the canvas, after they
  save the bound kit (revision bump), or when they click a draft's "Updated
  brand available" pill. Collaborators never see it unprompted; they see
  pills (§6).

  Deliberate, destructive-action framing: binding/saving alone restyled
  nothing; THIS confirm is what emits ops — one revertable batch per draft
  through the one history spine. PRESERVE-VARIATION semantics (owner
  decision 2): each updated draft keeps its variation identity when the kit
  still offers it, falling back to the kit's first theme.

  `scopedDocumentId` null = the canvas-wide prompt ("Update all" / "Only the
  active draft" / "Not now"); set = the pill's per-draft prompt ("Update
  this draft" / "Update all" / "Dismiss").
*/
export function BrandApplyDialog({
  isOpen,
  onOpenChange,
  scopedDocumentId = null,
  onDismissScopedDraft,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  scopedDocumentId?: Id<"documents"> | null;
  /*
    The pill's Dismiss: hide the pill for this kit revision on this client.
  */
  onDismissScopedDraft?: () => void;
}) {
  const canvasId = useEditorStore((state) => state.canvasId);
  const sessionId = useEditorStore((state) => state.authorId);
  const activeDocumentId = useEditorStore((state) => state.documentId);
  const status = useQuery(
    api.brandKits.getCanvasBrandStatus,
    isOpen && canvasId !== null ? { canvasId } : "skip",
  );
  const applyBrandToDocuments = useMutation(api.brandKits.applyBrandToDocuments);
  const [busyScope, setBusyScope] = useState<"all" | "one" | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const binding = status?.binding ?? null;
  const drafts = status?.drafts ?? [];
  const scopedDraft =
    scopedDocumentId === null
      ? null
      : (drafts.find((draft) => draft.documentId === scopedDocumentId) ?? null);
  const activeDraft = drafts.find((draft) => draft.documentId === activeDocumentId) ?? null;

  const applyToDrafts = async (documentIds: Id<"documents">[], scope: "all" | "one") => {
    if (canvasId === null || sessionId === null || busyScope !== null || documentIds.length === 0) {
      return;
    }
    setBusyScope(scope);
    setErrorMessage(null);
    try {
      await applyBrandToDocuments({ canvasId, documentIds, sessionId });
      onOpenChange(false);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof ConvexError
          ? String(error.data)
          : "Couldn't update the drafts right now. Try again.",
      );
    } finally {
      setBusyScope(null);
    }
  };

  if (binding === null) {
    return null;
  }
  const allDocumentIds = drafts.map((draft) => draft.documentId);
  const isScoped = scopedDraft !== null;

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="brand-apply-dialog">
        <DialogHeader>
          <DialogTitle>
            {isScoped
              ? `Update “${scopedDraft.name}” to ${binding.name}?`
              : `Apply “${binding.name}” to this canvas?`}
          </DialogTitle>
          <DialogDescription>
            {isScoped
              ? `Updating switches this draft to the “${scopedDraft.targetVariation.name}” theme and swaps in the ${binding.name} logo.`
              : `Updating restyles each draft in ${binding.name}, keeping its theme where it can, and swaps in the brand logo.`}
          </DialogDescription>
        </DialogHeader>
        {errorMessage !== null && (
          <InlineError>
            <span data-testid="brand-apply-error">{errorMessage}</span>
          </InlineError>
        )}
        <DialogFooter className="flex-wrap gap-1.5 sm:justify-start">
          {isScoped ? (
            <>
              <UndoHint>
                <Button
                  size="sm"
                  onClick={() => void applyToDrafts([scopedDraft.documentId], "one")}
                  disabled={busyScope !== null}
                  data-testid="brand-apply-this-draft"
                >
                  {busyScope === "one" && <Loader2Icon className="animate-spin" />}
                  Update this draft
                </Button>
              </UndoHint>
              {allDocumentIds.length > 1 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void applyToDrafts(allDocumentIds, "all")}
                  disabled={busyScope !== null}
                  data-testid="brand-apply-all-drafts"
                >
                  {busyScope === "all" && <Loader2Icon className="animate-spin" />}
                  {`Update all ${allDocumentIds.length} drafts`}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onDismissScopedDraft?.();
                  onOpenChange(false);
                }}
                disabled={busyScope !== null}
                data-testid="brand-apply-dismiss"
              >
                Dismiss
              </Button>
            </>
          ) : (
            <>
              <UndoHint>
                <Button
                  size="sm"
                  onClick={() => void applyToDrafts(allDocumentIds, "all")}
                  disabled={busyScope !== null}
                  data-testid="brand-apply-all-drafts"
                >
                  {busyScope === "all" && <Loader2Icon className="animate-spin" />}
                  {`Update all ${allDocumentIds.length} ${allDocumentIds.length === 1 ? "draft" : "drafts"}`}
                </Button>
              </UndoHint>
              {activeDraft !== null && allDocumentIds.length > 1 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void applyToDrafts([activeDraft.documentId], "one")}
                  disabled={busyScope !== null}
                  data-testid="brand-apply-active-draft"
                >
                  {busyScope === "one" && <Loader2Icon className="animate-spin" />}
                  {`Only “${activeDraft.name}”`}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onOpenChange(false)}
                disabled={busyScope !== null}
                data-testid="brand-apply-not-now"
              >
                Not now
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/*
  The undo note lives here rather than in the body copy (brand-workspace-23):
  the dialog says what updating does, the hover says how to take it back.
*/
function UndoHint({ children }: { children: React.ReactElement }) {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger render={children} />
        <TooltipContent side="top">
          Each draft is one history entry, so you can undo any of them on its own.
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
