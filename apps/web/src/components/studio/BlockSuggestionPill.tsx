"use client";

import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { CheckIcon, MessageSquarePlusIcon, Undo2Icon } from "lucide-react";
import type { BlockId } from "@flock/email-sdk";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { useEditorStore } from "@/lib/editor-store";
import {
  useAnchoredBlockSuggestion,
  useBlockSuggestionSurfaceStore,
  type BlockSuggestionAnchor,
} from "@/lib/suggestions/suggestion-surface-store";
import { handOffPromptToComposer } from "./chat/composer-handoff";
import {
  SuggestionActionButton,
  SuggestionDismissButton,
  SuggestionMark,
} from "./chat/SuggestionAction";

/*
  The suggestion, where the user is actually looking.

  The chat card was correct and invisible: it rendered at the bottom of the
  chat panel, ~1400px from the block being edited, and not at all when the
  panel was collapsed. This pill puts the SAME suggestion — same controller,
  same pre-validated ops — under the block that produced it, at the moment
  the change lands. The card stays exactly as it was; both surfaces show the
  one live suggestion and either can act on it.

  ONE PRIMARY ACTION: the DEFAULT rung, which is the smallest-scope rung and
  never the confirm-gated whole-email re-theme (shortcuts.ts picks it, this
  component does not choose). Its button carries a short label ("Apply to 1
  more") and the full scope ("The other text block in this section") sits in
  the detail line. "Ask in chat" is the secondary action. After Apply the
  card stays on the block as "Applied" with a Revert button until the
  controller clears it. The rest of the escalation ladder and the re-theme
  confirm stay in the chat card.

  PLACEMENT — a card beside the block (right, then left), so it never covers
  the next block in the email. Only when neither side has room does it fall
  back above the block, clear of its selection header (below would cover
  the next block). It is a portalled popover anchored to the block's
  shell, positioned and flipped inside the canvas area, at z-40: above
  canvas chrome and agent cursors, below dialogs and sheets. When the block
  scrolls out of view the card hides with it.

  CLICKS — every handler stops propagation before doing anything. React
  events bubble through the portal to the shell, which turns a click into
  "select" and a click on an ALREADY-selected text or button block into
  "open the inline editor"; without the guard, clicking Apply would also
  start editing the button's label.
*/
export interface BlockSuggestionPillProps {
  blockId: BlockId;
}

export function BlockSuggestionPill({ blockId }: BlockSuggestionPillProps) {
  /*
    This frame's document and viewport — BlockShell renders inside the draft
    frame's EditorStoreProvider, so both are that FRAME's, not the app's.
  */
  const documentId = useEditorStore((state) => state.documentId);
  const isMobilePreview = useEditorStore((state) => state.viewport === "mobile");
  const anchor = useAnchoredBlockSuggestion({ blockId, documentId, isMobilePreview });
  const hideAnchoredSuggestion = useBlockSuggestionSurfaceStore(
    (state) => state.hideAnchoredSuggestion,
  );
  const registerMountedPill = useBlockSuggestionSurfaceStore((state) => state.registerMountedPill);
  /*
    The block's shell is the positioning anchor: this component renders
    inside it, so a zero-size marker's parent is the shell.
  */
  const [shellElement, setShellElement] = useState<HTMLElement | null>(null);
  const markerRef = useCallback((node: HTMLSpanElement | null) => {
    setShellElement(node?.parentElement ?? null);
  }, []);

  /*
    Tell the keyboard path this suggestion is visible even with the chat
    panel collapsed (shortcuts.ts, getIsSuggestionReachable). Reported from
    the real mount rather than inferred, so it can never claim ⌥A for a pill
    that is not on screen.
  */
  const isVisible = anchor !== null && anchor.applied === null;
  useEffect(() => {
    if (!isVisible) {
      return;
    }
    return registerMountedPill();
  }, [isVisible, registerMountedPill]);

  if (anchor === null) {
    return null;
  }

  const collisionBoundary =
    shellElement?.closest<HTMLElement>('[data-testid="draft-frames-canvas"]') ?? undefined;

  return (
    <>
      <span ref={markerRef} hidden />
      {shellElement !== null && (
        <Popover open modal={false}>
          <PopoverContent
            anchor={shellElement}
            side="right"
            align="start"
            sideOffset={getSideOffset}
            collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "start" }}
            collisionBoundary={collisionBoundary}
            collisionPadding={12}
            positionerClassName="z-40 data-[anchor-hidden]:invisible"
            initialFocus={false}
            finalFocus={false}
            aria-label="Suggestion"
            className="w-80 p-4"
            onClick={stopOnly}
            onDoubleClick={stopOnly}
            onMouseDown={stopOnly}
            data-testid={`block-suggestion-${blockId}`}
          >
            <BlockSuggestionCardBody anchor={anchor} onHide={hideAnchoredSuggestion} />
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}

/*
  Beside the block a small gap is enough. Above or below it the card has to
  clear the selection chrome (the name tag sits above the block and the
  action toolbar below it, each about 36px with its gap) so the block's own
  tools stay usable.
*/
function getSideOffset({ side }: { side: string }): number {
  return side === "top" || side === "bottom" ? 44 : 16;
}

/*
  Swallow the click before acting (see CLICKS above).
*/
function stopThen(action: () => void) {
  return (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
    action();
  };
}

function stopOnly(event: MouseEvent) {
  event.stopPropagation();
}

/*
  The card's content, offer or applied. A plain function of the anchor so
  its copy and wiring can be checked without a DOM.
*/
export function BlockSuggestionCardBody({
  anchor,
  onHide,
}: {
  anchor: BlockSuggestionAnchor;
  onHide: () => void;
}) {
  const { applied } = anchor;
  if (applied !== null) {
    return (
      <div className="flex flex-col gap-2" data-testid="block-suggestion-applied">
        <div className="flex items-center gap-3">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
            <CheckIcon className="size-3.5" aria-hidden />
          </span>
          <div className="flex min-w-0 flex-1 flex-col">
            <p className="text-sm font-medium">Applied</p>
            <p className="truncate text-xs text-muted-foreground">{applied.rungLabel}</p>
          </div>
          <SuggestionActionButton
            onClick={stopThen(anchor.revertApplied)}
            data-testid="block-suggestion-revert"
          >
            <Undo2Icon />
            Revert
          </SuggestionActionButton>
        </div>
        {applied.revertErrorMessage !== null && (
          <p className="text-xs text-destructive">{applied.revertErrorMessage}</p>
        )}
      </div>
    );
  }
  return (
    <div className="flex gap-3">
      <SuggestionMark className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-start gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="text-sm leading-5 font-medium" data-testid="block-suggestion-title">
              {anchor.title}
            </p>
            <p className="text-xs text-muted-foreground" data-testid="block-suggestion-scope">
              {anchor.defaultRungLabel}
            </p>
          </div>
          {/*
            "Hide", not "Dismiss": this only takes the card off the canvas
            for this one suggestion. Dismissing the PATTERN for the document
            is the chat card's × and stays there — a reflexive click on
            something that just appeared under the cursor must not silence a
            whole class of suggestion for ever.
          */}
          <SuggestionDismissButton
            label="Hide this suggestion"
            tooltip="Hide this suggestion"
            onClick={stopThen(onHide)}
            testId="block-suggestion-hide"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SuggestionActionButton
            isPrimary
            title={anchor.defaultRungLabel}
            onClick={stopThen(anchor.applyDefaultRung)}
            data-testid="block-suggestion-apply"
          >
            {anchor.defaultRungShortLabel}
          </SuggestionActionButton>
          <SuggestionActionButton
            onClick={stopThen(() => handOffPromptToComposer(buildAskInChatPrompt(anchor)))}
            data-testid="block-suggestion-ask-in-chat"
          >
            <MessageSquarePlusIcon />
            Ask in chat
          </SuggestionActionButton>
        </div>
      </div>
    </div>
  );
}

/*
  What "Ask in chat" puts in the composer: the offer in the user's words,
  ready to edit, never auto-sent.
*/
export function buildAskInChatPrompt(anchor: Pick<BlockSuggestionAnchor, "defaultRungLabel">): string {
  const scope = anchor.defaultRungLabel.replace(/…$/, "");
  return `Apply the change I just made to ${scope.charAt(0).toLowerCase()}${scope.slice(1)}.`;
}
