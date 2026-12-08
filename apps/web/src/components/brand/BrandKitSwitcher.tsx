"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { Loader2Icon, PlusIcon } from "lucide-react";
import type { GlobalStyles } from "@flock/email-sdk";
import { api } from "@convex/_generated/api";
import { InlineError } from "@/components/ui/async-state";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getBrandKitListLabel } from "@/components/studio/brand-kit/brand-kit-list";
import { ThemeSwatch } from "@/components/studio/theme/ThemeSwatch";

/*
  The brand page's kit switcher (brand kits list): every kit this account
  keeps, the one being edited selected, plus New kit. Picking a kit makes it
  the one this page edits; it changes no canvas. Each canvas keeps the kit
  it was given in the studio's Brand menu.
*/
export function BrandKitSwitcher({ sessionId }: { sessionId: string }) {
  const kits = useQuery(api.brandKits.listBrandKits, { sessionId });
  const setActiveBrandKit = useMutation(api.brandKits.setActiveBrandKit);
  const createBrandKit = useMutation(api.brandKits.createBrandKit);
  const [isCreating, setIsCreating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (kits === undefined || kits.length === 0) {
    return null;
  }
  const activeKit = kits.find((kit) => kit.isActive) ?? kits[0];

  async function runWrite(fallback: string, write: () => Promise<unknown>): Promise<void> {
    setErrorMessage(null);
    try {
      await write();
    } catch (error: unknown) {
      setErrorMessage(error instanceof ConvexError ? String(error.data) : fallback);
    }
  }

  return (
    <div className="mb-6 flex flex-col gap-2" data-testid="brand-kit-switcher">
      <Label htmlFor="brand-kit-switcher-select">Brand kit</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={activeKit?.kitId ?? ""}
          onValueChange={(value) => {
            const nextKit = kits.find((kit) => kit.kitId === value);
            if (nextKit === undefined || nextKit.isActive) {
              return;
            }
            void runWrite("Couldn't switch kits. Try again.", () =>
              setActiveBrandKit({ sessionId, kitId: nextKit.kitId }),
            );
          }}
        >
          <SelectTrigger id="brand-kit-switcher-select" className="w-full max-w-xs">
            <SelectValue>
              {(value: string) => {
                const kit = kits.find((candidate) => candidate.kitId === value);
                return kit === undefined ? "Pick a kit" : getBrandKitListLabel(kit);
              }}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {kits.map((kit) => (
              <SelectItem key={kit.kitId} value={kit.kitId}>
                {kit.previewGlobals !== undefined && (
                  <ThemeSwatch globals={kit.previewGlobals as Required<GlobalStyles>} />
                )}
                {getBrandKitListLabel(kit)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          disabled={isCreating}
          onClick={() => {
            setIsCreating(true);
            void runWrite("Couldn't start a new kit. Try again.", () =>
              createBrandKit({ sessionId }),
            ).finally(() => setIsCreating(false));
          }}
        >
          {isCreating ? <Loader2Icon className="animate-spin" /> : <PlusIcon />}
          New kit
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Pick this kit for a canvas and everyone on it shares its themes.
      </p>
      {errorMessage !== null && <InlineError>{errorMessage}</InlineError>}
    </div>
  );
}
