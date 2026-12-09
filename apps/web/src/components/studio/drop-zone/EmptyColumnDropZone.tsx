"use client";

import { useState } from "react";
import { PlusIcon } from "lucide-react";
import type { BlockId } from "@flock/email-sdk";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useEditorStore, useEditorStoreApi, type EditorStoreApi } from "@/lib/editor-store";
import { cn } from "@/lib/utils";
import { addPaletteItem } from "../add-blocks/use-click-to-add";
import { useConfirmedBrandLogo } from "../brand-kit/useConfirmedBrandLogo";
import { useCanvasDragStore } from "../dnd/drag-drop-store";
import {
  EMPTY_COLUMN_ADD_BUTTON_LABEL,
  EMPTY_COLUMN_ADD_LABEL,
  EMPTY_COLUMN_PICKER_ITEMS,
  getEmptyColumnDropLabel,
} from "./empty-column-drop-zone";

/*
  What an empty column shows on the canvas: a dashed slot with a plus button
  over "Add a block". The plus opens a small picker of the content blocks;
  dragging a block over the slot lights it up and says what will land.

  Editor-only by construction: CanvasNode renders it inside the column's
  BlockShell, never through the SDK views the export renderers use (which
  strip empty columns anyway). Clicking the dashed area outside the button
  bubbles to the shell and selects the column, so a slot can still be
  selected and deleted like any block.
*/
export function EmptyColumnDropZone({ columnId }: { columnId: BlockId }) {
  /*
    The frame's own store: several drafts render live canvases, and the
    pick must land in THIS frame's document, not the active one.
  */
  const store = useEditorStoreApi();
  const documentId = useEditorStore((state) => state.documentId);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const dropLabel = useCanvasDragStore((state) =>
    getEmptyColumnDropLabel({
      columnId,
      documentId,
      doc: store.getState().doc,
      dragSource: state.dragSource,
      dropTarget: state.dropTarget,
    }),
  );
  const isDropHovered = dropLabel !== null;

  return (
    <div
      data-empty-column-drop-zone=""
      className={cn(
        "flex min-h-24 flex-col items-center justify-center gap-1.5 rounded-md border border-dashed p-3 font-sans transition-colors",
        isDropHovered
          ? "border-primary bg-primary/5 text-primary ring-2 ring-primary/25"
          : "border-muted-foreground/35 text-muted-foreground hover:border-muted-foreground/60",
      )}
    >
      <DropdownMenu open={isPickerOpen} onOpenChange={setIsPickerOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              className="rounded-full bg-background shadow-xs"
              aria-label={EMPTY_COLUMN_ADD_BUTTON_LABEL}
              /*
                Opening the picker is not a click on the column: keep the
                selection where it is until a block is picked.
              */
              onClick={(event) => event.stopPropagation()}
            />
          }
        >
          <PlusIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="w-44"
          align="center"
          aria-label="Choose a block"
          /*
            The menu is portaled, but React events still bubble through the
            component tree to the column's shell, which would select it.
          */
          onClick={(event) => event.stopPropagation()}
        >
          <EmptyColumnBlockPickerItems
            columnId={columnId}
            store={store}
            onPicked={() => setIsPickerOpen(false)}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="text-xs leading-none font-medium select-none">
        {dropLabel ?? EMPTY_COLUMN_ADD_LABEL}
      </span>
    </div>
  );
}

/*
  The picker's menu items. Mounted only while the menu is open, so the brand
  logo lookup (the Logo item's source) runs per open picker, not per slot.
*/
function EmptyColumnBlockPickerItems({
  columnId,
  store,
  onPicked,
}: {
  columnId: BlockId;
  store: EditorStoreApi;
  onPicked: () => void;
}) {
  const brandLogo = useConfirmedBrandLogo();
  return (
    <>
      {EMPTY_COLUMN_PICKER_ITEMS.map((item) => (
        <DropdownMenuItem
          key={item.id}
          onClick={() => {
            onPicked();
            /*
              One op, one undo step; the new block is selected and revealed.
            */
            addPaletteItem({ item, brandLogo, target: { containerId: columnId, store } });
          }}
        >
          <item.Icon aria-hidden />
          {item.label}
        </DropdownMenuItem>
      ))}
    </>
  );
}
