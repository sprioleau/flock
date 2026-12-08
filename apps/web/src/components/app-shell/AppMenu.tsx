"use client";

import { ChevronDownIcon, HouseIcon, MailIcon, PaletteIcon, WorkflowIcon } from "lucide-react";
import Link from "next/link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Logo } from "@/components/ui/logo";
import { BRAND_PATH, DASHBOARD_PATH, EMAILS_PATH, FLOWS_PATH } from "@/lib/auth/config";
import { cn } from "@/lib/utils";

const DESTINATIONS = [
  { label: "Home", href: DASHBOARD_PATH, icon: HouseIcon },
  { label: "Emails", href: EMAILS_PATH, icon: MailIcon },
  { label: "Flows", href: FLOWS_PATH, icon: WorkflowIcon },
  { label: "Brand", href: BRAND_PATH, icon: PaletteIcon },
] as const;

/*
  The way out of the full-screen editor and of a flow: the Flock logo in the
  top left opens the same places the sidebar lists.
*/
export function AppMenu({ className }: { className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Go to"
        data-testid="app-menu-trigger"
        className={cn(
          "flex h-8 shrink-0 items-center gap-1 rounded-lg border bg-background px-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 data-[popup-open]:bg-muted",
          className,
        )}
      >
        <Logo variant="logomark" className="size-5" isDecorative />
        <ChevronDownIcon className="size-3.5 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="w-44">
        <DropdownMenuGroup>
          {DESTINATIONS.map(({ label, href, icon: Icon }) => (
            <DropdownMenuItem key={href} render={<Link href={href} />}>
              <Icon />
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
