/*
  What one draft's action menu offers, worked out without React so the rules
  are testable: the same model feeds the title bar's ⋯ menu and the
  right-click menu, so the two can never disagree.

  Delete follows the drafts menu's rules (DraftSelector): a canvas always
  keeps one draft, so the last draft cannot be deleted, and an imported draft
  is taken back with "Roll back import" in the drafts menu instead, so it
  offers no plain delete here.
*/
export type DraftGroupMoveDestination = {
  groupId: string;
  name: string;
};

/*
  Where a draft can move: every group but the one it is in. Shared with the
  breadcrumb bar's group picker.
*/
export function getDraftGroupMoveDestinations({
  groups,
  currentGroupId,
}: {
  groups: readonly DraftGroupMoveDestination[];
  currentGroupId: string;
}): DraftGroupMoveDestination[] {
  return groups.filter((group) => group.groupId !== currentGroupId);
}

export const DRAFT_MOVE_NO_DESTINATION_HINT = "Create another group first";

export const DRAFT_DELETE_LAST_DRAFT_HINT = "A canvas keeps at least one draft";

export interface DraftActionsModel {
  moveDestinations: DraftGroupMoveDestination[];
  isMoveAvailable: boolean;
  isDeleteShown: boolean;
  isDeleteDisabled: boolean;
  deleteHint: string | undefined;
}

export function buildDraftActionsModel({
  currentGroupId,
  groups,
  draftCount,
  isImported,
}: {
  currentGroupId: string;
  groups: readonly DraftGroupMoveDestination[];
  draftCount: number;
  isImported: boolean;
}): DraftActionsModel {
  const moveDestinations = getDraftGroupMoveDestinations({ groups, currentGroupId });
  const isLastDraft = draftCount <= 1;
  return {
    moveDestinations,
    isMoveAvailable: moveDestinations.length > 0,
    isDeleteShown: !isImported,
    isDeleteDisabled: isLastDraft,
    deleteHint: isLastDraft ? DRAFT_DELETE_LAST_DRAFT_HINT : undefined,
  };
}

/*
  The draft a right-click belongs to, or null when the click should keep the
  browser's own menu: outside any draft, or inside text a person can edit
  (the inline text editor and any field), where the native menu carries
  cut, copy, paste and spelling.
*/
const EDITABLE_TARGET_SELECTOR = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

export function getDraftContextMenuDocumentId(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) {
    return null;
  }
  if (target.closest(EDITABLE_TARGET_SELECTOR) !== null) {
    return null;
  }
  const frame = target.closest("[data-testid='draft-frame'][data-document-id]");
  return frame?.getAttribute("data-document-id") ?? null;
}
