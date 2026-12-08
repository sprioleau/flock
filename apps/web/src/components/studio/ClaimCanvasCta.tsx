"use client";

import { EraserIcon, EyeOffIcon, MoreHorizontalIcon, Undo2Icon } from "lucide-react";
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
import { toast } from "@/components/ui/toast";
import { SAVE_WORK_SUBTITLE, SAVE_WORK_TITLE } from "@/lib/auth/magic-link-copy";
import { useFlockAuth } from "@/lib/auth/use-flock-auth";
import { useClearContent } from "./ClearContentAction";
import { CLEAR_CONTENT_BLURB, CLEAR_CONTENT_UNDO_ACTION } from "./clear-content-client";

/*
  The save card: the quiet offer to keep what an anonymous visitor made.

  Visitors now land straight in the editor (app/page.tsx), so nobody has been
  asked for an email by the time they are making things. This card is where
  that question lives instead: docked bottom-left of the canvas, to the right
  of the demo brand switcher and the same height (CanvasCornerDock), small
  enough to ignore and present enough to find. Its form opens above it,
  aligned to its left edge.

  The "⋯" menu beside it holds "Start over" (the Blocks panel's clear the
  content, same confirmation and same one-click undo) and "Hide the save card".

  The form is the shared MagicLinkForm in the shared AccountPopover, so it
  reads "Save your work" here, in the account menus and on the login card.
  One form does both jobs. A new email claims this anonymous canvas; an email
  that already has an account signs in to it, and Better Auth's onLinkAccount
  (convex/auth.ts) moves this browser's work onto that account either way.
  The link brings them back to this exact draft (`returnTo`), not the
  dashboard, because that is where they were.

  Hiding it lasts for this tab only. The header's account button
  (lib/auth/UserButton.tsx) still offers the same thing.
*/
const DISMISSED_KEY = "flock:claim-cta-dismissed";

export function ClaimCanvasCta() {
  const auth = useFlockAuth();
  const clear = useClearContent({
    onOutcome: ({ isCleared, message }) => {
      if (isCleared) {
        toast.success(message, { description: "Changed your mind? Put it back from the ⋯ menu." });
        return;
      }
      toast.info(message);
    },
  });
  const anchorRef = useRef<HTMLDivElement>(null);
  /*
    Read lazily: there is no sessionStorage on the server, but the card never
    renders there anyway (the identity query has not answered on first
    paint), so the server value cannot cause a hydration mismatch.
  */
  const [isDismissed, setIsDismissed] = useState(
    () => typeof window !== "undefined" && window.sessionStorage.getItem(DISMISSED_KEY) === "true",
  );

  if (!auth.isUnclaimed || isDismissed) {
    return null;
  }

  function handleDismiss() {
    window.sessionStorage.setItem(DISMISSED_KEY, "true");
    setIsDismissed(true);
  }

  return (
    <div
      ref={anchorRef}
      className="flex h-12 items-center rounded-xl border bg-background/95 shadow-lg backdrop-blur animate-in fade-in-0 slide-in-from-bottom-2 duration-300"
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
              className="flex h-full items-center gap-2.5 rounded-l-xl pr-3 pl-2 text-left transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            />
          ),
          children: (
            <>
              <span
                className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-amber-400/10"
                aria-hidden
              >
                <span className="size-2 rounded-full bg-amber-400" />
              </span>
              <span className="flex flex-col leading-tight">
                <span className="text-sm font-medium text-foreground">{SAVE_WORK_TITLE}</span>
                <span className="text-xs text-muted-foreground">{SAVE_WORK_SUBTITLE}</span>
              </span>
            </>
          ),
        }}
        form={{
          idPrefix: "claim-canvas",
          returnTo: currentReturnTo(),
          helper:
            "This email only lives in this browser right now. Already have an account? Use the same email and it joins the rest of your work.",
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
            disabled={!clear.isDocumentReady}
            onClick={clear.requestClear}
          >
            <EraserIcon />
            <MenuItemText title="Start over" detail={CLEAR_CONTENT_BLURB} />
          </DropdownMenuItem>
          {clear.hasUndo ? (
            <DropdownMenuItem
              className="items-start py-2 [&_svg]:mt-0.5"
              disabled={clear.isRevertPending}
              onClick={() => void clear.undoClear()}
            >
              <Undo2Icon />
              <MenuItemText title={CLEAR_CONTENT_UNDO_ACTION} detail="Undo the last start over" />
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem className="items-start py-2 [&_svg]:mt-0.5" onClick={handleDismiss}>
            <EyeOffIcon />
            <MenuItemText title="Hide the save card" detail="It comes back in a new tab" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {clear.confirmDialog}
    </div>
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
