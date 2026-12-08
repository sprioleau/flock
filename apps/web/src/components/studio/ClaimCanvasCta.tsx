"use client";

import {
  CloudOffIcon,
  EraserIcon,
  EyeOffIcon,
  MailCheckIcon,
  MoreHorizontalIcon,
  Undo2Icon,
} from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { useFlockAuth } from "@/lib/auth/use-flock-auth";
import { useClearContent } from "./ClearContentAction";
import { CLEAR_CONTENT_UNDO_ACTION } from "./clear-content-client";
import { cn } from "@/lib/utils";
import { RETENTION_LINE, getExpiryWarning } from "@/lib/unclaimed-work";

/*
  "Save your work": the quiet offer to keep what an anonymous visitor made.

  Visitors now land straight in the editor (app/page.tsx), so nobody has been
  asked for an email by the time they are making things. This card is where
  that question lives instead: docked bottom-left of the canvas, to the right
  of the demo brand switcher and the same height (CanvasCornerDock), small
  enough to ignore and present enough to find. Its form opens above it,
  aligned to its left edge.

  The "⋯" menu beside it holds "Start over" (the Blocks panel's clear the
  content, same confirmation and same one-click undo) and "Hide for now".

  One form does both jobs. A new email claims this anonymous canvas; an email
  that already has an account signs in to it, and Better Auth's onLinkAccount
  (convex/auth.ts) moves this browser's work onto that account either way.
  The link brings them back to this exact draft (`returnTo`), not the
  dashboard, because that is where they were.

  Hiding it lasts for this tab only. The header's account button
  (lib/auth/UserButton.tsx) still offers the same thing.
*/
const DISMISSED_KEY = "flock:claim-cta-dismissed";

export function ClaimCanvasCta({ lastEditedAtMs }: { lastEditedAtMs?: number }) {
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
  const [email, setEmail] = useState("");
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

  const { magicLinkRequest, sendMagicLink } = auth;
  const isSending = magicLinkRequest.status === "sending";
  const expiryWarning =
    lastEditedAtMs !== undefined ? getExpiryWarning(lastEditedAtMs, nowMs) : null;

  function handleDismiss() {
    window.sessionStorage.setItem(DISMISSED_KEY, "true");
    setIsDismissed(true);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMagicLink({
      email,
      returnTo: `${window.location.pathname}${window.location.search}`,
    });
  }

  return (
    <div
      ref={anchorRef}
      className="flex h-12 items-center rounded-xl border bg-background/95 shadow-lg backdrop-blur animate-in fade-in-0 slide-in-from-bottom-2 duration-300"
      data-testid="claim-canvas-cta"
    >
      <Popover>
        <PopoverTrigger
          render={
            <button
              type="button"
              className="flex h-full items-center gap-2.5 rounded-l-xl pr-3 pl-2 text-left transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            />
          }
        >
          {/*
            Same 32px tile, same 8px inset as the brand switcher's logo, so
            the two pills' text lines start at the same offset.
          */}
          <span
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-lg border",
              expiryWarning !== null ? "bg-destructive/10" : "bg-amber-400/10",
            )}
            aria-hidden
          >
            <span
              className={cn(
                "size-2 rounded-full",
                expiryWarning !== null ? "bg-destructive" : "bg-amber-400",
              )}
            />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-sm font-medium text-foreground">Save your work</span>
            <span
              className={cn(
                "text-xs",
                expiryWarning !== null ? "text-destructive" : "text-muted-foreground",
              )}
              data-testid="claim-canvas-countdown"
            >
              {expiryWarning ?? RETENTION_LINE}
            </span>
          </span>
        </PopoverTrigger>
        <PopoverContent
          anchor={anchorRef}
          side="top"
          align="start"
          sideOffset={8}
          className="w-80 p-4 shadow-lg"
        >
          {magicLinkRequest.status === "sent" ? (
            <div className="flex gap-3">
              <MailCheckIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div>
                <p className="text-sm font-semibold text-foreground">Check your inbox</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  We sent a link to {magicLinkRequest.email}. Open it and you&rsquo;ll
                  land back on this canvas, saved to your account.
                </p>
              </div>
            </div>
          ) : (
            <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
              <div className="flex gap-3">
                <CloudOffIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div>
                  <p className="text-sm font-semibold text-foreground">Keep this canvas</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    It only lives in this browser, and it&rsquo;s deleted 7 days
                    after your last edit. Enter your email and we&rsquo;ll send a
                    sign-in link. No password.
                  </p>
                </div>
              </div>
              <div className="flex flex-col gap-3 pl-7">
              <Label htmlFor="claim-canvas-email" className="sr-only">
                Email
              </Label>
              <Input
                id="claim-canvas-email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={isSending}
              />
              <Button type="submit" size="sm" disabled={isSending}>
                {isSending ? "Sending…" : "Email me a link"}
              </Button>
              {magicLinkRequest.status === "failed" ? (
                <p role="alert" className="text-sm text-destructive">
                  {magicLinkRequest.message}
                </p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                Already have an account? Use the same email. This canvas joins
                the rest of your work.
              </p>
              </div>
            </form>
          )}
        </PopoverContent>
      </Popover>
      <div className="h-6 w-px bg-border" aria-hidden />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              className="h-full w-10 rounded-l-none rounded-r-xl text-muted-foreground"
              aria-label="More canvas options"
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
            <MenuItemText title="Start over" detail="Same layout, placeholder content" />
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
            <MenuItemText title="Hide this bar" detail="It comes back in a new tab" />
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
