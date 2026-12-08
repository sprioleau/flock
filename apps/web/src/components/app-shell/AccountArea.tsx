"use client";

import {
  ChevronsUpDownIcon,
  CloudUploadIcon,
  CoinsIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
  UserRoundIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { useRef, useState } from "react";
import { AccountPopover } from "@/components/auth/AccountPopover";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SAVE_WORK_TITLE } from "@/lib/auth/magic-link-copy";
import { useSidebar } from "@/components/ui/sidebar";
import { useFlockAuth } from "@/lib/auth/use-flock-auth";
import { useProfile } from "@/lib/profile";
import { cn } from "@/lib/utils";
import { ProfileAvatar } from "./ProfileAvatar";
import { SettingsDialog, type SettingsSection } from "./SettingsDialog";

/*
  The bottom of the sidebar: who you are and everything about your account.

  The row shows the name collaborators see and, under it, either the email
  you signed in with or that this work only lives in this browser. Clicking
  it opens the account menu (Profile, Settings, Theme, Sign out), the pattern
  most work apps use. A guest also gets a plain "Save your work" card above
  it, because that is the one thing they should do next, and an amber dot on
  their avatar (the same mark as the save card in the editor). Both the card
  and the menu open the shared AccountPopover; the menu stays a pure list of
  actions.
*/
export function AccountArea() {
  const auth = useFlockAuth();
  const profile = useProfile();
  const { theme, setTheme } = useTheme();
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [isSaveOpen, setIsSaveOpen] = useState(false);
  const saveAnchorRef = useRef<HTMLDivElement>(null);
  /*
    In a collapsed sidebar only the avatar shows; the guest card waits
    until the sidebar opens again.
  */
  const { state } = useSidebar();
  const isCollapsed = state === "collapsed";

  const isGuest = auth.isEnabled && auth.isUnclaimed;
  const isSignedIn = auth.identity !== null && auth.identity !== undefined && !auth.identity.isAnonymous;
  const subtitle = isSignedIn
    ? auth.identity?.email
    : isGuest
      ? "Not saved yet"
      : "Saved in this browser";

  return (
    <div className="flex flex-col gap-2">
      {isGuest && !isCollapsed && (
        <div ref={saveAnchorRef} className="flex flex-col gap-3 rounded-[1.25rem] border bg-muted/40 p-3">
          <p className="text-xs text-muted-foreground">
            Your work lives in this browser and is deleted 7 days after your last edit. Add an
            email to keep it for good.
          </p>
          <AccountPopover
            open={isSaveOpen}
            onOpenChange={setIsSaveOpen}
            anchor={saveAnchorRef}
            side="right"
            align="end"
            sideOffset={12}
            trigger={{ render: <Button size="lg" />, children: SAVE_WORK_TITLE }}
            form={{
              idPrefix: "account-area",
              sentDescription: "Open it and everything you've made comes with you, on every device.",
            }}
          />
        </div>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            "flex w-full items-center gap-2.5 overflow-hidden rounded-md p-1.5 text-left outline-none transition-[padding] hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 data-[popup-open]:bg-muted",
            isCollapsed && "rounded-full p-0",
          )}
          aria-label="Account menu"
          data-testid="account-menu-trigger"
        >
          <span className="relative shrink-0">
            <ProfileAvatar profile={profile} />
            {isGuest && (
              <span
                className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-amber-400 ring-2 ring-background"
                aria-hidden
              />
            )}
          </span>
          <span className={cn("flex min-w-0 flex-1 flex-col", isCollapsed && "hidden")}>
            <span className="truncate text-sm font-medium">{profile?.name ?? " "}</span>
            <span className="truncate text-xs text-muted-foreground">{subtitle}</span>
          </span>
          <ChevronsUpDownIcon className={cn("size-4 shrink-0 text-muted-foreground", isCollapsed && "hidden")} aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={6} className="w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex items-center gap-2.5 py-2">
              <ProfileAvatar profile={profile} />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium text-foreground">{profile?.name}</span>
                <span className="truncate text-xs font-normal text-muted-foreground">{subtitle}</span>
              </span>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setSettingsSection("profile")}>
              <UserRoundIcon />
              Profile
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setSettingsSection("appearance")}>
              <SettingsIcon />
              Settings
            </DropdownMenuItem>
            {auth.credits !== null && auth.credits !== undefined && (
              <DropdownMenuItem onClick={() => setSettingsSection("credits")}>
                <CoinsIcon />
                Credits
                <span className="ml-auto text-xs text-muted-foreground">
                  {auth.credits.remaining} left today
                </span>
              </DropdownMenuItem>
            )}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ThemeIcon theme={theme} />
                Theme
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={(value) => setTheme(value)}>
                  <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="system">Match my system</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </DropdownMenuGroup>
          {(isSignedIn || isGuest) && <DropdownMenuSeparator />}
          {isSignedIn && (
            /*
              Only for a claimed account: signing out of a guest identity
              would strand its work behind a key nothing can reach again.
            */
            <DropdownMenuItem onClick={() => void auth.signOut()}>
              <LogOutIcon />
              Sign out
            </DropdownMenuItem>
          )}
          {isGuest && (
            <DropdownMenuItem onClick={() => setIsSaveOpen(true)}>
              <CloudUploadIcon />
              {SAVE_WORK_TITLE}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <SettingsDialog
        section={settingsSection}
        onSectionChange={setSettingsSection}
        profile={profile}
      />
    </div>
  );
}

function ThemeIcon({ theme }: { theme: string | undefined }) {
  if (theme === "light") {
    return <SunIcon />;
  }
  if (theme === "dark") {
    return <MoonIcon />;
  }
  return <MonitorIcon />;
}
