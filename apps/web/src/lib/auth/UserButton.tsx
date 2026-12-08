"use client";

import { CloudUploadIcon, LogOutIcon, MailIcon, UserIcon, UserRoundCheckIcon } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { AccountPopover } from "@/components/auth/AccountPopover";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { formatAllowanceCaption, formatAllowanceTitle } from "./allowance-copy";
import { EMAILS_PATH } from "./config";
import { SAVE_WORK_TITLE } from "./magic-link-copy";
import { useFlockAuth } from "./use-flock-auth";
import { willRenderUserMenu } from "./user-menu-visibility";

/*
  The account control in the canvas header.

  It carries the claim flow, because the claim flow needed somewhere a person
  would actually find it. "Save your work" buried in a settings panel is a
  feature nobody uses; sitting in the chrome next to the collaborator avatars,
  showing an unclaimed state, it is an open loop the user wants to close.

  Four jobs, in the order they matter:
    1. Say whether this work is anchored to anything (anonymous vs claimed).
       A guest's button carries an amber dot, the same mark as the save card.
    2. Offer the one action that changes that. The menu is a pure action
       list; "Save your work" opens the shared AccountPopover next to it
       rather than putting a form inside the menu.
    3. Show what is left of today's AI allowance, since that is the other
       number a person needs and has nowhere else to live.
    4. Lead back to the emails this identity owns. That link used to hang off
       the presence avatar next door, which is a collaborator control, not an
       account one — nobody looked for the way out of the studio there.

  Renders nothing when auth is disabled, so mounting it is unconditional at
  the call site.

  Job 4 is the catch: on a deploy with auth OFF this whole control is absent,
  which took the ONLY way out of the studio with it. `DashboardLinkFallback`
  covers exactly those gaps and is gated on the same predicate, so the two
  are mutually exclusive by construction — see ./user-menu-visibility.ts.
*/
export function UserButton() {
  const auth = useFlockAuth();
  const [isSaveOpen, setIsSaveOpen] = useState(false);
  const anchorRef = useRef<HTMLSpanElement>(null);

  /*
    The one gate, shared with DashboardLinkFallback so the two can never both
    be on screen and never both be off it. See ./user-menu-visibility.ts —
    this early return is half of a pair.
  */
  if (!willRenderUserMenu(auth)) {
    return null;
  }

  const { identity, isUnclaimed, credits, signOut } = auth;
  const label = isUnclaimed ? SAVE_WORK_TITLE : identity.email;

  return (
    <span ref={anchorRef} className="inline-flex">
      <DropdownMenu>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger
              render={
                <DropdownMenuTrigger
                  render={<Button variant="outline" size="sm" aria-label={label} className="relative" />}
                  data-testid="user-button-trigger"
                >
                  {isUnclaimed ? <UserIcon /> : <UserRoundCheckIcon />}
                  {isUnclaimed ? (
                    <span
                      className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-amber-400 ring-2 ring-background"
                      aria-hidden
                    />
                  ) : null}
                </DropdownMenuTrigger>
              }
            />
            <TooltipContent side="bottom">{label}</TooltipContent>
          </Tooltip>
        </TooltipProvider>

        <DropdownMenuContent align="end" sideOffset={6} className="w-72">
          {/*
            DropdownMenuGroup is not optional dressing: DropdownMenuLabel
            renders Base UI's Menu.GroupLabel, which reads its group from
            context and THROWS without one.
          */}
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex flex-col gap-0.5 py-1.5">
              <span className="text-sm font-medium text-foreground">
                {isUnclaimed ? "Not saved yet" : "Signed in"}
              </span>
              <span className="truncate text-xs font-normal text-muted-foreground">
                {isUnclaimed ? "Your work lives in this browser only." : identity.email}
              </span>
            </DropdownMenuLabel>
            {isUnclaimed ? (
              <DropdownMenuItem onClick={() => setIsSaveOpen(true)}>
                <CloudUploadIcon />
                {SAVE_WORK_TITLE}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>

          {/*
            Null means the server could attribute no allowance to this caller
            (convex/authCredits.ts). There is no honest number to print, so
            the section and its separator go.
          */}
          {credits === null ? null : (
            <>
              <DropdownMenuSeparator />
              <div className="flex flex-col gap-0.5 px-1.5 py-1.5">
                <p className="text-sm text-foreground">
                  {credits === undefined ? "Checking your AI allowance…" : formatAllowanceTitle(credits)}
                </p>
                {credits === undefined ? null : (
                  <p className="text-xs text-muted-foreground">{formatAllowanceCaption(credits)}</p>
                )}
              </div>
            </>
          )}

          {/*
            The way OUT of the studio: the editor was a one-way door with no
            link back to the dashboard. A real menu item rendering a Link, so
            it lines up with the rest and the keyboard reaches it.
          */}
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              render={<Link href={EMAILS_PATH} />}
              data-testid="user-button-dashboard-link"
            >
              <MailIcon />
              Your emails
            </DropdownMenuItem>
            {/*
              Sign out is offered only to claimed accounts: signing out of an
              anonymous identity would strand that work behind a key nothing
              can reach again.
            */}
            {!isUnclaimed ? (
              <DropdownMenuItem onClick={() => void signOut()}>
                <LogOutIcon />
                Sign out
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      {isUnclaimed ? (
        <AccountPopover
          open={isSaveOpen}
          onOpenChange={setIsSaveOpen}
          anchor={anchorRef}
          side="bottom"
          align="end"
          form={{
            idPrefix: "user-button",
            sentDescription: "Open it and everything you've made comes with you, on every device.",
          }}
        />
      ) : null}
    </span>
  );
}
