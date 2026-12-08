"use client";

import {
  Children,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import {
  DraftGroupHeader,
  type DraftGroupHeaderProps,
} from "./DraftGroupHeader";

/*
  One hue per group, in canvas order, so neighbouring groups never share a
  tint. The region paints the hue at a very low alpha over the canvas, with
  a lighter mix for dark mode, so it reads as a soft area in both themes
  and never competes with the emails inside it.
*/
const DRAFT_GROUP_TINT_HUES = [285, 215, 160, 75, 25, 330] as const;

export function getDraftGroupTintHue(tintIndex: number): number {
  const count = DRAFT_GROUP_TINT_HUES.length;
  return DRAFT_GROUP_TINT_HUES[((tintIndex % count) + count) % count]!;
}

const TINTED_REGION_CLASS_NAME =
  "bg-[oklch(0.62_0.14_var(--draft-group-hue)/0.09)] dark:bg-[oklch(0.72_0.12_var(--draft-group-hue)/0.12)]";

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
      Which tint the region takes (its position among the canvas's groups).
      Null draws no region at all: the quiet treatment for ungrouped drafts.
    */
    tintIndex?: number | null;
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
  tintIndex = null,
  isTitleVisible = true,
  children,
  emptyMessage = "No drafts in this group yet.",
  className,
  style,
  ...props
}: DraftGroupSectionProps) {
  const isEmpty = draftCount === 0 || Children.count(children) === 0;
  const headerId = `draft-group-${groupId}-label`;
  const isTinted = tintIndex !== null;

  return (
    <section
      className={cn(
        /*
          The padding never drops below 24 screen pixels, so the title and
          the selected draft's outline (8px off its email) stay inside the
          tint even when the canvas is zoomed far out.
        */
        "flex min-w-max shrink-0 flex-col gap-5 rounded-[max(2rem,calc(20px/var(--canvas-zoom,1)))] p-[max(2rem,calc(24px/var(--canvas-zoom,1)))]",
        isTinted && TINTED_REGION_CLASS_NAME,
        className,
      )}
      style={
        isTinted
          ? ({ ...style, "--draft-group-hue": getDraftGroupTintHue(tintIndex) } as CSSProperties)
          : style
      }
      aria-labelledby={isTitleVisible ? headerId : undefined}
      aria-label={isTitleVisible ? undefined : name}
      data-draft-group-section
      data-draft-group-id={groupId}
      data-draft-group-tinted={isTinted}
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
