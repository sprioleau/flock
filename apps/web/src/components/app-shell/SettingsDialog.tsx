"use client";

import { CoinsIcon, PaletteIcon, UserRoundIcon, KeyRoundIcon, type LucideIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MagicLinkForm } from "@/components/auth/MagicLinkForm";
import { formatAllowanceCaption, formatAllowanceTitle } from "@/lib/auth/allowance-copy";
import { SAVE_WORK_TITLE } from "@/lib/auth/magic-link-copy";
import { useFlockAuth } from "@/lib/auth/use-flock-auth";
import { initialsFor } from "@/lib/initials";
import { saveDisplayName, type Profile } from "@/lib/profile";
import { cn } from "@/lib/utils";
import { rowStateClassName } from "./nav-styles";
import { ProfileAvatar } from "./ProfileAvatar";

export type SettingsSection = "profile" | "appearance" | "credits" | "account";

const SECTIONS: readonly { id: SettingsSection; label: string; icon: LucideIcon }[] = [
  { id: "profile", label: "Profile", icon: UserRoundIcon },
  { id: "appearance", label: "Appearance", icon: PaletteIcon },
  { id: "credits", label: "Credits", icon: CoinsIcon },
  { id: "account", label: "Account", icon: KeyRoundIcon },
];

/*
  One Settings window with its sections down the left. The account menu
  opens it straight at the section that was picked.
*/
export function SettingsDialog({
  section,
  onSectionChange,
  profile,
}: {
  section: SettingsSection | null;
  onSectionChange: (section: SettingsSection | null) => void;
  profile: Profile | null;
}) {
  return (
    <Dialog
      open={section !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onSectionChange(null);
        }
      }}
    >
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <DialogDescription className="sr-only">Your profile, appearance, credits and account.</DialogDescription>
        <div className="flex min-h-96">
          <nav aria-label="Settings sections" className="flex w-44 shrink-0 flex-col gap-0.5 border-r bg-muted/30 p-2">
            <p className="px-2.5 pt-1 pb-2 text-xs font-medium text-muted-foreground">Settings</p>
            {SECTIONS.map((item) => {
              const isActive = item.id === section;
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => onSectionChange(item.id)}
                  className={cn(
                    "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                    rowStateClassName(isActive),
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  {item.label}
                </button>
              );
            })}
          </nav>
          <div className="min-w-0 flex-1 p-6">
            {section === "profile" && <ProfileSection profile={profile} />}
            {section === "appearance" && <AppearanceSection />}
            {section === "credits" && <CreditsSection onSaveWork={() => onSectionChange("account")} />}
            {section === "account" && <AccountSection />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SectionHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-5 flex flex-col gap-1">
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

function ProfileSection({ profile }: { profile: Profile | null }) {
  const [draftName, setDraftName] = useState(profile?.hasCustomName === true ? profile.name : "");
  const [isSaved, setIsSaved] = useState(false);
  const previewName = draftName.trim().length > 0 ? draftName.trim() : (profile?.generatedName ?? "");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    saveDisplayName(draftName);
    setIsSaved(true);
  }

  return (
    <form className="flex flex-col gap-5" onSubmit={handleSubmit}>
      <SectionHeading
        title="Profile"
        description="How you show up when you edit an email with other people."
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor="settings-display-name">Display name</Label>
        <Input
          id="settings-display-name"
          value={draftName}
          placeholder={profile?.generatedName}
          onChange={(event) => {
            setDraftName(event.target.value);
            setIsSaved(false);
          }}
          maxLength={40}
        />
        <p className="text-xs text-muted-foreground">Leave it empty to use your generated name.</p>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Preview</span>
        <div className="flex items-center gap-3 rounded-lg border p-3">
          <ProfileAvatar profile={profile === null ? null : { ...profile, name: previewName, initials: initialsFor(previewName) }} />
          <span
            className="rounded-full px-2 py-0.5 text-xs font-medium text-white"
            style={profile === null ? undefined : { backgroundColor: profile.color }}
          >
            {previewName}
          </span>
          <span className="text-xs text-muted-foreground">Your avatar and cursor label</span>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit">Save</Button>
        {isSaved && <span className="text-sm text-muted-foreground">Saved</span>}
      </div>
    </form>
  );
}

function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="flex flex-col gap-5">
      <SectionHeading title="Appearance" description="Pick how Flock looks on this device." />
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Theme</span>
        <ToggleGroup
          variant="outline"
          value={[theme ?? "system"]}
          onValueChange={(values) => {
            const next = values[0];
            if (typeof next === "string") {
              setTheme(next);
            }
          }}
        >
          <ToggleGroupItem value="light">Light</ToggleGroupItem>
          <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
          <ToggleGroupItem value="system">Match my system</ToggleGroupItem>
        </ToggleGroup>
      </div>
    </div>
  );
}

function CreditsSection({ onSaveWork }: { onSaveWork: () => void }) {
  const { credits, isEnabled, isUnclaimed } = useFlockAuth();
  return (
    <div className="flex flex-col gap-5">
      <SectionHeading
        title="Credits"
        description="Every AI step uses credits: writing copy, making images and running flows."
      />
      {credits === undefined ? (
        <p className="text-sm text-muted-foreground">Checking your balance…</p>
      ) : credits === null ? (
        /*
          The server could not attribute an allowance to this browser. With
          sign in available that is fixed by saving the work; without it there
          is nothing to offer, so say so instead of pointing at a dead end.
        */
        <div className="flex flex-col items-start gap-3 rounded-lg border p-4">
          <p className="text-sm text-muted-foreground">
            {isEnabled
              ? "Save your work to see your daily allowance."
              : "Your allowance isn't tracked on this site."}
          </p>
          {isEnabled && (
            <Button size="sm" onClick={onSaveWork}>
              {SAVE_WORK_TITLE}
            </Button>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2 rounded-lg border p-4">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium">{formatAllowanceTitle(credits)}</span>
            <span className="text-sm text-muted-foreground tabular-nums">of {credits.limit}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="presentation">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${credits.limit === 0 ? 0 : Math.round((credits.remaining / credits.limit) * 100)}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground">{formatAllowanceCaption(credits)}</p>
          {isUnclaimed && !credits.isClaimedTier && (
            <Button size="sm" variant="outline" className="mt-1 self-start" onClick={onSaveWork}>
              {SAVE_WORK_TITLE} for a bigger allowance
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function AccountSection() {
  const { isEnabled, identity, signOut } = useFlockAuth();

  if (!isEnabled) {
    return (
      <div className="flex flex-col gap-5">
        <SectionHeading title="Account" description="Your work is saved in this browser." />
        <p className="text-sm text-muted-foreground">
          Signing in isn&apos;t turned on for this site, so there is no account to save it to here.
        </p>
      </div>
    );
  }

  if (identity !== null && identity !== undefined && !identity.isAnonymous) {
    return (
      <div className="flex flex-col gap-5">
        <SectionHeading title="Account" description="Your work follows you to every device you sign in from." />
        <div className="flex items-center justify-between gap-3 rounded-lg border p-4">
          <div className="flex min-w-0 flex-col">
            <span className="text-sm font-medium">Signed in as</span>
            <span className="truncate text-sm text-muted-foreground">{identity.email}</span>
          </div>
          <Button variant="outline" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      </div>
    );
  }

  if (identity === undefined) {
    return (
      <div className="flex flex-col gap-5">
        <SectionHeading title="Account" description="Checking your account…" />
      </div>
    );
  }

  return (
    <div className="flex max-w-sm flex-col gap-4">
      <MagicLinkForm
        idPrefix="settings"
        helper="Right now your emails, flows, brand and images live in this browser only."
        sentDescription="Open it and everything you've made comes with you."
      />
      <p className="text-xs text-muted-foreground">
        Already have an account? Use the same email to sign in. What you made here joins it.
      </p>
    </div>
  );
}
