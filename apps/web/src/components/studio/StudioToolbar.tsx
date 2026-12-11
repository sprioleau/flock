"use client";

import { useRef } from "react";
import { BrandKitPanel } from "./brand-kit/BrandKitPanel";
import { CommentsControl } from "./comments/CommentsControl";
import { useDebugMode, useDebugModeControls } from "@/lib/debug/debug-mode";
import { HistoryPanel } from "./history/HistoryPanel";
import { OpInspector } from "./inspector/OpInspector";
import { LibraryPanel } from "./library/LibraryPanel";
import { ImageGridStudio } from "./image-grid/ImageGridStudio";
import { AgentsButton } from "./agents/AgentsButton";
import { AgentsPanel } from "./agents/AgentsPanel";
import { PresenceFacepile } from "./presence/PresenceFacepile";
import { ThemeMenu } from "./theme/ThemeMenu";
import { ToolbarMoreMenu } from "./toolbar/ToolbarMoreMenu";
import { planToolbarLayout } from "./toolbar/toolbar-layout";
import { UndoRedoGroup } from "./toolbar/UndoRedoGroup";
import { useElementWidth } from "./toolbar/useElementWidth";
import { HtmlEmailImportDialog } from "./HtmlEmailImportDialog";

/*
  Slim canvas toolbar: the `leading` slot (the drafts selector, mounted by
  StudioShell), theme selector, the brand kit panel trigger (right next to
  the theme menu it feeds), and the right-hand action cluster. The
  desktop/mobile viewport toggle, the HTML export, and the test-send dialog
  live on the floating per-frame toolbar (§10.2 frames UX — they are
  per-draft surfaces).

  STANDING PRINCIPLE (owner, item 32 — the header keeps growing): the right
  cluster groups like-with-like, separated by vertical dividers, left to
  right: presence avatars | AGENT surfaces (the comments combo, whose
  review panel dispatches AI fixes, and the one Agents button that opens
  the Agents side panel) | HISTORY (one undo/redo group ending in a quiet History icon
  that opens the replay slider) | More (whatever folded) | debug lenses
  (Version history and the op inspector, only in debug mode).

  Skin rule: icon-only buttons are ghost; outline is for labeled triggers.
*/
export function StudioToolbar({
  leading,
  children,
}: {
  leading?: React.ReactNode;
  children?: React.ReactNode;
}) {
  /*
    Debug mode (?debug=1 or Ctrl/Cmd+Alt+Shift+D) is the only way to the
    developer lenses. The toolbar owns the URL flag and the shortcut.
  */
  useDebugModeControls();
  const isDebugMode = useDebugMode();
  const headerRef = useRef<HTMLElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const layout = planToolbarLayout(useElementWidth(headerRef));
  const isBrandFolded = layout.foldedItems.includes("brand");
  const isPresenceFolded = layout.foldedItems.includes("presence");
  const isHistoryFolded = layout.foldedItems.includes("history");

  return (
    /*
      PRIORITY OVERFLOW, not clipping (toolbar-layout.ts): the header
      measures its own width and lower-priority controls step down, then
      move into the More menu, before anything would run out of room. The
      left group keeps min-w-0 so the draft name is what truncates first.
    */
    <header
      ref={headerRef}
      /*
        Compact is read by the drafts selector (in-data-toolbar-compact), so
        one measurement drives every step-down, including the ones inside
        the leading slot.
      */
      data-toolbar-compact={layout.isCompact || undefined}
      className="flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-background px-3"
    >
      <div className="flex min-w-0 shrink items-center gap-2">
        {leading}
        {/*
          ONE Brand menu (owner, toolbar option A): the theme list, then
          Brand kit, Asset library and Import HTML email. Those three keep
          their dialogs mounted here with their own buttons hidden; the menu
          opens them by name. When Brand folds, the menu stays mounted and
          opens from the More button instead.
        */}
        <ThemeMenu
          isTriggerHidden={isBrandFolded}
          isSuffixShown={layout.isBrandSuffixShown}
          isLabelShown={layout.isBrandLabelShown}
          menuAnchor={moreTriggerRef}
        />
        <BrandKitPanel isTriggerHidden />
        <LibraryPanel isTriggerHidden />
        <ImageGridStudio />
        <HtmlEmailImportDialog isTriggerHidden />
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {/*
          PRESENCE. The facepile sizes itself: whole avatars up to the
          layout's cap and a +N chip for the rest, never a parent clip.

          No account button here: the sidebar's avatar menu (app-shell/
          AccountArea) owns sign-in state, credits, sign out and "Save your
          work", and the sidebar's Emails item is the way back to your
          emails.
        */}
        {!isPresenceFolded && <PresenceFacepile maxVisibleAvatars={layout.maxVisibleAvatars} />}

        <ToolbarGroupDivider />

        {/*
          AGENT surfaces — their own space, separate from the human avatars
          (owner decision): the comments combo (its review panel dispatches
          AI fixes) and the Agents button, which opens the Agents side panel
          (mounted beside it). The button never folds: it carries the
          pending count and is where the agents' cursors hand suggestions in.
        */}
        <CommentsControl />
        <AgentsButton isLabelShown={layout.isAgentsLabelShown} />
        <AgentsPanel />

        <ToolbarGroupDivider />

        {/*
          HISTORY spine: undo and redo share one compact group, with the
          History icon (children slot) quietly at its end. When History
          folds into More its trigger is hidden but stays mounted, because
          the sheet it owns must still open from the More menu.
        */}
        <UndoRedoGroup
          trailing={<div className={isHistoryFolded ? "hidden" : "contents"}>{children}</div>}
        />

        <ToolbarMoreMenu
          foldedItems={layout.foldedItems}
          isAgentsRowShown={layout.isCompact}
          triggerRef={moreTriggerRef}
        />

        {/*
          Debug lenses, never shown to users.
        */}
        {isDebugMode && (
          <>
            <ToolbarGroupDivider />
            <HistoryPanel />
            <OpInspector />
          </>
        )}
      </div>
    </header>
  );
}

/*
  The like-with-like group separator (item 32 standing principle).
*/
function ToolbarGroupDivider() {
  return <div className="h-4 w-px shrink-0 bg-border" aria-hidden />;
}
