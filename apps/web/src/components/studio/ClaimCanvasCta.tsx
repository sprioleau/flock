"use client";

import { EraserIcon, EyeOffIcon, MoreHorizontalIcon } from "lucide-react";
import { useRef, useState } from "react";
import { AccountPopover } from "@/components/auth/AccountPopover";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SAVE_WORK_TITLE } from "@/lib/auth/magic-link-copy";
import { useFlockAuth } from "@/lib/auth/use-flock-auth";
import { CanvasPill, CanvasPillText, CanvasPillTile } from "./canvas-pill/CanvasPill";
import { useEditorStore } from "@/lib/editor-store";
import { CLEAR_CONTENT_BLURB } from "./clear-content-client";
import { useClearDraftContent } from "./use-clear-draft-content";
import { cn } from "@/lib/utils";
import { RETENTION_LINE, getExpiryWarning } from "@/lib/unclaimed-work";

/*
  The save card: the quiet offer to keep what an anonymous visitor made.

  Visitors now land straight in the editor (app/page.tsx), so nobody has been
  asked for an email by the time they are making things. This card is where
  that question lives instead: docked bottom-left of the canvas, to the right
  of the demo brand switcher on the same CanvasPill (CanvasCornerDock), small
  enough to ignore and present enough to find. Its form opens above it,
  aligned to its left edge. When the canvas is narrow it collapses to its
  status tile; the title stays as the button's accessible name.

  The "⋯" menu beside it holds "Start over" (Clear content from a draft's
  action menu, run on the active draft, with the same Undo toast) and "Hide
  the save card".

  The form is the shared MagicLinkForm in the shared AccountPopover, so it
  reads "Save your work" here, in the account menus and on the login card.
  One form does both jobs. A new email claims this anonymous canvas; an email
  that already has an account signs in to it, and Better Auth's onLinkAccount
  (convex/auth.ts) moves this browser's work onto that account either way.
  The link brings them back to this exact draft (`returnTo`), not the
  dashboard, because that is where they were.

  Hiding it lasts for this tab only. The sidebar's account menu
  (components/app-shell/AccountArea.tsx) still offers the same thing.
*/
const DISMISSED_KEY = "flock:claim-cta-dismissed";

export function ClaimCanvasCta({ lastEditedAtMs }: { lastEditedAtMs?: number }) {
  const auth = useFlockAuth();
  const clearDraftContent = useClearDraftContent();
  const activeDocumentId = useEditorStore((state) => state.documentId);
  const isDocumentReady = useEditorStore((state) => state.isDocumentReady);
  const anchorRef = useRef<HTMLDivElement>(null);
  /*
    Read lazily: there is no sessionStorage on the server, but the card never
    renders there anyway (the identity query has not answered on first
    paint), so the server value cannot cause a hydration mismatch.
  */
  const [isDismissed, setIsDismissed] = useState(
    () => typeof window !== "undefined" && window.sessionStorage.getItem(DISMISSED_KEY) === "true",
  );

  /*
    Read once per mount: the countdown moves in days, not seconds.
  */
  const [nowMs] = useState(() => Date.now());

  if (!auth.isUnclaimed || isDismissed) {
    return null;
  }

  const expiryWarning =
    lastEditedAtMs !== undefined ? getExpiryWarning(lastEditedAtMs, nowMs) : null;

  function handleDismiss() {
    window.sessionStorage.setItem(DISMISSED_KEY, "true");
    setIsDismissed(true);
  }

  return (
    <CanvasPill
      ref={anchorRef}
      className="animate-in fade-in-0 slide-in-from-bottom-2 duration-300"
      data-testid="claim-canvas-cta"
    >
      <AccountPopover
        anchor={anchorRef}
        side="top"
        align="start"
        trigger={{
          render: (
            <button
              type="button"
              className="flex h-full items-center gap-2.5 rounded-l-xl pr-3 pl-2 text-left transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none @max-[52rem]/dock:pr-2"
              title={SAVE_WORK_TITLE}
            />
          ),
          children: (
            <>
              {/*
                The warning token is the studio's one "not saved yet" colour,
                turning destructive in the last days before the work expires.
              */}
              <CanvasPillTile
                className={expiryWarning !== null ? "bg-destructive/10" : "bg-warning/10"}
              >
                <span
                  className={cn(
                    "size-2 rounded-full",
                    expiryWarning !== null ? "bg-destructive" : "bg-warning",
                  )}
                />
              </CanvasPillTile>
              <CanvasPillText
                className="@max-[52rem]/dock:sr-only"
                title={SAVE_WORK_TITLE}
                detail={
                  <span
                    className={expiryWarning !== null ? "text-destructive" : undefined}
                    data-testid="claim-canvas-countdown"
                  >
                    {expiryWarning ?? RETENTION_LINE}
                  </span>
                }
              />
            </>
          ),
        }}
        form={{
          idPrefix: "claim-canvas",
          returnTo: currentReturnTo(),
          helper:
            "This email only lives in this browser and is deleted 7 days after your last edit. Already have an account? Use the same email and it joins the rest of your work.",
          sentDescription: "Open it and you'll land back here, saved to your account.",
        }}
      />
      <div className="h-6 w-px bg-border" aria-hidden />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              className="h-full w-10 rounded-l-none rounded-r-xl text-muted-foreground"
              aria-label="More options for this email"
            />
          }
        >
          <MoreHorizontalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          anchor={anchorRef}
          side="top"
          align="start"
          sideOffset={8}
          className="w-(--anchor-width) min-w-60"
        >
          <DropdownMenuItem
            className="items-start py-2 [&_svg]:mt-0.5"
            disabled={!isDocumentReady || activeDocumentId === null}
            onClick={() => {
              if (activeDocumentId !== null) {
                void clearDraftContent({ documentId: activeDocumentId });
              }
            }}
          >
            <EraserIcon />
            <MenuItemText title="Start over" detail={CLEAR_CONTENT_BLURB} />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="items-start py-2 [&_svg]:mt-0.5" onClick={handleDismiss}>
            <EyeOffIcon />
            <MenuItemText title="Hide the save card" detail="It comes back in a new tab" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </CanvasPill>
  );
}

function MenuItemText({ title, detail }: { title: string; detail: string }) {
  return (
    <span className="flex flex-col gap-0.5 leading-tight">
      <span>{title}</span>
      <span className="text-xs text-muted-foreground">{detail}</span>
    </span>
  );
}

/*
  The link brings the visitor back to this exact email, not the dashboard.
  Read at render: the card never renders on the server (see isDismissed).
*/
function currentReturnTo(): string | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  return `${window.location.pathname}${window.location.search}`;
}
