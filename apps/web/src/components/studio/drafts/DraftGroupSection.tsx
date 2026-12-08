"use client";

import { Children, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  DraftGroupHeader,
  type DraftGroupHeaderProps,
} from "./DraftGroupHeader";

/*
  Every group gets the same neutral region (owner review, 2026-12): a
  translucent gray fill and a 1px outline in the same gray, no per-group
  hues. The outline is an inset shadow divided by the canvas zoom so it
  stays one screen pixel at any zoom.
*/
export const DRAFT_GROUP_REGION_CLASS_NAME =
  "bg-neutral-500/[0.08] shadow-[inset_0_0_0_calc(1px/var(--canvas-zoom,1))_rgb(115_115_115/0.28)] dark:bg-neutral-400/[0.08] dark:shadow-[inset_0_0_0_calc(1px/var(--canvas-zoom,1))_rgb(163_163_163/0.24)]";

export type DraftGroupSectionProps = Omit<
  ComponentPropsWithoutRef<"section">,
  "children" | "aria-labelledby"
> &
  Pick<
    DraftGroupHeaderProps,
    | "groupId"
    | "name"
    | "description"
    | "isFocused"
    | "isRenaming"
    | "onRenamingChange"
    | "onFocusGroup"
    | "onRenameGroup"
    | "onDeleteGroup"
    | "onMoveGroup"
    | "isMoveUpDisabled"
    | "isMoveDownDisabled"
  > & {
    draftCount?: number;
    /*
      Whether the group draws its region. Off for ungrouped drafts, which
      sit on the bare canvas.
    */
    isRegion?: boolean;
    /*
      Whether the title row shows. Ungrouped drafts on a canvas with no
      groups need no title: there is nothing to tell them apart from.
    */
    isTitleVisible?: boolean;
    children?: ReactNode;
    emptyMessage?: string;
  };

export function DraftGroupSection({
  groupId,
  name,
  description,
  isFocused,
  isRenaming,
  onRenamingChange,
  onFocusGroup,
  onRenameGroup,
  onDeleteGroup,
  onMoveGroup,
  isMoveUpDisabled,
  isMoveDownDisabled,
  draftCount,
  isRegion = false,
  isTitleVisible = true,
  children,
  emptyMessage = "No drafts in this group yet.",
  className,
  style,
  ...props
}: DraftGroupSectionProps) {
  const isEmpty = draftCount === 0 || Children.count(children) === 0;
  const headerId = `draft-group-${groupId}-label`;

  return (
    <section
      className={cn(
        /*
          The padding never drops below 24 screen pixels, so the title and
          the selected draft's outline (8px off its email) stay inside the
          tint even when the canvas is zoomed far out.
        */
        "flex min-w-max shrink-0 flex-col gap-5 rounded-[max(2rem,calc(20px/var(--canvas-zoom,1)))] p-[max(2rem,calc(24px/var(--canvas-zoom,1)))]",
        isRegion && DRAFT_GROUP_REGION_CLASS_NAME,
        className,
      )}
      style={style}
      aria-labelledby={isTitleVisible ? headerId : undefined}
      aria-label={isTitleVisible ? undefined : name}
      data-draft-group-section
      data-draft-group-id={groupId}
      data-draft-group-region={isRegion}
      {...props}
    >
      {isTitleVisible ? (
        <DraftGroupHeader
          groupId={groupId}
          name={name}
          description={description}
          draftCount={draftCount}
          isFocused={isFocused}
          isRenaming={isRenaming}
          onRenamingChange={onRenamingChange}
          onFocusGroup={onFocusGroup}
          onRenameGroup={onRenameGroup}
          onDeleteGroup={onDeleteGroup}
          onMoveGroup={onMoveGroup}
          isMoveUpDisabled={isMoveUpDisabled}
          isMoveDownDisabled={isMoveDownDisabled}
          /*
            Group titles are UI, not email content: CSS zoom divided by the
            scene's --canvas-zoom keeps them at their 14px role at every
            canvas zoom.
          */
          style={{ zoom: "calc(1 / var(--canvas-zoom, 1))" }}
          /*
            The title row is 32px tall for its hover menu button, which
            leaves 6px of air above the 20px name. Pull the row up by that
            much so the name sits at the same inset as the sides and the
            bottom.
          */
          className="-mt-1.5"
        />
      ) : null}
      <div
        className="flex min-h-32 w-max min-w-full flex-row items-start gap-16"
        role="list"
        aria-label={`${name} drafts`}
        data-draft-group-drafts
      >
        {isEmpty ? (
          <div role="listitem">
            <p
              className="flex min-h-24 min-w-64 items-center justify-center rounded-xl border border-dashed border-foreground/15 px-4 text-sm text-muted-foreground"
              role="status"
              data-testid="draft-group-empty"
            >
              {emptyMessage}
            </p>
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  );
}
