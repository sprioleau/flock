"use client";

import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  EllipsisIcon,
  PencilLineIcon,
  Trash2Icon,
} from "lucide-react";
import { RenameSavedCheck } from "@/components/rename/RenameSavedCheck";
import { useOptimisticRename } from "@/components/rename/use-optimistic-rename";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MenuRow,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

export type DraftGroupRenameValue = {
  name: string;
  description?: string;
};

export type DraftGroupHeaderProps = Omit<
  ComponentPropsWithoutRef<"header">,
  "children" | "onClick" | "onKeyDown"
> & {
  groupId: string;
  name: string;
  description?: string;
  draftCount?: number;
  isFocused?: boolean;
  /*
    Whether the name is being edited in place. Controlled, so a "Rename
    group" picked from a menu elsewhere can open the editor here.
  */
  isRenaming?: boolean;
  onRenamingChange?: (isRenaming: boolean) => void;
  onFocusGroup: (groupId: string) => void;
  /*
    Saves the name and description. The header shows a new name at once and
    reverts it with a toast if the returned promise rejects.
  */
  onRenameGroup?: (groupId: string, value: DraftGroupRenameValue) => Promise<unknown>;
  onDeleteGroup?: (groupId: string) => void;
  onMoveGroup?: (groupId: string, direction: "up" | "down") => void;
  isMoveUpDisabled?: boolean;
  isMoveDownDisabled?: boolean;
};

export function normalizeDraftGroupRenameValue(
  value: DraftGroupRenameValue,
): DraftGroupRenameValue | null {
  const name = value.name.trim();
  if (name.length === 0) {
    return null;
  }

  const description = value.description?.trim();
  return description === undefined || description.length === 0
    ? { name }
    : { name, description };
}

export function isDraftGroupRenameActivationKey(event: Pick<KeyboardEvent, "key">): boolean {
  return event.key === "F2";
}

export function getDraftGroupEditExitAction(
  event: Pick<KeyboardEvent, "key">,
): "commit" | "cancel" | null {
  if (event.key === "Enter") {
    return "commit";
  }
  if (event.key === "Escape") {
    return "cancel";
  }
  return null;
}

export function getShouldCommitDraftGroupEditOnBlur({
  isFocusWithinEditor,
}: {
  isFocusWithinEditor: boolean;
}): boolean {
  return !isFocusWithinEditor;
}

/*
  How long a click on the group name waits for a second click before it
  frames the group. Framing re-zooms the canvas and moves the title, which
  would otherwise swallow the second click of a double-click rename.
*/
export const DRAFT_GROUP_DOUBLE_CLICK_WINDOW_MS = 220;

export function getDraftCountLabel(draftCount: number): string {
  return `${draftCount} draft${draftCount === 1 ? "" : "s"}`;
}

/*
  The name and description editor. Mounted only while renaming, so its
  inputs start from the current values every time it opens. The name input
  keeps the label's own type size: renaming edits the title where it sits.
*/
function DraftGroupNameEditor({
  groupId,
  name,
  description,
  onCommit,
  onCancel,
}: {
  groupId: string;
  name: string;
  description?: string;
  onCommit: (value: DraftGroupRenameValue) => void;
  onCancel: () => void;
}) {
  const [nameInput, setNameInput] = useState(name);
  const [descriptionInput, setDescriptionInput] = useState(description ?? "");

  function commit(event?: FormEvent<HTMLFormElement>): void {
    event?.preventDefault();
    const value = normalizeDraftGroupRenameValue({
      name: nameInput,
      description: descriptionInput,
    });
    if (value === null) {
      onCancel();
      return;
    }
    onCommit(value);
  }

  function handleBlur(event: FocusEvent<HTMLFormElement>): void {
    const isFocusWithinEditor =
      event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget);
    if (getShouldCommitDraftGroupEditOnBlur({ isFocusWithinEditor })) {
      commit();
    }
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-0.5"
      onSubmit={commit}
      onBlur={handleBlur}
      onKeyDown={(event) => {
        const action = getDraftGroupEditExitAction(event);
        if (action === null) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (action === "cancel") {
          onCancel();
        } else {
          commit();
        }
      }}
      data-draft-group-edit-form
    >
      <input
        id={`draft-group-${groupId}-label`}
        value={nameInput}
        onChange={(event) => setNameInput(event.target.value)}
        maxLength={80}
        autoFocus
        onFocus={(event) => event.target.select()}
        aria-label="Group name"
        className="field-sizing-content -mx-1.5 h-8 min-w-[8ch] rounded-md bg-background px-1.5 text-sm font-semibold text-foreground outline-none ring-2 ring-ring/60"
        data-testid="draft-group-name-input"
      />
      <input
        value={descriptionInput}
        onChange={(event) => setDescriptionInput(event.target.value)}
        maxLength={160}
        placeholder="Add a description"
        aria-label="Group description"
        className="field-sizing-content -mx-1.5 h-7 min-w-[16ch] rounded-md bg-transparent px-1.5 type-caption text-muted-foreground outline-none placeholder:text-muted-foreground/70 focus:bg-background focus:ring-2 focus:ring-ring/60"
        data-testid="draft-group-description-input"
      />
    </form>
  );
}

/*
  The group's plain title, sitting at the top-left inside its tinted
  region: the name, a muted draft count, and an options menu that shows on
  hover or keyboard focus. Clicking the name frames every draft in the
  group; double-clicking it (or F2) renames it in place.

  No card, border or ring of its own, and nothing changes when the group is
  focused: only the selected draft carries an outline. Focus stays exposed
  to assistive tech through aria-current.
*/
export function DraftGroupHeader({
  groupId,
  name,
  description,
  draftCount,
  isFocused = false,
  isRenaming = false,
  onRenamingChange,
  onFocusGroup,
  onRenameGroup,
  onDeleteGroup,
  onMoveGroup,
  isMoveUpDisabled = false,
  isMoveDownDisabled = false,
  className,
  ...props
}: DraftGroupHeaderProps) {
  const labelId = `draft-group-${groupId}-label`;
  const descriptionId = `draft-group-${groupId}-description`;
  const isRenameAvailable = onRenameGroup !== undefined && onRenamingChange !== undefined;
  const hasOptions = isRenameAvailable || onMoveGroup !== undefined || onDeleteGroup !== undefined;

  const pendingFocusTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /*
    The description saved alongside a name change: the shared rename hook
    only carries the name, so the rest of the edit rides along here.
  */
  const renameDescriptionRef = useRef(description);
  const { displayName, status: renameStatus, commit: commitName } = useOptimisticRename({
    name,
    rename: (nextName) =>
      onRenameGroup?.(groupId, { name: nextName, description: renameDescriptionRef.current }) ??
      Promise.resolve(),
  });

  /*
    A new name goes through the optimistic rename (instant name, saved
    check, toast and revert on failure). A description-only edit saves
    directly; the group list's optimistic update already shows it.
  */
  function commitEdit(value: DraftGroupRenameValue): void {
    onRenamingChange?.(false);
    if (value.name !== displayName) {
      renameDescriptionRef.current = value.description;
      commitName(value.name);
      return;
    }
    if ((value.description ?? "") === (description ?? "")) {
      return;
    }
    void onRenameGroup?.(groupId, value).catch(() => {
      toast.error("Couldn’t update the group", { description: "Try again." });
    });
  }

  function cancelPendingFocus(): void {
    if (pendingFocusTimeoutRef.current !== null) {
      clearTimeout(pendingFocusTimeoutRef.current);
      pendingFocusTimeoutRef.current = null;
    }
  }

  useEffect(() => cancelPendingFocus, []);

  function beginRenaming(): void {
    cancelPendingFocus();
    if (isRenameAvailable) {
      onRenamingChange?.(true);
    }
  }

  function handleNameClick(clickCount: number): void {
    cancelPendingFocus();
    if (!isRenameAvailable || clickCount === 0) {
      /*
        Nothing to wait for without rename, and a keyboard activation
        (detail 0) is never the start of a double-click.
      */
      onFocusGroup(groupId);
      return;
    }
    if (clickCount > 1) {
      return;
    }
    pendingFocusTimeoutRef.current = setTimeout(() => {
      pendingFocusTimeoutRef.current = null;
      onFocusGroup(groupId);
    }, DRAFT_GROUP_DOUBLE_CLICK_WINDOW_MS);
  }

  return (
    <header
      className={cn("group/group-header flex min-w-0 flex-col items-start gap-0.5", className)}
      data-draft-group-header
      data-draft-group-id={groupId}
      {...props}
    >
      {isRenaming && isRenameAvailable ? (
        <DraftGroupNameEditor
          groupId={groupId}
          name={displayName}
          description={description}
          onCommit={commitEdit}
          onCancel={() => onRenamingChange?.(false)}
        />
      ) : (
        <>
          <div className="flex h-8 min-w-0 items-center gap-2">
            <button
              type="button"
              className={cn(
                "-mx-1.5 flex h-8 min-w-0 items-center rounded-md px-1.5 text-left text-sm font-semibold text-foreground outline-none transition-colors",
                "hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring",
              )}
              onClick={(event) => handleNameClick(event.detail)}
              onDoubleClick={beginRenaming}
              onKeyDown={(event) => {
                if (isDraftGroupRenameActivationKey(event) && isRenameAvailable) {
                  event.preventDefault();
                  beginRenaming();
                }
              }}
              title={
                isRenameAvailable
                  ? "Click to show all its drafts. Double-click to rename."
                  : "Click to show all its drafts."
              }
              aria-current={isFocused ? "true" : undefined}
              aria-describedby={description ? descriptionId : undefined}
              data-action="focus-group"
              data-testid="draft-group-focus-target"
            >
              <span id={labelId} className="truncate" data-draft-group-name>
                {displayName}
              </span>
            </button>
            <RenameSavedCheck status={renameStatus} />
            {draftCount === undefined ? null : (
              <span className="shrink-0 text-sm text-muted-foreground" data-draft-group-count>
                {getDraftCountLabel(draftCount)}
              </span>
            )}
            {hasOptions ? (
              <DraftGroupOptionsMenu
                name={displayName}
                onRename={isRenameAvailable ? beginRenaming : undefined}
                onMoveUp={onMoveGroup === undefined ? undefined : () => onMoveGroup(groupId, "up")}
                onMoveDown={
                  onMoveGroup === undefined ? undefined : () => onMoveGroup(groupId, "down")
                }
                onDelete={onDeleteGroup === undefined ? undefined : () => onDeleteGroup(groupId)}
                isMoveUpDisabled={isMoveUpDisabled}
                isMoveDownDisabled={isMoveDownDisabled}
              />
            ) : null}
          </div>
          {description ? (
            <p
              className="max-w-[60ch] truncate type-caption text-muted-foreground"
              id={descriptionId}
              data-draft-group-description
            >
              {description}
            </p>
          ) : null}
        </>
      )}
    </header>
  );
}

/*
  Rename, reorder and delete, kept out of sight until the title is hovered
  or the menu button takes keyboard focus, so the region reads as a plain
  title.
*/
function DraftGroupOptionsMenu({
  name,
  onRename,
  onMoveUp,
  onMoveDown,
  onDelete,
  isMoveUpDisabled,
  isMoveDownDisabled,
}: {
  name: string;
  onRename?: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onDelete?: () => void;
  isMoveUpDisabled: boolean;
  isMoveDownDisabled: boolean;
}) {
  const hasRowsAboveDelete = onRename !== undefined || onMoveUp !== undefined || onMoveDown !== undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="opacity-0 transition-opacity group-hover/group-header:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100"
            aria-label={`Options for ${name}`}
            data-testid="draft-group-options"
          />
        }
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        {onRename !== undefined ? (
          <MenuRow
            icon={<PencilLineIcon />}
            onClick={() => {
              /*
                Deferred past the menu's close and focus return, so the
                name input keeps focus once it opens.
              */
              setTimeout(onRename, 0);
            }}
          >
            Rename group
          </MenuRow>
        ) : null}
        {onMoveUp !== undefined ? (
          <MenuRow icon={<ArrowUpIcon />} disabled={isMoveUpDisabled} onClick={onMoveUp}>
            Move up
          </MenuRow>
        ) : null}
        {onMoveDown !== undefined ? (
          <MenuRow icon={<ArrowDownIcon />} disabled={isMoveDownDisabled} onClick={onMoveDown}>
            Move down
          </MenuRow>
        ) : null}
        {onDelete !== undefined ? (
          <>
            {hasRowsAboveDelete ? <DropdownMenuSeparator /> : null}
            <MenuRow icon={<Trash2Icon />} variant="destructive" onClick={onDelete}>
              Delete group
            </MenuRow>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
