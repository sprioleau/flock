"use client";

import { FolderInputIcon, FolderPlusIcon, PlusIcon, ScanIcon } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuSeparator, MenuRow } from "@/components/ui/dropdown-menu";

/*
  The canvas's right-click menu (owner review, 2026-12): opens on the empty
  canvas around the drafts, from a right-click or from Shift+F10 or the
  context-menu key while the canvas has focus. Escape closes it and hands
  focus back (base-ui menu behaviour).
*/
export function CanvasContextMenu({
  point,
  onClose,
  onNewDraft,
  onNewGroup,
  onGroupActiveDraft,
  onZoomToFit,
  activeDraftName,
  isCreateAvailable,
}: {
  point: { x: number; y: number } | null;
  onClose: () => void;
  onNewDraft: () => void;
  onNewGroup: () => void;
  onGroupActiveDraft: () => void;
  onZoomToFit: () => void;
  activeDraftName: string | null;
  isCreateAvailable: boolean;
}) {
  return (
    <DropdownMenu
      open={point !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
    >
      <DropdownMenuContent
        anchor={
          point === null
            ? null
            : {
                getBoundingClientRect: () =>
                  DOMRect.fromRect({ x: point.x, y: point.y, width: 0, height: 0 }),
              }
        }
        side="bottom"
        align="start"
        sideOffset={2}
        className="w-56"
        aria-label="Canvas"
        data-testid="canvas-context-menu"
      >
        <MenuRow icon={<PlusIcon />} disabled={!isCreateAvailable} onClick={onNewDraft}>
          New draft
        </MenuRow>
        <MenuRow icon={<FolderPlusIcon />} disabled={!isCreateAvailable} onClick={onNewGroup}>
          New group
        </MenuRow>
        <MenuRow
          icon={<FolderInputIcon />}
          disabled={!isCreateAvailable || activeDraftName === null}
          detail={activeDraftName ?? undefined}
          onClick={onGroupActiveDraft}
        >
          Group selected draft
        </MenuRow>
        <DropdownMenuSeparator />
        <MenuRow icon={<ScanIcon />} onClick={onZoomToFit}>
          Zoom to fit
        </MenuRow>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
