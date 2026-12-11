"use client";

import {
  ChevronsUpDownIcon,
  BookmarkIcon,
  CoinsIcon,
  LogInIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
  UserRoundIcon,
} from "lucide-react";
import Link from "next/link";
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
import { formatAllowanceMenuDetail } from "@/lib/auth/allowance-copy";
import { LOGIN_PATH } from "@/lib/auth/config";
import {
  GUEST_RETENTION_NOTE,
  SAVE_WORK_MENU_DETAIL,
  SAVE_WORK_RETURNING,
  SAVE_WORK_TITLE,
} from "@/lib/auth/magic-link-copy";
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
  it opens the account menu (Profile, Settings, Credits with today's
  count and reset time, Theme, Sign out), the pattern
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
  /*
    Auth is on and the server answered "nobody": no guest identity yet and no
    account. The one useful thing to offer is the sign-in page.
  */
  const isSignedOut = auth.isEnabled && auth.identity === null;
  const creditsDetail =
    auth.credits !== null && auth.credits !== undefined ? formatAllowanceMenuDetail(auth.credits) : null;
  const subtitle = isSignedIn
    ? auth.identity?.email
    : isGuest
      ? "Not saved yet"
      : isSignedOut
        ? "Not signed in"
        : "Saved in this browser";

  return (
    <div className="flex flex-col gap-2">
      {isGuest && !isCollapsed && (
        <div ref={saveAnchorRef} className="flex flex-col gap-3 rounded-[1.25rem] border bg-muted/40 p-3">
          <p className="text-xs text-muted-foreground">
            {GUEST_RETENTION_NOTE} Add your email to keep it.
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
              helper: SAVE_WORK_RETURNING,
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
          {isGuest && (
            /*
              The one thing a guest should do next leads the menu, above
              Profile and Settings, so it is the first thing under the avatar.
              It is also how someone with an account signs in: the same email
              link does both, so there is one item, not two.
            */
            <>
              <DropdownMenuGroup>
                <DropdownMenuItem
                  /*
                    The save popover hangs off the guest card, which a
                    collapsed sidebar (the editor's default) does not render,
                    so there the same form opens in Settings instead. Before,
                    this item did nothing at all in the editor.
                  */
                  onClick={() => (isCollapsed ? setSettingsSection("account") : setIsSaveOpen(true))}
                  className="items-start py-2 text-primary focus:text-primary"
                  data-testid="account-menu-save-work"
                >
                  <BookmarkIcon className="mt-0.5 text-primary" />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium">{SAVE_WORK_TITLE}</span>
                    <span className="text-xs text-muted-foreground">{SAVE_WORK_MENU_DETAIL}</span>
                  </span>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setSettingsSection("profile")}>
              <UserRoundIcon />
              Profile
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setSettingsSection("appearance")}>
              <SettingsIcon />
              Settings
            </DropdownMenuItem>
            {(auth.isEnabled || (auth.credits !== null && auth.credits !== undefined)) && (
              <DropdownMenuItem onClick={() => setSettingsSection("credits")} data-testid="account-menu-credits">
                <CoinsIcon />
                Credits
                {/*
                  The reset time sits under the count: it used to live only
                  in the studio header's account menu, which is gone.
                */}
                <span className="ml-auto flex flex-col items-end text-xs leading-tight text-muted-foreground">
                  <span>{creditsDetail?.remaining}</span>
                  <span className="text-[11px]">{creditsDetail?.resets}</span>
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
          {(isSignedIn || isSignedOut) && <DropdownMenuSeparator />}
          {isSignedOut && (
            <DropdownMenuItem render={<Link href={LOGIN_PATH} />} data-testid="account-menu-sign-in">
              <LogInIcon />
              Sign in
            </DropdownMenuItem>
          )}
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
