"use client";

import { ArrowRightIcon, CloudOffIcon, MailCheckIcon, XIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useFlockAuth } from "@/lib/auth/use-flock-auth";

/*
  "Claim this canvas": the quiet offer to keep what an anonymous visitor made.

  Visitors now land straight in the editor (app/page.tsx), so nobody has been
  asked for an email by the time they are making things. This card is where
  that question lives instead: docked bottom-right of the canvas, just above
  the zoom controls, small enough to ignore and present enough to find.

  One form does both jobs. A new email claims this anonymous canvas; an email
  that already has an account signs in to it, and Better Auth's onLinkAccount
  (convex/auth.ts) moves this browser's work onto that account either way.
  The link brings them back to this exact draft (`returnTo`), not the
  dashboard, because that is where they were.

  Dismissing hides it for this tab only. The header's "Save your work" button
  (lib/auth/UserButton.tsx) still offers the same thing.
*/
const DISMISSED_KEY = "flock:claim-cta-dismissed";

export function ClaimCanvasCta() {
  const auth = useFlockAuth();
  const [email, setEmail] = useState("");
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

  const { magicLinkRequest, sendMagicLink } = auth;
  const isSending = magicLinkRequest.status === "sending";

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
      className="absolute right-4 bottom-[4.5rem] z-30 flex items-center gap-1 rounded-xl border bg-background/95 p-1 pl-1 shadow-lg backdrop-blur animate-in fade-in-0 slide-in-from-bottom-2 duration-300"
      data-testid="claim-canvas-cta"
    >
      <Popover>
        <PopoverTrigger
          render={
            <button
              type="button"
              className="group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            />
          }
        >
          <span className="relative flex size-2" aria-hidden>
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-amber-400/60 [animation-duration:2.5s]" />
            <span className="relative inline-flex size-2 rounded-full bg-amber-400" />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-sm font-medium text-foreground">Claim this canvas</span>
            <span className="text-xs text-muted-foreground">Log in to save your drafts</span>
          </span>
          <ArrowRightIcon
            className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        </PopoverTrigger>
        <PopoverContent side="top" align="end" sideOffset={10} className="w-80 p-4 shadow-lg">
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
                    It only lives in this browser right now. Enter your email and
                    we&rsquo;ll send a sign-in link. No password.
                  </p>
                </div>
              </div>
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
            </form>
          )}
        </PopoverContent>
      </Popover>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground"
        aria-label="Dismiss"
        onClick={handleDismiss}
      >
        <XIcon />
      </Button>
    </div>
  );
}
