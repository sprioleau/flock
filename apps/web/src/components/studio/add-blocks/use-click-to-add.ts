"use client";

import { useCallback } from "react";
import type { BlockId } from "@flock/email-sdk";
import { useEditorStore, type EditorStoreApi } from "@/lib/editor-store";
import type { BrandLogoSource } from "../block-defaults";
import { useConfirmedBrandLogo } from "../brand-kit/useConfirmedBrandLogo";
import { buildClickToAddPlan } from "./click-to-add-placement";
import type { PaletteItem } from "./palette-items";
import type { PreviewImagePool } from "./preview-image-fill";
import { getLatestPreviewImagePool } from "./use-preview-image-pool";
import { scrollBlockIntoView } from "./scroll-block-into-view";

/*
  An explicit placement that overrides the selection-aware default: insert
  into `containerId` (an empty column's drop-zone picker) in `store`'s
  document — the frame the picker lives in, which need not be the active
  one.
*/
export interface ClickToAddTarget {
  containerId: BlockId;
  store: EditorStoreApi;
}

/*
  Plan one insertion, dispatch its ONE op (one undo step), then select and
  reveal the new block. Returns the new block's id, or null when nothing was
  inserted.
*/
export function addPaletteItem({
  item,
  brandLogo,
  target,
  imagePool = getLatestPreviewImagePool(),
}: {
  item: PaletteItem;
  brandLogo: BrandLogoSource | null;
  target?: ClickToAddTarget;
  /*
    The gallery preview's images; defaults to the pool it last rendered with.
  */
  imagePool?: PreviewImagePool;
}): BlockId | null {
  const editorStore = target === undefined ? useEditorStore.getState() : target.store.getState();
  const plan = buildClickToAddPlan({
    doc: editorStore.doc,
    item,
    /*
      Click-to-add appends into a selected container, so the explicit target
      rides the same rule: an empty column receives the block at index 0.
    */
    selectedBlockId: target === undefined ? editorStore.selectedBlockId : target.containerId,
    brandLogo,
    imagePool,
  });
  if (plan === null) {
    return null;
  }
  const result = editorStore.dispatch(plan.op);
  if (!result.isOk) {
    return null;
  }
  /*
    The scaffoldSection fallback resolves to an addSection op inside
    dispatch — its section id is only known from the applied op.
  */
  const appliedOp = result.op;
  const newBlockId =
    plan.newBlockId ?? (appliedOp.name === "addSection" ? (appliedOp.section.id as BlockId) : null);
  if (newBlockId !== null) {
    editorStore.selectBlock(newBlockId);
    scrollBlockIntoView({ blockId: newBlockId, documentId: editorStore.documentId });
  }
  return newBlockId;
}

/*
  The palette's click path: plan a selection-aware insertion (see
  click-to-add-placement), dispatch its ONE op, then select and reveal the
  new block — the add-then-tweak loop (selection flips the right rail to
  the Properties tab).
*/
export function useClickToAdd(): (item: PaletteItem, target?: ClickToAddTarget) => void {
  /*
    The Logo preset's source: the canvas brand's CONFIRMED logo, or null
    (placeholder) — owner decision 4 keeps unconfirmed URLs out of documents.
  */
  const brandLogo = useConfirmedBrandLogo();
  return useCallback(
    (item, target) => {
      addPaletteItem({ item, brandLogo, target });
    },
    [brandLogo],
  );
}
