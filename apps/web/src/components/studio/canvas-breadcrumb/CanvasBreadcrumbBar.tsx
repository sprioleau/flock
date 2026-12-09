"use client";

import { Fragment } from "react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FolderIcon,
  FolderInputIcon,
  FolderPlusIcon,
  PencilLineIcon,
  ScanIcon,
} from "lucide-react";
import { ROOT_BLOCK_ID, type BlockId, type EmailDocument } from "@flock/email-sdk";
import type { Id } from "@convex/_generated/dataModel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  MenuLabel,
  MenuRow,
} from "@/components/ui/dropdown-menu";
import { getBlockPathLabel } from "@/lib/block-display-label";
import { useEditorStore } from "@/lib/editor-store";
import { getAncestorIds } from "@/lib/get-ancestor-ids";
import { cn } from "@/lib/utils";
import { getDraftCountLabel } from "../drafts/DraftGroupHeader";
import { useDraftGroupCanvasBridge } from "../drafts/draft-group-canvas-bridge";
import {
  buildDraftGroupLayout,
  UNGROUPED_DRAFT_GROUP_KEY,
  type DraftGroupLayoutDraft,
  type DraftGroupLayoutGroup,
} from "../drafts/draft-group-layout";
import { getDraftGroupMoveDestinations } from "../drafts/DraftGroupMoveDraftMenu";
import { useCanvasDrafts } from "../drafts/use-canvas-drafts";
import { useDraftGroupActions } from "../drafts/use-draft-group-actions";
import { BLOCK_TREE_NAV_SCOPE_ATTRIBUTE } from "../shortcuts/use-block-tree-keyboard";
import { getBlockLevel, getBlockLevelFillClassName, type BlockLevel } from "@/lib/block-level-accent";

/*
  One step of the selected block's path. blockId null is the email itself
  (selecting it clears the block selection, which is how the studio shows
  the email's global styles).
*/
export interface CanvasBreadcrumbStep {
  blockId: BlockId | null;
  label: string;
  /*
    The block's nesting level, so the current step wears the same hue as
    its canvas outline. Absent on the email step.
  */
  level?: BlockLevel;
}

/*
  The path from the email down to the selected block, e.g. Email > Section >
  Columns > Column 2 > Button. Empty when nothing (or an unknown block) is
  selected.
*/
export function getCanvasBreadcrumbPath({
  doc,
  selectedBlockId,
}: {
  doc: EmailDocument;
  selectedBlockId: BlockId | null;
}): CanvasBreadcrumbStep[] {
  const selectedBlock = selectedBlockId === null ? undefined : doc[selectedBlockId];
  if (selectedBlockId === null || selectedBlock === undefined) {
    return [];
  }
  const root = doc[ROOT_BLOCK_ID];
  const blockSteps = [...getAncestorIds({ doc, blockId: selectedBlockId }), selectedBlockId]
    .map((blockId) => doc[blockId])
    .filter((block) => block !== undefined)
    .map((block) => ({ blockId: block.id, label: getBlockPathLabel({ block, doc }), level: getBlockLevel({ block }) }));
  return [
    { blockId: null, label: root === undefined ? "Email" : getBlockPathLabel({ block: root, doc }) },
    ...blockSteps,
  ];
}

/*
  The draft is the path's first block step: the email itself is named by
  the draft's own name, and with no block selected the draft is where you
  are. Without a draft name the path is left as it was.
*/
export function withDraftStep({
  path,
  draftName,
}: {
  path: CanvasBreadcrumbStep[];
  draftName: string | undefined;
}): CanvasBreadcrumbStep[] {
  if (draftName === undefined) {
    return path;
  }
  if (path.length === 0) {
    return [{ blockId: null, label: draftName }];
  }
  return path.map((step, index) => (index === 0 ? { ...step, label: draftName } : step));
}

export interface CanvasBreadcrumbGroupOption {
  key: string;
  name: string;
  draftCount: number;
}

/*
  Everything the group segment shows: which group the active draft is in,
  the groups to switch to, and where the draft can move.
*/
export interface CanvasBreadcrumbGroups {
  activeGroupKey: string;
  activeGroupName: string;
  isActiveGroupReal: boolean;
  options: CanvasBreadcrumbGroupOption[];
  moveDestinations: { groupId: string; name: string }[];
  firstDraftIdByGroupKey: Record<string, string | undefined>;
}

export function getCanvasBreadcrumbGroups({
  groups,
  drafts,
  activeDraftId,
}: {
  groups: readonly DraftGroupLayoutGroup[];
  drafts: readonly DraftGroupLayoutDraft[];
  activeDraftId: string;
}): CanvasBreadcrumbGroups | null {
  const activeDraft = drafts.find((draft) => draft._id === activeDraftId);
  if (activeDraft === undefined) {
    return null;
  }
  const rows = buildDraftGroupLayout({ groups, drafts });
  const activeRow = rows.find((row) => row.drafts.some((draft) => draft._id === activeDraftId));
  const activeGroupKey = activeRow?.key ?? UNGROUPED_DRAFT_GROUP_KEY;
  return {
    activeGroupKey,
    activeGroupName: activeRow?.group?.name ?? "Ungrouped",
    isActiveGroupReal: activeRow?.group != null,
    options: rows.map((row) => ({
      key: row.key,
      name: row.group?.name ?? "Ungrouped",
      draftCount: row.drafts.length,
    })),
    moveDestinations: getDraftGroupMoveDestinations({
      groups: [
        { groupId: UNGROUPED_DRAFT_GROUP_KEY, name: "Ungrouped" },
        ...[...groups]
          .sort((first, second) => first.orderIndex - second.orderIndex)
          .map((group) => ({ groupId: group._id, name: group.name })),
      ],
      currentGroupId: activeGroupKey,
    }),
    firstDraftIdByGroupKey: Object.fromEntries(rows.map((row) => [row.key, row.drafts[0]?._id])),
  };
}

/*
  The picker's actions. Switching to a group opens its first draft and
  frames the whole group; the rest act on the active draft or its group.
*/
export interface CanvasBreadcrumbGroupActions {
  onSwitchGroup: (groupKey: string) => void;
  onShowGroup: () => void;
  onMoveDraft: (toGroupKey: string) => void;
  onRenameGroup: () => void;
  onNewGroup: () => void;
}

export interface CanvasBreadcrumbBarViewProps {
  path: CanvasBreadcrumbStep[];
  /*
    The group segment that leads the path. Left out (no canvas groups data
    yet), the bar shows the block path alone.
  */
  groups?: CanvasBreadcrumbGroups | null;
  groupActions?: CanvasBreadcrumbGroupActions;
  onSelectStep: (blockId: BlockId | null) => void;
  /*
    Arms (or clears, with null) the canvas hover-preview outline.
  */
  onPreviewStep: (blockId: BlockId | null) => void;
  className?: string;
}

const SEGMENT_CLASS_NAME =
  "inline-flex h-7 shrink-0 cursor-pointer items-center rounded-[7px] px-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Chevron() {
  return <ChevronRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/70" />;
}

function KeyCap({ children }: { children: string }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-[6px] border bg-background px-1 font-sans text-xs font-semibold text-foreground">
      {children}
    </kbd>
  );
}

/*
  The keyboard hints on the right. Hidden below a 40rem container so the
  path keeps the room on narrow canvases.
*/
function KeyboardHints() {
  return (
    <div
      className="ml-auto hidden shrink-0 items-center gap-3 text-xs text-muted-foreground @min-[40rem]:flex"
      aria-label="Keyboard shortcuts"
      data-testid="canvas-breadcrumb-hints"
    >
      <span className="inline-flex items-center gap-1">
        <KeyCap>⏎</KeyCap> Child
      </span>
      <span className="inline-flex items-center gap-1">
        <KeyCap>⇧</KeyCap>
        <KeyCap>⏎</KeyCap> Parent
      </span>
      <span className="inline-flex items-center gap-1">
        <KeyCap>←</KeyCap>
        <KeyCap>→</KeyCap> Siblings
      </span>
    </div>
  );
}

/*
  Presentational bar (no store access). Layout-agnostic: it fills its
  parent's width at a fixed 48px height and carries no positioning, so the
  bottom lane that hosts it decides where it sits.

  Narrow containers: below 30rem the steps between the email and the
  selected block's parent fold into a "…" menu; below 40rem the keyboard
  hints hide.
*/
/*
  The first segment: the active draft's group, opening a picker to switch
  groups, show the whole group, move the draft, rename the group or start a
  new one. Below a 30rem container the name folds into a folder icon; the
  picker stays one click away.
*/
function GroupSegment({
  groups,
  actions,
}: {
  groups: CanvasBreadcrumbGroups;
  actions: CanvasBreadcrumbGroupActions;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={`Group: ${groups.activeGroupName}`}
            title={groups.activeGroupName}
            className={cn(
              SEGMENT_CLASS_NAME,
              "min-w-0 gap-1 border border-border text-foreground data-popup-open:bg-muted",
            )}
            data-testid="canvas-breadcrumb-group"
          />
        }
      >
        <FolderIcon aria-hidden className="size-3.5 shrink-0 @min-[30rem]:hidden" />
        <span className="hidden max-w-[18ch] truncate @min-[30rem]:inline">
          {groups.activeGroupName}
        </span>
        <ChevronDownIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" sideOffset={6} className="w-60">
        <DropdownMenuGroup>
          <MenuLabel>Groups</MenuLabel>
          {groups.options.map((option) => (
            <MenuRow
              key={option.key}
              isSelected={option.key === groups.activeGroupKey}
              trailing={getDraftCountLabel(option.draftCount)}
              onClick={() => actions.onSwitchGroup(option.key)}
            >
              {option.name}
            </MenuRow>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <MenuRow icon={<ScanIcon />} onClick={actions.onShowGroup}>
          Show all drafts
        </MenuRow>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            className="min-h-8 gap-2 px-2 py-1.5"
            disabled={groups.moveDestinations.length === 0}
          >
            <FolderInputIcon className="text-muted-foreground" />
            <span className="flex-1">Move to group</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-52">
            {groups.moveDestinations.map((destination) => (
              <MenuRow
                key={destination.groupId}
                onClick={() => actions.onMoveDraft(destination.groupId)}
              >
                {destination.name}
              </MenuRow>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {groups.isActiveGroupReal ? (
          <MenuRow
            icon={<PencilLineIcon />}
            onClick={() => {
              /*
                Deferred past the menu's close and focus return, so the
                group's name input keeps focus once it opens.
              */
              setTimeout(actions.onRenameGroup, 0);
            }}
          >
            Rename group
          </MenuRow>
        ) : null}
        <MenuRow icon={<FolderPlusIcon />} onClick={actions.onNewGroup}>
          New group
        </MenuRow>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function CanvasBreadcrumbBarView({
  path,
  groups,
  groupActions,
  onSelectStep,
  onPreviewStep,
  className,
}: CanvasBreadcrumbBarViewProps) {
  const currentStep = path.at(-1);
  /*
    Foldable steps: everything strictly between the first step (Email) and
    the parent of the current block.
  */
  const foldableSteps = path.length > 3 ? path.slice(1, -2) : [];
  const isFoldable = foldableSteps.length > 0;
  const hasGroupSegment = groups != null && groupActions !== undefined;

  function renderAncestor(step: CanvasBreadcrumbStep, extraClassName?: string) {
    return (
      <button
        type="button"
        className={cn(SEGMENT_CLASS_NAME, extraClassName)}
        onClick={() => {
          onPreviewStep(null);
          onSelectStep(step.blockId);
        }}
        onMouseEnter={() => onPreviewStep(step.blockId)}
        onMouseLeave={() => onPreviewStep(null)}
        onFocus={() => onPreviewStep(step.blockId)}
        onBlur={() => onPreviewStep(null)}
      >
        {step.label}
      </button>
    );
  }

  return (
    <div
      className={cn(
        "@container flex h-12 w-full min-w-0 items-center gap-3 border-t bg-background px-3 text-[13px]",
        className,
      )}
      data-testid="canvas-breadcrumb-bar"
      {...{ [BLOCK_TREE_NAV_SCOPE_ATTRIBUTE]: "" }}
    >
      {currentStep === undefined && !hasGroupSegment ? (
        <p className="min-w-0 truncate text-muted-foreground">Select a block</p>
      ) : (
        <nav aria-label="Selected block path" className="min-w-0">
          <ol className="flex min-w-0 items-center gap-0.5">
            {hasGroupSegment ? (
              <li className="flex min-w-0 shrink-0">
                <GroupSegment groups={groups} actions={groupActions} />
              </li>
            ) : null}
            {path.map((step, index) => {
              const isCurrent = index === path.length - 1;
              const isFolded = foldableSteps.includes(step);
              return (
                <Fragment key={step.blockId ?? "email"}>
                  {(index > 0 || hasGroupSegment) && (
                    <li
                      aria-hidden
                      className={cn("flex", isFolded && "hidden @min-[30rem]:flex")}
                    >
                      <Chevron />
                    </li>
                  )}
                  {/*
                    The fold menu takes the place of the folded steps on
                    narrow containers.
                  */}
                  {isFoldable && index === 1 && (
                    <li aria-hidden className="flex @min-[30rem]:hidden">
                      <Chevron />
                    </li>
                  )}
                  {isFoldable && index === 1 && (
                    <li className="flex @min-[30rem]:hidden">
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <button
                              type="button"
                              aria-label="Show more of the path"
                              className={SEGMENT_CLASS_NAME}
                            />
                          }
                        >
                          <EllipsisIcon className="size-4" aria-hidden />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                          {foldableSteps.map((foldedStep) => (
                            <DropdownMenuItem
                              key={foldedStep.blockId ?? "email"}
                              onClick={() => onSelectStep(foldedStep.blockId)}
                            >
                              {foldedStep.label}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </li>
                  )}
                  <li className={cn("flex min-w-0", isFolded && "hidden @min-[30rem]:flex")}>
                    {isCurrent ? (
                      <span
                        aria-current="location"
                        className={cn(
                          "inline-flex h-7 min-w-0 items-center rounded-[7px] px-2.5 font-semibold",
                          step.level === undefined
                            ? "bg-canvas-selection text-canvas-selection-foreground"
                            : getBlockLevelFillClassName({ level: step.level }),
                        )}
                      >
                        <span className="truncate">{step.label}</span>
                      </span>
                    ) : (
                      renderAncestor(step)
                    )}
                  </li>
                </Fragment>
              );
            })}
          </ol>
        </nav>
      )}
      <KeyboardHints />
    </div>
  );
}

/*
  The canvas breadcrumb bar for the ACTIVE draft: reads the active editor
  store (it renders outside every frame's EditorStoreProvider, so
  useEditorStore resolves to the active instance, the same way the right
  panel's header does). The group segment reaches the canvas through the
  draft-group bridge, since framing and activating drafts are the canvas's.
*/
export function CanvasBreadcrumbBar({ className }: { className?: string }) {
  const doc = useEditorStore((state) => state.doc);
  const selectedBlockId = useEditorStore((state) => state.selectedBlockId);
  const selectBlock = useEditorStore((state) => state.selectBlock);
  const setHoverPreviewBlock = useEditorStore((state) => state.setHoverPreviewBlock);
  const { drafts, draftGroups, activeDocumentId } = useCanvasDrafts();
  const { createGroup, moveDraftToGroup } = useDraftGroupActions();
  const focusGroup = useDraftGroupCanvasBridge((state) => state.focusGroup);
  const activateDraft = useDraftGroupCanvasBridge((state) => state.activateDraft);
  const setRenamingGroupKey = useDraftGroupCanvasBridge((state) => state.setRenamingGroupKey);
  const activeDraft =
    activeDocumentId === null ? undefined : drafts?.find((draft) => draft._id === activeDocumentId);
  const groups =
    activeDraft === undefined || drafts === undefined || draftGroups === undefined
      ? null
      : getCanvasBreadcrumbGroups({
          groups: draftGroups,
          drafts,
          activeDraftId: activeDraft._id,
        });

  const groupActions: CanvasBreadcrumbGroupActions = {
    onSwitchGroup: (groupKey) => {
      const firstDraftId = groups?.firstDraftIdByGroupKey[groupKey];
      if (groupKey !== groups?.activeGroupKey && firstDraftId !== undefined) {
        activateDraft?.(firstDraftId as Id<"documents">);
      }
      focusGroup?.(groupKey);
    },
    onShowGroup: () => {
      if (groups !== null) {
        focusGroup?.(groups.activeGroupKey);
      }
    },
    onMoveDraft: (toGroupKey) => {
      if (activeDraft !== undefined && groups !== null) {
        moveDraftToGroup({ draftId: activeDraft._id, toGroupId: toGroupKey });
      }
    },
    onRenameGroup: () => {
      if (groups !== null && groups.isActiveGroupReal) {
        setRenamingGroupKey(groups.activeGroupKey);
        focusGroup?.(groups.activeGroupKey);
      }
    },
    onNewGroup: createGroup,
  };

  return (
    <CanvasBreadcrumbBarView
      path={withDraftStep({
        path: getCanvasBreadcrumbPath({ doc, selectedBlockId }),
        draftName: activeDraft?.name,
      })}
      groups={groups}
      groupActions={groupActions}
      onSelectStep={selectBlock}
      onPreviewStep={setHoverPreviewBlock}
      className={className}
    />
  );
}
