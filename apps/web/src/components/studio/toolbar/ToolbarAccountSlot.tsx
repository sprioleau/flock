"use client";

import { UserIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { EMAILS_PATH } from "@/lib/auth/config";
import { useFlockAuth } from "@/lib/auth/use-flock-auth";
import { UserButton } from "@/lib/auth/UserButton";
import { willRenderUserMenu } from "@/lib/auth/user-menu-visibility";

/*
  The toolbar's account slot: the account menu when there is an identity,
  otherwise the way back to your emails (auth off, or identity still
  resolving). Same contract as lib/auth/DashboardLinkFallback, one predicate
  with the two sides taking opposite answers, so exactly one paints.

  The difference is the icon. The fallback showed an envelope and the
  account menu a person, so on every load the first toolbar button changed
  meaning while identity resolved. Here the fallback wears the same person
  icon and skin as an unclaimed account button, so the swap moves nothing
  and changes nothing you can see.
*/
export function ToolbarAccountSlot() {
  const auth = useFlockAuth();

  if (willRenderUserMenu(auth)) {
    return <UserButton />;
  }

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size="sm"
              aria-label="Your emails"
              nativeButton={false}
              render={<Link href={EMAILS_PATH} />}
              data-testid="dashboard-link-fallback"
            />
          }
        >
          <UserIcon />
        </TooltipTrigger>
        <TooltipContent side="bottom">Your emails</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
