"use client";

import {
  ClipboardPasteIcon,
  CopyIcon,
  CopyPlusIcon,
  GroupIcon,
  Trash2Icon,
  UngroupIcon,
} from "lucide-react";
import { useMemo } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@/components/ui/dropdown-menu";

export type FlowContextMenuState = {
  x: number;
  y: number;
  selectedCount: number;
  canGroup: boolean;
  canUngroup: boolean;
  canPaste: boolean;
};

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = IS_MAC ? "⌘" : "Ctrl+";
const SHIFT = IS_MAC ? "⇧" : "Shift+";

/*
  The canvas's own right-click menu, opened where the pointer is. What it
  offers follows the selection: grouping for loose nodes, ungrouping for
  groups and paste on empty canvas once something has been copied.
*/
export function FlowContextMenu({
  menu,
  isLocked,
  onClose,
  onGroup,
  onUngroup,
  onDuplicate,
  onCopy,
  onPaste,
  onDelete,
}: {
  menu: FlowContextMenuState | null;
  isLocked: boolean;
  onClose: () => void;
  onGroup: () => void;
  onUngroup: () => void;
  onDuplicate: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onDelete: () => void;
}) {
  const anchor = useMemo(() => {
    if (menu === null) {
      return undefined;
    }
    const { x, y } = menu;
    return { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) };
  }, [menu]);
  const hasSelection = menu !== null && menu.selectedCount > 0;
  return (
    <DropdownMenu
      open={menu !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
    >
      <DropdownMenuContent anchor={anchor} side="bottom" align="start" sideOffset={2} className="w-56" data-testid="flow-context-menu">
        {hasSelection ? (
          <>
            {menu.canGroup && (
              <DropdownMenuItem disabled={isLocked} onClick={onGroup}>
                <GroupIcon />
                Group selection
                <DropdownMenuShortcut>{MOD}G</DropdownMenuShortcut>
              </DropdownMenuItem>
            )}
            {menu.canUngroup && (
              <DropdownMenuItem disabled={isLocked} onClick={onUngroup}>
                <UngroupIcon />
                Ungroup
                <DropdownMenuShortcut>
                  {SHIFT}
                  {MOD}G
                </DropdownMenuShortcut>
              </DropdownMenuItem>
            )}
            {(menu.canGroup || menu.canUngroup) && <DropdownMenuSeparator />}
            <DropdownMenuItem disabled={isLocked} onClick={onDuplicate}>
              <CopyPlusIcon />
              Duplicate
              <DropdownMenuShortcut>{MOD}D</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onCopy}>
              <CopyIcon />
              Copy
              <DropdownMenuShortcut>{MOD}C</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" disabled={isLocked} onClick={onDelete}>
              <Trash2Icon />
              Delete
              <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem disabled={isLocked || menu?.canPaste !== true} onClick={onPaste}>
            <ClipboardPasteIcon />
            Paste here
            <DropdownMenuShortcut>{MOD}V</DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
