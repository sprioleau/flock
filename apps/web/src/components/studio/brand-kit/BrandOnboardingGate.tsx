"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { Loader2Icon } from "lucide-react";
import { api } from "@convex/_generated/api";
import { InlineError } from "@/components/ui/async-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { buildSaveBrandKitPayload, type BrandKit } from "@/lib/brand-kit";
import { getStarterArchetypes } from "@/lib/brand-kit-archetypes";
import { getIsScriptedDemoDocument } from "@/lib/demo/demo-session";
import { useEditorStore } from "@/lib/editor-store";
import { updatePanelPreferences } from "../panel-preferences";
import { ThemeSwatch } from "../theme/ThemeSwatch";
import {
  nextPhaseAfterGenerate,
  persistBrandOnboardingDismissed,
  readIsBrandOnboardingDismissed,
  shouldShowBrandOnboardingGate,
  subscribeToBrandOnboardingDismissal,
  subscribeToCuratedLooksRequest,
  type BrandOnboardingPhase,
} from "./brand-onboarding-gate";
import { describeBrandScanFailure, generateBrandKitFromUrl } from "./brand-kit-generate-client";
import { useSessionBrandKit } from "./useActiveBrandKit";

/*
  Brand-first onboarding (owner decision): the OWNER of a new canvas with no
  saved brand kit is prompted to set one up before settling into the editor,
  but the prompt is never a wall.

  Who sees it (brand-gate audit item): only the canvas owner, never a
  reviewer on a shared link and never the demo. The decision itself lives in
  `shouldShowBrandOnboardingGate`; ownership and the demo flag come from
  `canvases.getCanvasViewerContext`, with the local demo session as a second,
  instant signal so the scripted run never flashes it.

  SEQUENTIAL, not all-options-at-once. The gate starts on ONE encouraged step
  (scan a website) and only reveals the curated looks once that step has
  failed or the person asks for them ("Pick a curated look instead").
  `nextPhaseAfterGenerate` is the one rule for that switch.

  BOTH paths produce a REAL, SAVED brand kit through `saveBrandKit`, the same
  mutation and payload helper the kit panel uses. `hasSavedKit` flipping true
  is what closes the gate; only the skip writes a local dismissal.

  Built on the shared Dialog (standard overlay, header, close X and footer) so
  it looks and dismisses like every other modal. Closing it is the skip.

  "Pick a curated look" from elsewhere (a failed scan in chat) opens the
  curated phase on demand through `requestCuratedLooks`.
*/
export function BrandOnboardingGate() {
  const sessionId = useEditorStore((state) => state.authorId);
  const canvasId = useEditorStore((state) => state.canvasId);
  const documentId = useEditorStore((state) => state.documentId);
  const isDocumentReady = useEditorStore((state) => state.isDocumentReady);
  const { hasSavedKit, isLoading: isBrandKitLoading } = useSessionBrandKit();
  const viewerContext = useQuery(
    api.canvases.getCanvasViewerContext,
    canvasId !== null && sessionId !== null ? { canvasId, sessionId } : "skip",
  );
  const saveBrandKit = useMutation(api.brandKits.saveBrandKit);

  /*
    localStorage as an external store (SSR/first-paint snapshot: nothing
    dismissed yet — the gate never flashes hidden-then-shown on hydration).
  */
  const isDismissed = useSyncExternalStore(
    subscribeToBrandOnboardingDismissal,
    () => sessionId !== null && readIsBrandOnboardingDismissed(sessionId),
    () => false,
  );

  const [phase, setPhase] = useState<BrandOnboardingPhase>("url");
  const [isRequestedOpen, setIsRequestedOpen] = useState(false);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [generateErrorMessage, setGenerateErrorMessage] = useState<string | null>(null);
  const [savingArchetypeName, setSavingArchetypeName] = useState<string | null>(null);
  const [saveArchetypeErrorMessage, setSaveArchetypeErrorMessage] = useState<string | null>(null);

  useEffect(
    () =>
      subscribeToCuratedLooksRequest(() => {
        setPhase("archetypes");
        setIsRequestedOpen(true);
      }),
    [],
  );

  function dismiss(): void {
    setIsRequestedOpen(false);
    if (sessionId !== null) {
      persistBrandOnboardingDismissed(sessionId);
    }
  }

  async function generateFromUrl(): Promise<void> {
    const url = websiteUrl.trim();
    if (url.length === 0 || isGenerating || sessionId === null) {
      return;
    }
    setIsGenerating(true);
    setGenerateErrorMessage(null);
    const result = await generateBrandKitFromUrl({ url, sessionId });
    setPhase(nextPhaseAfterGenerate({ isOk: result.isOk }));
    if (result.isOk) {
      setIsRequestedOpen(false);
      persistBrandOnboardingDismissed(sessionId);
      updatePanelPreferences({ isChatPanelExpanded: true });
    } else {
      /*
        A scan failure never traps the user: plain copy lands right above the
        curated looks the phase switch just revealed. The server's reason is
        logged, not shown.
      */
      setGenerateErrorMessage(describeBrandScanFailure(result.message));
    }
    setIsGenerating(false);
  }

  async function saveArchetype(archetype: BrandKit): Promise<void> {
    if (sessionId === null || savingArchetypeName !== null) {
      return;
    }
    setSavingArchetypeName(archetype.name);
    setSaveArchetypeErrorMessage(null);
    try {
      await saveBrandKit({ sessionId, brandKit: buildSaveBrandKitPayload(archetype) });
      /*
        `hasSavedKit` flips true reactively once the mutation lands, which is
        what closes the onboarding gate. An on-demand open closes here.
      */
      setIsRequestedOpen(false);
    } catch (error: unknown) {
      setSaveArchetypeErrorMessage(
        error instanceof ConvexError ? String(error.data) : "Couldn't save that look. Try again.",
      );
    } finally {
      setSavingArchetypeName(null);
    }
  }

  const isGateDue =
    sessionId !== null &&
    shouldShowBrandOnboardingGate({
      isDocumentReady,
      isBrandKitLoading: isBrandKitLoading || viewerContext === undefined,
      hasSavedKit,
      isDismissed,
      isCanvasOwner: viewerContext?.isOwner === true,
      isDemo: viewerContext?.isDemo === true || getIsScriptedDemoDocument(documentId),
    });
  const isOpen = isGateDue || (isRequestedOpen && sessionId !== null);
  const hasEmptyUrl = websiteUrl.trim().length === 0;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(nextIsOpen) => {
        if (!nextIsOpen) {
          dismiss();
        }
      }}
    >
      <DialogContent className="sm:max-w-lg" data-testid="brand-onboarding-gate">
        {phase === "url" ? (
          <>
            <DialogHeader>
              <DialogTitle>Set up your brand</DialogTitle>
              <DialogDescription>
                Give Flock a website and every email starts in your colors, fonts and voice. You
                can change this later from the brand kit.
              </DialogDescription>
            </DialogHeader>

            <form
              className="flex flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void generateFromUrl();
              }}
            >
              <Label htmlFor="brand-onboarding-url">Your website</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="brand-onboarding-url"
                  type="text"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="your-brand.com"
                  value={websiteUrl}
                  onChange={(event) => setWebsiteUrl(event.target.value)}
                  disabled={isGenerating}
                  aria-describedby="brand-onboarding-url-hint"
                  data-testid="brand-onboarding-url-input"
                />
                <Button
                  type="submit"
                  className="shrink-0"
                  disabled={isGenerating || hasEmptyUrl}
                  data-testid="brand-onboarding-generate-button"
                >
                  {isGenerating ? <Loader2Icon className="animate-spin" /> : null}
                  {isGenerating ? "Scanning…" : "Scan"}
                </Button>
              </div>
              <p id="brand-onboarding-url-hint" className="text-sm text-muted-foreground">
                {hasEmptyUrl
                  ? "Enter your website to scan it."
                  : "We read its colors, fonts, logo and voice."}
              </p>
              {generateErrorMessage !== null && (
                <InlineError>
                  <span data-testid="brand-onboarding-generate-error">{generateErrorMessage}</span>
                </InlineError>
              )}
            </form>

            <Button
              type="button"
              variant="link"
              className="h-auto self-start px-0 text-sm"
              onClick={() => setPhase("archetypes")}
              data-testid="brand-onboarding-no-website"
            >
              Pick a curated look instead
            </Button>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Start with a curated look</DialogTitle>
              <DialogDescription>
                {generateErrorMessage !== null
                  ? "We couldn't scan that site right now. Pick one of these instead and edit its colors, fonts and logo any time."
                  : "Pick one of these as your brand and edit its colors, fonts and logo any time."}
              </DialogDescription>
            </DialogHeader>

            <section className="flex flex-col gap-2" data-testid="brand-onboarding-archetypes">
              {getStarterArchetypes().map((archetype) => {
                const isSavingThis = savingArchetypeName === archetype.name;
                return (
                  <button
                    key={archetype.name}
                    type="button"
                    onClick={() => void saveArchetype(archetype)}
                    disabled={savingArchetypeName !== null}
                    className="flex items-center gap-3 rounded-lg border p-3 text-left text-sm hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
                    data-testid={`brand-onboarding-archetype-${archetype.name.toLowerCase()}`}
                  >
                    <ThemeSwatch globals={archetype.variations[0]?.globals} />
                    <span className="min-w-0 flex-1 truncate font-medium">{archetype.name}</span>
                    {isSavingThis && <Loader2Icon className="size-4 shrink-0 animate-spin" />}
                  </button>
                );
              })}
              {saveArchetypeErrorMessage !== null && (
                <InlineError>
                  <span data-testid="brand-onboarding-archetype-error">
                    {saveArchetypeErrorMessage}
                  </span>
                </InlineError>
              )}
            </section>

            <Button
              type="button"
              variant="link"
              className="h-auto self-start px-0 text-sm"
              onClick={() => setPhase("url")}
              disabled={savingArchetypeName !== null}
              data-testid="brand-onboarding-back-to-url"
            >
              Scan a website instead
            </Button>
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={dismiss} data-testid="brand-onboarding-skip">
            Continue without a brand
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
