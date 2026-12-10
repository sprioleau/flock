"use client";

import { useState } from "react";
import { ImageIcon } from "lucide-react";
import type { BlockId } from "@flock/email-sdk";
import { Button } from "@/components/ui/button";
import {
  buildLogoBlockUpdates,
  describeLogoApplyScope,
  getLogoBlockPromptState,
} from "@/lib/brand-logo-blocks";
import { useEditorStore } from "@/lib/editor-store";
import { requestUiSurfaceOpen } from "@/lib/ui-surfaces";
import { useActiveBrandKit } from "../brand-kit/useActiveBrandKit";
import { useBrandLogo } from "../brand-kit/useBrandLogo";
import { PanelSectionHeading } from "@/components/studio/PanelSectionHeading";

/*
  "Brand logo" row on the IMAGE panel, shown only for blocks marked
  `role: "logo"` (brand-kit-v2 §5).

  The problem it solves: a logo block whose canvas has no brand logo is
  silently inert — brand propagation skips it and nothing says why. §5's answer
  is that the ask belongs IN PLACE, in the selected block's properties panel.

  There is no confirm step any more (owner, 2026-12): the kit's logo is in use
  as soon as the scan saves it (useBrandLogo). So the row has three states — no
  kit, no logo, or a logo — and the last one is where "apply to all logo
  blocks" lives. It mirrors the shape of `applyBrandToDocuments`: the scope is
  named with a count before it runs, it is one deliberate gesture, and it lands
  as ordinary user-authored ops saved together in one batch (editor-store
  dispatchBatch), so a three-block apply is one Convex call.

  All state selection is in lib/brand-logo-blocks.ts with unit tests; this is
  the renderer.
*/
export function BrandLogoPromptRow({ blockId }: { blockId: BlockId }) {
  const doc = useEditorStore((state) => state.doc);
  const dispatchBatch = useEditorStore((state) => state.dispatchBatch);
  const { hasSavedKit } = useActiveBrandKit();
  const brandLogo = useBrandLogo();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const state = getLogoBlockPromptState({ hasSavedKit, brandLogo, doc, blockId });

  /*
    Apply the brand logo to one block or to every logo block, in one gesture.
  */
  const applyLogo = (blockIds: BlockId[] | undefined): void => {
    if (brandLogo === null) {
      return;
    }
    const updates = buildLogoBlockUpdates({ doc, logo: brandLogo, blockIds });
    if (updates.length === 0) {
      setStatusMessage("Already using your brand logo.");
      return;
    }
    dispatchBatch(
      updates.map(({ blockId: targetId, properties }) => ({
        name: "updateBlockProperties" as const,
        blockId: targetId,
        properties,
      })),
    );
    setStatusMessage(
      updates.length === 1
        ? "Updated from your brand kit."
        : `Updated ${updates.length} logo blocks from your brand kit.`,
    );
  };

  return (
    <div className="flex flex-col gap-1.5" data-testid="brand-logo-prompt">
      <PanelSectionHeading as="p">Brand logo</PanelSectionHeading>
      {state.kind === "no-kit" && (
        <>
          <p className="text-xs text-muted-foreground">
            This block is marked as your logo, but this canvas has no brand kit yet.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => requestUiSurfaceOpen("brand-kit")}
            data-testid="brand-logo-prompt-open-kit"
          >
            <ImageIcon />
            Set up your brand kit
          </Button>
        </>
      )}
      {state.kind === "no-logo" && (
        <>
          <p className="text-xs text-muted-foreground">
            Your brand kit doesn&apos;t have a logo yet. Add one and every logo block can use it.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => requestUiSurfaceOpen("brand-kit")}
            data-testid="brand-logo-prompt-add-logo"
          >
            <ImageIcon />
            Add a logo to your brand kit
          </Button>
        </>
      )}
      {state.kind === "ready" && state.staleBlockCount === 0 && (
        <p className="text-xs text-muted-foreground" data-testid="brand-logo-prompt-current">
          Using your brand kit&apos;s logo.
        </p>
      )}
      {state.kind === "ready" && state.staleBlockCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {!state.isBlockUsingLogo && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => applyLogo([blockId])}
              data-testid="brand-logo-prompt-apply-one"
            >
              <ImageIcon />
              Use brand logo
            </Button>
          )}
          {/*
            Only worth its own button when it would reach past this block.
          */}
          {(state.staleBlockCount > 1 || state.isBlockUsingLogo) && (
            <Button
              type="button"
              variant={state.isBlockUsingLogo ? "outline" : "ghost"}
              size="sm"
              onClick={() => applyLogo(undefined)}
              data-testid="brand-logo-prompt-apply-all"
            >
              {describeLogoApplyScope(state.staleBlockCount)}
            </Button>
          )}
        </div>
      )}
      {statusMessage !== null && (
        <p className="text-xs text-muted-foreground" data-testid="brand-logo-prompt-status">
          {statusMessage}
        </p>
      )}
    </div>
  );
}
