"use client";

import { Fragment } from "react";
import { ChevronRightIcon, EllipsisIcon } from "lucide-react";
import { ROOT_BLOCK_ID, type BlockId, type EmailDocument } from "@flock/email-sdk";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getBlockPathLabel } from "@/lib/block-display-label";
import { useEditorStore } from "@/lib/editor-store";
import { getAncestorIds } from "@/lib/get-ancestor-ids";
import { cn } from "@/lib/utils";
import { BLOCK_TREE_NAV_SCOPE_ATTRIBUTE } from "../shortcuts/use-block-tree-keyboard";

/*
  One step of the selected block's path. blockId null is the email itself
  (selecting it clears the block selection, which is how the studio shows
  the email's global styles).
*/
export interface CanvasBreadcrumbStep {
  blockId: BlockId | null;
  label: string;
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
    .map((block) => ({ blockId: block.id, label: getBlockPathLabel({ block, doc }) }));
  return [
    { blockId: null, label: root === undefined ? "Email" : getBlockPathLabel({ block: root, doc }) },
    ...blockSteps,
  ];
}

export interface CanvasBreadcrumbBarViewProps {
  path: CanvasBreadcrumbStep[];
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
export function CanvasBreadcrumbBarView({
  path,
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
      {currentStep === undefined ? (
        <p className="min-w-0 truncate text-muted-foreground">Select a block</p>
      ) : (
        <nav aria-label="Selected block path" className="min-w-0">
          <ol className="flex min-w-0 items-center gap-0.5">
            {path.map((step, index) => {
              const isCurrent = index === path.length - 1;
              const isFolded = foldableSteps.includes(step);
              return (
                <Fragment key={step.blockId ?? "email"}>
                  {index > 0 && (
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
                        className="inline-flex h-7 min-w-0 items-center rounded-[7px] bg-canvas-selection px-2.5 font-semibold text-canvas-selection-foreground"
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
  panel's header does).
*/
export function CanvasBreadcrumbBar({ className }: { className?: string }) {
  const doc = useEditorStore((state) => state.doc);
  const selectedBlockId = useEditorStore((state) => state.selectedBlockId);
  const selectBlock = useEditorStore((state) => state.selectBlock);
  const setHoverPreviewBlock = useEditorStore((state) => state.setHoverPreviewBlock);
  return (
    <CanvasBreadcrumbBarView
      path={getCanvasBreadcrumbPath({ doc, selectedBlockId })}
      onSelectStep={selectBlock}
      onPreviewStep={setHoverPreviewBlock}
      className={className}
    />
  );
}
