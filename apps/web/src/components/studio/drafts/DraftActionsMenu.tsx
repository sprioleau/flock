"use client";

import {
  ClockIcon,
  CopyIcon,
  EraserIcon,
  FolderInputIcon,
  MoreHorizontalIcon,
  PencilLineIcon,
  Trash2Icon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  MenuRow,
} from "@/components/ui/dropdown-menu";
import { CLEAR_CONTENT_ACTION_LABEL } from "../clear-content-client";
import { DRAFT_MOVE_NO_DESTINATION_HINT, type DraftActionsModel } from "./draft-actions";

/*
  One draft's actions, in two places that share this one item list: the ⋯
  in the draft's title bar and the right-click menu on the draft. Both use
  the canvas menu's rows (MenuRow), so they read like the empty-canvas
  right-click menu (CanvasContextMenu).
*/
export interface DraftActionHandlers {
  onRename: () => void;
  onDuplicate: () => void;
  onMoveToGroup: (toGroupId: string) => void;
  onOpenHistory: () => void;
  onClearContent: () => void;
  onDelete: () => void;
}

export function getDraftActionsLabel(draftName: string): string {
  return `Draft actions for ${draftName}`;
}

/*
  Actions that open something with its own focus (the rename field, a
  dialog, the History sheet) run a tick later, once the menu has closed and
  handed focus back, so that focus is not taken straight away again.
*/
function runAfterMenuCloses(action: () => void): () => void {
  return () => {
    window.setTimeout(action, 0);
  };
}

export function DraftActionsMenuItems({
  model,
  handlers,
}: {
  model: DraftActionsModel;
  handlers: DraftActionHandlers;
}) {
  return (
    <>
      <MenuRow icon={<PencilLineIcon />} onClick={runAfterMenuCloses(handlers.onRename)}>
        Rename
      </MenuRow>
      <MenuRow icon={<CopyIcon />} onClick={handlers.onDuplicate}>
        Duplicate draft
      </MenuRow>
      {model.isMoveAvailable ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="min-h-8 gap-2 px-2 py-1.5">
            <FolderInputIcon className="text-muted-foreground" />
            <span className="flex-1">Move to group</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-52">
            {model.moveDestinations.map((destination) => (
              <MenuRow
                key={destination.groupId}
                onClick={() => handlers.onMoveToGroup(destination.groupId)}
              >
                {destination.name}
              </MenuRow>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : (
        <MenuRow icon={<FolderInputIcon />} disabled detail={DRAFT_MOVE_NO_DESTINATION_HINT}>
          Move to group
        </MenuRow>
      )}
      <MenuRow icon={<ClockIcon />} onClick={runAfterMenuCloses(handlers.onOpenHistory)}>
        Version history
      </MenuRow>
      <DropdownMenuSeparator />
      <MenuRow icon={<EraserIcon />} onClick={handlers.onClearContent}>
        {CLEAR_CONTENT_ACTION_LABEL}
      </MenuRow>
      {model.isDeleteShown ? (
        <MenuRow
          icon={<Trash2Icon />}
          variant="destructive"
          disabled={model.isDeleteDisabled}
          detail={model.deleteHint}
          onClick={runAfterMenuCloses(handlers.onDelete)}
        >
          Delete draft
        </MenuRow>
      ) : null}
    </>
  );
}

/*
  The ⋯ in the draft's title bar. Always enabled: every draft has actions.
*/
export function DraftActionsMenu({
  draftName,
  model,
  handlers,
}: {
  draftName: string;
  model: DraftActionsModel;
  handlers: DraftActionHandlers;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={getDraftActionsLabel(draftName)}
            data-testid="draft-actions-trigger"
          />
        }
      >
        <MoreHorizontalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64" aria-label={getDraftActionsLabel(draftName)}>
        <DraftActionsMenuItems model={model} handlers={handlers} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/*
  The same items at the pointer, for a right-click on a draft. Anchored to a
  point the way the empty-canvas menu is (CanvasContextMenu).
*/
export function DraftContextMenu({
  point,
  draftName,
  model,
  handlers,
  onClose,
}: {
  point: { x: number; y: number } | null;
  draftName: string;
  model: DraftActionsModel;
  handlers: DraftActionHandlers;
  onClose: () => void;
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
        className="w-64"
        aria-label={getDraftActionsLabel(draftName)}
        data-testid="draft-context-menu"
      >
        <DraftActionsMenuItems model={model} handlers={handlers} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
