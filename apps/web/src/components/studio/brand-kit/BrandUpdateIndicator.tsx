"use client";

import { useState } from "react";
import { Loader2Icon } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { InlineError } from "@/components/ui/async-state";
import {
  UpdateIndicator,
  UpdateIndicatorActions,
  UpdateIndicatorDescription,
  UpdateIndicatorTitle,
  type UpdateIndicatorPlacement,
} from "@/components/ui/update-indicator";
import { joinDraftNames } from "./brand-updates";
import { useBrandUpdates } from "./useBrandUpdates";

/*
  The brand's "update available" signal (brand-kit architecture §5.2/§6): when
  the canvas binding changes or the bound kit's revision bumps, drafts still
  rendering an older brand get a quiet dot; nobody gets a modal they didn't
  ask for. Hover, focus or click the dot to see what changed and update,
  update all, or dismiss (dismissal is per kit revision per client, so the
  next real kit change re-arms it).

  ONE component for every place that signals it:
  - with `documentId`: that draft's dot, inline after its name in the frame
    header;
  - without: the canvas summary, a corner badge on the toolbar's Brand
    control, so updates on drafts scrolled out of view are still visible.

  Self-contained (drafts-v2 pattern): renders null while nothing is pending,
  so it is free to mount unconditionally.
*/
export function BrandUpdateIndicator({
  documentId,
  placement = "inline",
}: {
  documentId?: Id<"documents">;
  placement?: UpdateIndicatorPlacement;
}) {
  const { pending, apply, dismiss, busyDocumentIds, errorMessage } = useBrandUpdates();
  const [isOpen, setIsOpen] = useState(false);

  if (pending === null || pending.drafts.length === 0) {
    return null;
  }
  const scopedDraft =
    documentId === undefined
      ? null
      : (pending.drafts.find((draft) => draft.documentId === documentId) ?? null);
  if (documentId !== undefined && scopedDraft === null) {
    return null;
  }

  const brandName = pending.binding.name;
  const pendingIds = pending.drafts.map((draft) => draft.documentId);
  const pendingCount = pendingIds.length;
  const isBusy = busyDocumentIds !== null;
  const isBusyWith = (documentIds: readonly Id<"documents">[]) =>
    busyDocumentIds !== null && busyDocumentIds.join(",") === documentIds.join(",");

  const runAndClose = async (documentIds: readonly Id<"documents">[]) => {
    if (await apply(documentIds)) {
      setIsOpen(false);
    }
  };
  const dismissAndClose = (documentIds: readonly Id<"documents">[]) => {
    dismiss(documentIds);
    setIsOpen(false);
  };

  const updateAllLabel = `Update all ${pendingCount} drafts`;

  if (scopedDraft !== null) {
    const scopedIds = [scopedDraft.documentId];
    return (
      <UpdateIndicator
        label={`${brandName} update available for “${scopedDraft.name}”`}
        placement={placement}
        open={isOpen}
        onOpenChange={setIsOpen}
        data-testid={`brand-update-dot-${scopedDraft.documentId}`}
      >
        <UpdateIndicatorTitle>Brand update available</UpdateIndicatorTitle>
        <UpdateIndicatorDescription>
          {scopedDraft.state === "never-applied"
            ? `This draft isn't styled with ${brandName} yet.`
            : `${brandName} changed since this draft was styled.`}{" "}
          Updating applies the “{scopedDraft.targetVariation.name}” theme and the latest logo. You
          can undo it.
        </UpdateIndicatorDescription>
        {errorMessage !== null && <InlineError>{errorMessage}</InlineError>}
        <UpdateIndicatorActions>
          <Button
            size="xs"
            onClick={() => void runAndClose(scopedIds)}
            disabled={isBusy}
            data-testid="brand-update-this-draft"
          >
            {isBusyWith(scopedIds) && <Loader2Icon className="animate-spin" />}
            Update draft
          </Button>
          {pendingCount > 1 && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => void runAndClose(pendingIds)}
              disabled={isBusy}
              data-testid="brand-update-all-drafts"
            >
              {isBusyWith(pendingIds) && <Loader2Icon className="animate-spin" />}
              {updateAllLabel}
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            className="ml-auto"
            onClick={() => dismissAndClose(scopedIds)}
            disabled={isBusy}
            data-testid="brand-update-dismiss"
          >
            Dismiss
          </Button>
        </UpdateIndicatorActions>
      </UpdateIndicator>
    );
  }

  const names = pending.drafts.map((draft) => draft.name);
  return (
    <UpdateIndicator
      label={
        pendingCount === 1
          ? `${brandName} update available for 1 draft`
          : `${brandName} updates available for ${pendingCount} drafts`
      }
      placement={placement}
      open={isOpen}
      onOpenChange={setIsOpen}
      data-testid="brand-update-dot-canvas"
    >
      <UpdateIndicatorTitle>
        {pendingCount === 1 ? "Brand update available" : "Brand updates available"}
      </UpdateIndicatorTitle>
      <UpdateIndicatorDescription>
        {joinDraftNames(names)} {pendingCount === 1 ? "uses" : "use"} an older version of{" "}
        {brandName}. Each draft keeps its theme where it can, and each update undoes on its own.
      </UpdateIndicatorDescription>
      {errorMessage !== null && <InlineError>{errorMessage}</InlineError>}
      <UpdateIndicatorActions>
        <Button
          size="xs"
          onClick={() => void runAndClose(pendingIds)}
          disabled={isBusy}
          data-testid="brand-update-all-drafts"
        >
          {isBusy && <Loader2Icon className="animate-spin" />}
          {pendingCount === 1 ? "Update draft" : updateAllLabel}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          className="ml-auto"
          onClick={() => dismissAndClose(pendingIds)}
          disabled={isBusy}
          data-testid="brand-update-dismiss"
        >
          Dismiss
        </Button>
      </UpdateIndicatorActions>
    </UpdateIndicator>
  );
}
