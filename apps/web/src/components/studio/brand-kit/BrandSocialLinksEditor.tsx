"use client";

import { useState } from "react";
import { Link2Icon, PlusIcon, XIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/async-state";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import {
  getAvailableSocialPlatforms,
  isKnownSocialPlatform,
  type SocialLinkDraft,
} from "@/lib/brand-social-links";
import { SOCIAL_PLATFORM_LABELS, SOCIAL_PLATFORM_ORDER, type SocialPlatform } from "@/lib/social-links";
import { SocialPlatformIcon } from "./SocialPlatformIcon";

/*
  The kit's social links, editable (brand-kit-user-control §7.2).

  Until now this array was the only human-facing kit field with no edit path:
  extracted, displayed, handed to the agent, and unchangeable. A brand whose
  LinkedIn the scrape missed, or whose footer linked someone's personal
  account, had nothing to do about it.

  One row per platform, because the stored shape holds one per platform — a
  second X row would be silently discarded on save, and a control that eats
  what you typed is worse than one that never offered the row. The platform
  select on each row therefore offers only platforms no other row claims.

  Validation lives in lib/brand-social-links.ts and runs again server-side; the
  rows here commit as one whole-array write on blur/Enter/add/remove, the same
  shape BrandColorsEditor uses for the palette.
*/
export function BrandSocialLinksEditor({
  socialLinks,
  isBusy,
  onCommit,
}: {
  socialLinks: { platform: string; url: string }[];
  isBusy: boolean;
  onCommit: (drafts: SocialLinkDraft[]) => void;
}) {
  /*
    Stored rows whose platform this build does not know (a legacy key) are
    dropped from the editor rather than rendered as a broken select — they
    cannot be represented by any option, and keeping them would mean the first
    save silently rewrote them anyway.
  */
  const storedDrafts: SocialLinkDraft[] = socialLinks.flatMap((link) =>
    isKnownSocialPlatform(link.platform) ? [{ platform: link.platform, url: link.url }] : [],
  );

  const [draftRows, setDraftRows] = useState<SocialLinkDraft[]>(storedDrafts);

  /*
    Reactive resync, adjusted DURING render (the BrandColorsEditor idiom): a
    save, a re-scrape or another tab re-seeds the rows. An effect would paint
    the stale list first and correct it after.
  */
  const serializedLinks = JSON.stringify(storedDrafts);
  const [seededFrom, setSeededFrom] = useState(serializedLinks);
  if (seededFrom !== serializedLinks) {
    setSeededFrom(serializedLinks);
    setDraftRows(storedDrafts);
  }

  const commit = (nextRows: SocialLinkDraft[]): void => {
    setDraftRows(nextRows);
    onCommit(nextRows);
  };

  const availablePlatforms = getAvailableSocialPlatforms(draftRows.map((row) => row.platform));

  const addRow = (): void => {
    const platform = availablePlatforms[0];
    if (platform === undefined) {
      return;
    }
    /*
      Added empty and NOT committed: an empty row is dropped by the planner,
      so committing here would be a write that stores nothing.
    */
    setDraftRows([...draftRows, { platform, url: "" }]);
  };

  return (
    <div className="flex flex-col gap-3" data-testid="brand-kit-social-links-editor">
      {draftRows.length === 0 && (
        <EmptyState
          icon={Link2Icon}
          title="No social links yet"
          description="Add the profiles you want in your email footers."
        />
      )}
      {/*
        Rows sit further apart (12px) than the controls inside a row (6px),
        so each row reads as one unit.
      */}
      <ul className="flex flex-col gap-3">
        {draftRows.map((row, rowIndex) => (
          <li key={row.platform} className="flex items-center gap-1.5">
            <Select
              value={row.platform}
              onValueChange={(value) => {
                if (typeof value !== "string" || !isKnownSocialPlatform(value)) {
                  return;
                }
                commit(
                  draftRows.map((candidate, index) =>
                    index === rowIndex ? { ...candidate, platform: value } : candidate,
                  ),
                );
              }}
              disabled={isBusy}
            >
              {/*
                One fixed width for every row so the platforms read as a
                column, wide enough for the longest name.
              */}
              <SelectTrigger
                className="w-36 shrink-0"
                aria-label={`Platform for link ${rowIndex + 1}`}
                data-testid={`brand-kit-social-platform-${row.platform}`}
              >
                <SelectValue>
                  {(value: SocialPlatform) => (
                    <>
                      <SocialPlatformIcon platform={value} />
                      {SOCIAL_PLATFORM_LABELS[value]}
                    </>
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {SOCIAL_PLATFORM_ORDER.filter(
                  (platform) => platform === row.platform || availablePlatforms.includes(platform),
                ).map((platform) => (
                  <SelectItem key={platform} value={platform}>
                    <SocialPlatformIcon platform={platform} />
                    {SOCIAL_PLATFORM_LABELS[platform]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={row.url}
              aria-label={`${SOCIAL_PLATFORM_LABELS[row.platform]} profile address`}
              placeholder={`https://${row.platform === "x" ? "x.com" : `${row.platform}.com`}/yourbrand`}
              className="min-w-0 flex-1 text-sm"
              onChange={(event) =>
                setDraftRows(
                  draftRows.map((candidate, index) =>
                    index === rowIndex ? { ...candidate, url: event.target.value } : candidate,
                  ),
                )
              }
              onBlur={() => commit(draftRows)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.currentTarget.blur();
                }
              }}
              disabled={isBusy}
              data-testid={`brand-kit-social-url-${row.platform}`}
            />
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0 text-muted-foreground"
              aria-label={`Remove ${SOCIAL_PLATFORM_LABELS[row.platform]} link`}
              onClick={() => commit(draftRows.filter((_, index) => index !== rowIndex))}
              disabled={isBusy}
              data-testid={`brand-kit-social-remove-${row.platform}`}
            >
              <XIcon className="size-3.5" />
            </Button>
          </li>
        ))}
      </ul>
      <Button
        variant="outline"
        className="self-start"
        onClick={addRow}
        disabled={isBusy || availablePlatforms.length === 0}
        data-testid="brand-kit-social-add"
      >
        <PlusIcon />
        Add a link
      </Button>
    </div>
  );
}
