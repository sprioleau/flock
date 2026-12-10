"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import { ConvexError } from "convex/values";
import {
  CheckIcon,
  Loader2Icon,
  PaletteIcon,
  SquareArrowOutUpRightIcon,
  ZoomInIcon,
} from "lucide-react";
import Link from "next/link";
import { api } from "@convex/_generated/api";
import { RenameSavedCheck } from "@/components/rename/RenameSavedCheck";
import { useOptimisticRename } from "@/components/rename/use-optimistic-rename";
import { InlineError } from "@/components/ui/async-state";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { buildBrandKitReadyToastOptions } from "./brand-kit-ready-toast";
import { ImageLightbox } from "@/components/ui/image-lightbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  BRAND_COLOR_CATEGORY_LABELS,
  buildSaveBrandKitPayload,
  getBrandAssetUrlForDocuments,
  getBrandLogoVariantLabel,
  isBrandAssetSaved,
  listExtraBrandLogoVariants,
  sortBrandColorsForDisplay,
  type BrandColor,
  type BrandKit,
  type BrandKitAssetKind,
  type BrandKitFonts,
  type BrandLogoVariant,
  type ThemeVariation,
} from "@/lib/brand-kit";
import { validateBrandAssetUrl } from "@/lib/brand-asset-url";
import {
  isTransparencyPlausible,
  TransparentImagePreview,
} from "@/components/ui/transparent-image-preview";
import { getButtonShapeFromRadius } from "@/lib/brand-theme-builder";
import { describeBrandKitReconciliation } from "@/lib/brand-kit-reconcile";
import type { SocialLinkDraft } from "@/lib/brand-social-links";
import { SOCIAL_PLATFORM_LABELS, type SocialPlatform } from "@/lib/social-links";
import { BRAND_PATH } from "@/lib/auth/config";
import { useEditorStore } from "@/lib/editor-store";
import { useExclusiveRightSidePanel } from "@/lib/right-side-panels";
import { useUiSurfaceOpenRequest } from "@/lib/ui-surfaces";
import { updatePanelPreferences } from "../panel-preferences";
import { describeBrandScanFailure, generateBrandKitFromUrl } from "./brand-kit-generate-client";

/*
  Chip label for a stored platform key (tolerates unknown/legacy keys).
*/
function getSocialPlatformLabel(platform: string): string {
  return SOCIAL_PLATFORM_LABELS[platform as SocialPlatform] ?? platform;
}
import { ThemeSwatch } from "../theme/ThemeSwatch";
import { BrandApplyDialog } from "./BrandApplyDialog";
import {
  rehostBrandAssetOnce,
  useAutoSaveBrandAssets,
  type BrandAssetRehostFailures,
} from "./useAutoSaveBrandAssets";
import { BrandColorsEditor } from "./BrandColorsEditor";
import { BrandFontsEditor } from "./BrandFontsEditor";
import { BrandSocialLinksEditor } from "./BrandSocialLinksEditor";
import {
  BrandSourceReferences,
  type BrandSourceImageReference,
  type BrandSourceScreenshotReference,
} from "./BrandSourceReferences";
import { BrandThemeBuilder } from "./BrandThemeBuilder";
import { BrandThemeList } from "./BrandThemeList";
import { BrandThemeOverridesNote } from "./BrandThemeOverridesNote";
import { BrandVoiceEditor, type BrandVoiceDraft } from "./BrandVoiceEditor";
import { useSessionBrandKit } from "./useActiveBrandKit";

/*
  A kit with its new name. Naming the kit makes it the user's own brand, so
  the Flock starter badge goes, the same as the server does.
*/
function renameBrandKitProjection<Kit extends { name: string; isStarterKit?: boolean }>(
  kit: Kit,
  name: string,
): Kit {
  const renamedKit: Kit = { ...kit, name };
  delete renamedKit.isStarterKit;
  return renamedKit;
}

/*
  The Convex optimistic update for renameBrandKit, shared by the studio
  panel and the /brand page. It renames the viewer's active kit in every
  loaded place its name is read from: the active kit, the kit switcher list
  and any canvas bound to that kit. Convex rolls it back if the save fails.
*/
export function applyBrandKitRename(localStore: OptimisticLocalStore, name: string): void {
  let activeKitId: string | null = null;
  for (const { args, value } of localStore.getAllQueries(api.brandKits.getActiveBrandKit)) {
    if (value === undefined || value === null) {
      continue;
    }
    activeKitId = value.kitId;
    localStore.setQuery(api.brandKits.getActiveBrandKit, args, renameBrandKitProjection(value, name));
  }
  for (const { args, value } of localStore.getAllQueries(api.brandKits.listBrandKits)) {
    if (value === undefined) {
      continue;
    }
    activeKitId ??= value.find((kit) => kit.isActive)?.kitId ?? null;
    localStore.setQuery(
      api.brandKits.listBrandKits,
      args,
      value.map((kit) => (kit.isActive ? { ...kit, name, isStarterKit: false } : kit)),
    );
  }
  if (activeKitId === null) {
    return;
  }
  for (const { args, value } of localStore.getAllQueries(api.brandKits.getBrandKitForCanvas)) {
    if (value === undefined || value === null || value.kitId !== activeKitId) {
      continue;
    }
    localStore.setQuery(api.brandKits.getBrandKitForCanvas, args, {
      ...value,
      kit: renameBrandKitProjection(value.kit, name),
    });
  }
}

/*
  The brand kit panel: a "Brand kit" toolbar button (next to the theme
  selector it feeds) opening a centered MODAL dialog (owner decision — it
  was a right-side sheet before; the modal at sm:max-w-xl gives the fields
  and swatch rows room to read comfortably).

  v1 scope (demo-lean, no multi-kit library):
  - shows the session's ACTIVE kit (saved kit → MOCK_BRAND_KIT fallback);
  - "Create from website URL" → POST /api/brand-kit/generate (the scraper
    pipeline) → previews the returned kit's variations with the same
    Aa+circles swatches → Save (patches the session's kit row in place) or
    Discard;
  - the scanned logo/social card are IN USE as soon as the kit is saved — no
    confirm click (owner, 2026-12). The scan copies them into Convex storage
    itself; useAutoSaveBrandAssets does the same for kits saved any other
    way. Each card offers Remove, and "Logo from an image address" replaces
    the logo. The company name is a suggestion: a plain editable input,
    persisted via renameBrandKit;
  - "Reset to default" clears the saved kit, dropping every tab back to the
    mock kit live.

  All persistence is per anonymous session (the store's authorId), which is
  exactly what makes the kit shared across every canvas of this browser.
*/
export function BrandKitPanel({
  isTriggerHidden = false,
}: {
  /*
    The studio header opens this from its Brand menu (requestUiSurfaceOpen)
    instead of showing its own button.
  */
  isTriggerHidden?: boolean;
} = {}) {
  const sessionId = useEditorStore((state) => state.authorId);
  const canvasId = useEditorStore((state) => state.canvasId);
  /*
    The panel edits the VIEWER's kit (session-scoped library object); the
    canvas binding below decides which kit this canvas USES (Stage M §3.2).
  */
  const { brandKit: activeBrandKit, hasSavedKit, kitId: sessionKitId } = useSessionBrandKit();
  const brandStatus = useQuery(
    api.brandKits.getCanvasBrandStatus,
    canvasId !== null ? { canvasId } : "skip",
  );
  const latestGenerationJob = useQuery(
    api.brandKitGeneration.getLatest,
    sessionId !== null ? { sessionId } : "skip",
  );
  const acknowledgeGeneration = useMutation(api.brandKitGeneration.acknowledge);
  const saveBrandKit = useMutation(api.brandKits.saveBrandKit);
  const clearBrandKit = useMutation(api.brandKits.clearBrandKit);
  const renameBrandKit = useMutation(api.brandKits.renameBrandKit).withOptimisticUpdate(
    (localStore, args) => applyBrandKitRename(localStore, args.name.trim()),
  );
  const updateBrandColors = useMutation(api.brandKits.updateBrandColors);
  const updateBrandFonts = useMutation(api.brandKits.updateBrandFonts);
  const updateBrandToneOfVoice = useMutation(api.brandKits.updateBrandToneOfVoice);
  const addBrandThemeVariation = useMutation(api.brandKits.addBrandThemeVariation);
  const updateBrandThemeVariation = useMutation(api.brandKits.updateBrandThemeVariation);
  const setBrandThemeVariationDeleted = useMutation(api.brandKits.setBrandThemeVariationDeleted);
  const startDefaultBrandKit = useMutation(api.brandKits.startDefaultBrandKit);
  const setBrandAssetSuggestion = useMutation(api.brandKits.setBrandAssetSuggestion);
  const updateSocialLinks = useMutation(api.brandKits.updateSocialLinks);
  const removeBrandKitAsset = useMutation(api.brandKits.removeBrandKitAsset);
  const bindSessionKitToCanvas = useMutation(api.brandKits.bindSessionKitToCanvas);
  const unbindCanvasBrandKit = useMutation(api.brandKits.unbindCanvasBrandKit);

  const [isOpen, setIsOpen] = useState(false);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [generateErrorMessage, setGenerateErrorMessage] = useState<string | null>(null);
  const [previewKit, setPreviewKit] = useState<BrandKit | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveErrorMessage, setSaveErrorMessage] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState(false);
  const [busyAssetKind, setBusyAssetKind] = useState<BrandKitAssetKind | null>(null);
  const [assetErrorMessage, setAssetErrorMessage] = useState<string | null>(null);
  const [isBindingBusy, setIsBindingBusy] = useState(false);
  const [bindingErrorMessage, setBindingErrorMessage] = useState<string | null>(null);
  const [isApplyPromptOpen, setIsApplyPromptOpen] = useState(false);
  /*
    §8.2: what a re-scrape KEPT of the human's, said out loud. Silent skipping
    is the failure mode provenance exists to prevent.
  */
  const [reconciliationMessage, setReconciliationMessage] = useState<string | null>(null);
  const [contentErrorMessage, setContentErrorMessage] = useState<string | null>(null);
  const [isAddingTheme, setIsAddingTheme] = useState(false);
  const [isThemeWriteBusy, setIsThemeWriteBusy] = useState(false);
  const [isStartingDefaultKit, setIsStartingDefaultKit] = useState(false);
  const [logoUrlDraft, setLogoUrlDraft] = useState("");
  /*
    Copy the kit's logo and social card into our storage on their own (the
    old "Confirm & save" click). Mounted here because this panel is always
    mounted in the studio toolbar, dialog open or not.
  */
  const { failures: assetRehostFailures, retry: retryAssetRehost } = useAutoSaveBrandAssets({
    sessionId,
    kitId: sessionKitId,
    brandKit: hasSavedKit ? activeBrandKit : null,
  });

  const canvasBinding = brandStatus?.binding ?? null;
  const isCanvasBoundToMyKit =
    canvasBinding !== null && sessionKitId !== null && canvasBinding.kitId === sessionKitId;

  const handleOpenChange = (nextIsOpen: boolean): void => {
    setIsOpen(nextIsOpen);
    if (nextIsOpen) {
      /*
        Fresh visit: drop any stale preview/errors from the last session.
      */
      setWebsiteUrl("");
      setIsGenerating(false);
      setGenerateErrorMessage(null);
      setPreviewKit(null);
      setSaveErrorMessage(null);
      setBusyAssetKind(null);
      setAssetErrorMessage(null);
      setReconciliationMessage(null);
      setContentErrorMessage(null);
      setLogoUrlDraft("");
    }
  };

  /*
    Agent-parity: the chat's openPanel("brand-kit") command opens this dialog
    through the same reset-on-open path as a human click.
  */
  useUiSurfaceOpenRequest("brand-kit", () => handleOpenChange(true));
  /*
    One right-side panel at a time (lib/right-side-panels.ts).
  */
  useExclusiveRightSidePanel({ panelId: "brand-kit", isOpen, close: () => setIsOpen(false) });

  const generateFromUrl = async (): Promise<void> => {
    const url = websiteUrl.trim();
    if (url.length === 0 || isGenerating || sessionId === null) {
      return;
    }
    setIsGenerating(true);
    setGenerateErrorMessage(null);
    setPreviewKit(null);
    setSaveErrorMessage(null);
    /*
      Shared with the brand-first onboarding gate (brand-kit-generate-client)
      so the two surfaces never drift on the request shape or fallback copy.
    */
    const result = await generateBrandKitFromUrl({ url, sessionId });
    if (result.isOk) {
      setWebsiteUrl("");
      setIsOpen(false);
      updatePanelPreferences({ isChatPanelExpanded: true });
    } else {
      setGenerateErrorMessage(describeBrandScanFailure(result.message));
    }
    setIsGenerating(false);
  };

  useEffect(() => {
    if (
      sessionId === null ||
      latestGenerationJob === undefined ||
      latestGenerationJob === null ||
      latestGenerationJob.notificationSeenAtMs !== undefined ||
      (latestGenerationJob.status !== "succeeded" && latestGenerationJob.status !== "failed")
    ) {
      return;
    }
    void acknowledgeGeneration({ sessionId, jobId: latestGenerationJob.jobId });
    if (latestGenerationJob.status === "failed") {
      toast.error("Brand kit scan failed", {
        description: describeBrandScanFailure(latestGenerationJob.errorMessage),
      });
      return;
    }
    /*
      No modal here: the person is usually reading the result in chat, and a
      dialog over it blurs the card they just asked for. The toast offers
      Apply, and each draft's "Updated brand available" pill stays as the
      lasting way in.
    */
    toast.success("Brand kit ready", buildBrandKitReadyToastOptions({
      onApply: () => setIsApplyPromptOpen(true),
    }));
    if (canvasId !== null && sessionId !== null) {
      void bindSessionKitToCanvas({ canvasId, sessionId });
    }
  }, [
    acknowledgeGeneration,
    bindSessionKitToCanvas,
    canvasId,
    latestGenerationJob,
    sessionId,
  ]);

  const savePreviewKit = async (): Promise<void> => {
    if (previewKit === null || sessionId === null || isSaving) {
      return;
    }
    setIsSaving(true);
    setSaveErrorMessage(null);
    setReconciliationMessage(null);
    try {
      const result = await saveBrandKit({
        sessionId,
        brandKit: buildSaveBrandKitPayload(previewKit),
      });
      /*
        §8.2: say what survived the re-scrape instead of skipping silently.
      */
      setReconciliationMessage(
        describeBrandKitReconciliation({
          keptUserEditedColors: result.keptUserEditedColors,
          keptUserToneOfVoice: result.keptUserToneOfVoice,
          keptUserEditedSocialLinks: result.keptUserEditedSocialLinks,
          keptUserEmailDesignDoc: result.keptUserEmailDesignDoc,
          keptUserImageStyleDoc: result.keptUserImageStyleDoc,
        }),
      );
      /*
        The active-kit card (and every tab's ThemeMenu) updates reactively.
      */
      setPreviewKit(null);
      setWebsiteUrl("");
      /*
        Stage M §5.2 situation (b): saving the CANVAS-BOUND kit bumps its
        revision, so the actor — and only the actor — gets the propagation
        prompt. Everyone else sees per-draft pills.
      */
      if (isCanvasBoundToMyKit) {
        setIsOpen(false);
        setIsApplyPromptOpen(true);
      }
    } catch (error: unknown) {
      /*
        ConvexError.data carries the server's clear rejection message
        (e.g. a failing contrast pairing); anything else gets a fallback.
      */
      setSaveErrorMessage(
        error instanceof ConvexError
          ? String(error.data)
          : "Couldn't save the brand kit. Try again.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  const resetToDefault = async (): Promise<void> => {
    if (sessionId === null || isResetting) {
      return;
    }
    setIsResetting(true);
    try {
      await clearBrandKit({ sessionId });
    } catch (error: unknown) {
      console.error("[brand-kit] reset failed:", error);
    } finally {
      setIsResetting(false);
    }
  };

  /*
    Persist a name edit on the SAVED kit (suggestion: the user's edit wins).
    BrandKitNameField shows it at once and reverts it with a toast on failure.
  */
  function renameActiveKit(name: string): Promise<unknown> {
    if (sessionId === null) {
      return Promise.reject(new Error("No session to rename the kit in."));
    }
    return renameBrandKit({ sessionId, name });
  }

  /*
    Commit a font pick (v2 §1). The write re-fonts every theme in the kit, so
    it DOES bump the revision — bound drafts are legitimately out of date and
    their pills should say so. Nothing is restyled until somebody confirms
    "Update drafts…".
  */
  const commitBrandFonts = async (fonts: BrandKitFonts): Promise<void> => {
    if (sessionId === null || !hasSavedKit) {
      return;
    }
    setAssetErrorMessage(null);
    try {
      await updateBrandFonts({ sessionId, fonts });
    } catch (error: unknown) {
      setAssetErrorMessage(
        error instanceof ConvexError ? String(error.data) : "Couldn't save that font. Try again.",
      );
    }
  };

  /*
    Commit the whole palette (§3.2): one write, no revision bump — the
    palette is a source for the picker and the agent, not something a draft
    renders. Provenance ("this one is the human's now") is stamped
    server-side, which is what makes the edit survive the next re-scrape.
  */
  const commitBrandColors = async (colors: BrandColor[]): Promise<void> => {
    if (sessionId === null || !hasSavedKit) {
      return;
    }
    setContentErrorMessage(null);
    try {
      await updateBrandColors({ sessionId, colors });
    } catch (error: unknown) {
      setContentErrorMessage(
        error instanceof ConvexError ? String(error.data) : "Couldn't save those colors. Try again.",
      );
    }
  };

  /*
    Append a user-authored theme (v2 §2.1). The client only ever offers
    contrast-passing combinations, so this write is expected to succeed — the
    server gate behind it is the backstop, not the user's experience.

    No revision bump happens server-side and none should: an appended theme
    changes nothing any existing draft renders, so no pill re-arms and nothing
    detaches. That is precisely why ADDING a theme is buildable while EDITING
    one is still blocked.
  */
  const commitNewTheme = async (variation: ThemeVariation): Promise<void> => {
    if (sessionId === null || !hasSavedKit || isAddingTheme) {
      return;
    }
    setIsAddingTheme(true);
    setContentErrorMessage(null);
    try {
      await addBrandThemeVariation({ sessionId, variation });
    } catch (error: unknown) {
      setContentErrorMessage(
        error instanceof ConvexError ? String(error.data) : "Couldn't add that theme. Try again.",
      );
    } finally {
      setIsAddingTheme(false);
    }
  };

  /*
    Save an EDIT of an existing theme (§14.5b) through the mutation that
    already shipped with §14.5a — gates, propagation and revision policy
    included. There is deliberately no second write path: this is the one
    mutation, and it is the same one whose end-to-end coverage proves an edit
    propagates while each draft's own overridden properties survive it.

    Nothing is restyled by this call. A payload edit bumps the kit revision, so
    referencing drafts read "outdated" and grow the ordinary non-blocking pill;
    a pure rename bumps nothing, because nothing a draft renders moved.
  */
  const commitThemeEdit = async (variation: ThemeVariation): Promise<void> => {
    if (sessionId === null || !hasSavedKit || isThemeWriteBusy) {
      return;
    }
    setIsThemeWriteBusy(true);
    setContentErrorMessage(null);
    try {
      await updateBrandThemeVariation({
        sessionId,
        variationId: variation.id,
        name: variation.name,
        globals: variation.globals,
      });
    } catch (error: unknown) {
      setContentErrorMessage(
        error instanceof ConvexError ? String(error.data) : "Couldn't save that theme. Try again.",
      );
    } finally {
      setIsThemeWriteBusy(false);
    }
  };

  /*
    Soft-delete a theme, or restore one (§14.5b). One mutation, both
    directions — it is the same field either way.

    THIS RESTYLES NOTHING, which is why it needs no propagation prompt and no
    confirmation beyond the dialog's. The write lands on the kit row; drafts
    that were using the theme keep their globals byte for byte and simply stop
    being instances of it.
  */
  const commitThemeDeletion = async ({
    variationId,
    isDeleted,
  }: {
    variationId: string;
    isDeleted: boolean;
  }): Promise<void> => {
    if (sessionId === null || !hasSavedKit || isThemeWriteBusy) {
      return;
    }
    setIsThemeWriteBusy(true);
    setContentErrorMessage(null);
    try {
      await setBrandThemeVariationDeleted({ sessionId, variationId, isDeleted });
    } catch (error: unknown) {
      setContentErrorMessage(
        error instanceof ConvexError
          ? String(error.data)
          : isDeleted
            ? "Couldn't delete that theme. Try again."
            : "Couldn't restore that theme. Try again.",
      );
    } finally {
      setIsThemeWriteBusy(false);
    }
  };

  /*
    Seed the STARTER kit — Flock's own brand — for somebody who has none
    (§14.5c). Until this existed, every editor in this panel was gated behind a
    successful website scrape, so a bot-protected site (or no site) meant no
    kit and nothing to edit at all.

    It inserts one row and stops: no canvas is bound, no draft is touched, and
    the kit is plainly labelled as Flock's until the user makes it theirs.
  */
  const startWithDefaultKit = async (): Promise<void> => {
    if (sessionId === null || isStartingDefaultKit) {
      return;
    }
    setIsStartingDefaultKit(true);
    setContentErrorMessage(null);
    try {
      await startDefaultBrandKit({ sessionId });
    } catch (error: unknown) {
      setContentErrorMessage(
        error instanceof ConvexError
          ? String(error.data)
          : "Couldn't set up a starter kit. Try again.",
      );
    } finally {
      setIsStartingDefaultKit(false);
    }
  };

  /*
    Commit the tone of voice (§5). `null` clears it back to the scrape's.
  */
  const commitToneOfVoice = async (draft: BrandVoiceDraft | null): Promise<void> => {
    if (sessionId === null || !hasSavedKit) {
      return;
    }
    setContentErrorMessage(null);
    try {
      await updateBrandToneOfVoice({ sessionId, toneOfVoice: draft });
    } catch (error: unknown) {
      setContentErrorMessage(
        error instanceof ConvexError
          ? String(error.data)
          : "Couldn't save the tone of voice. Try again.",
      );
    }
  };

  /*
    Use a hand-typed image address as the kit's logo (§6.2). This is an
    IMPORT gesture, not a "reference this external URL" gesture: the address
    lands on the row, then is copied into our storage at once through the
    same rehost the scan uses (SSRF rails, image allowlist, size cap, SVG
    script check). An address that fails that is removed again, so a typed
    logo is never in use without having passed those checks.
  */
  const commitLogoUrl = async (): Promise<void> => {
    const url = logoUrlDraft.trim();
    if (sessionId === null || !hasSavedKit || sessionKitId === null || url.length === 0) {
      return;
    }
    setAssetErrorMessage(null);
    setBusyAssetKind("logo");
    try {
      await setBrandAssetSuggestion({ sessionId, kind: "logo", url });
      setLogoUrlDraft("");
      const validated = validateBrandAssetUrl(url);
      const outcome = await rehostBrandAssetOnce({
        sessionId,
        kitId: sessionKitId,
        kind: "logo",
        url: validated.isValid ? validated.url : url,
      });
      if (!outcome.isOk) {
        await removeBrandKitAsset({ sessionId, kind: "logo" }).catch(() => undefined);
        setAssetErrorMessage(`Couldn't use that image: ${outcome.message}`);
      }
    } catch (error: unknown) {
      setAssetErrorMessage(
        error instanceof ConvexError
          ? String(error.data)
          : "Couldn't use that image address. Try again.",
      );
    } finally {
      setBusyAssetKind(null);
    }
  };

  /*
    Commit the whole social-link list (§7.2) — one write, no revision bump.
  */
  const commitSocialLinks = async (drafts: SocialLinkDraft[]): Promise<void> => {
    if (sessionId === null || !hasSavedKit) {
      return;
    }
    setContentErrorMessage(null);
    try {
      await updateSocialLinks({ sessionId, socialLinks: drafts });
    } catch (error: unknown) {
      setContentErrorMessage(
        error instanceof ConvexError
          ? String(error.data)
          : "Couldn't save those links. Try again.",
      );
    }
  };

  /*
    Bind the viewer's kit as this canvas's brand (Stage M §3.3): a shared
    metadata write that restyles NOTHING — the §5.2 prompt that follows is
    where the user chooses which drafts actually update.
  */
  const bindKitToCanvas = async (): Promise<void> => {
    if (canvasId === null || sessionId === null || isBindingBusy) {
      return;
    }
    setIsBindingBusy(true);
    setBindingErrorMessage(null);
    try {
      await bindSessionKitToCanvas({ canvasId, sessionId });
      setIsOpen(false);
      setIsApplyPromptOpen(true);
    } catch (error: unknown) {
      setBindingErrorMessage(
        error instanceof ConvexError
          ? String(error.data)
          : "Couldn't set the brand for this canvas. Try again.",
      );
    } finally {
      setIsBindingBusy(false);
    }
  };

  /*
    Remove the canvas binding (metadata only — drafts keep their look).
  */
  const stopUsingOnCanvas = async (): Promise<void> => {
    if (canvasId === null || isBindingBusy) {
      return;
    }
    setIsBindingBusy(true);
    setBindingErrorMessage(null);
    try {
      await unbindCanvasBrandKit({ canvasId });
    } catch {
      setBindingErrorMessage("Couldn't remove the brand from this canvas. Try again.");
    } finally {
      setIsBindingBusy(false);
    }
  };

  const removeAsset = async (kind: BrandKitAssetKind): Promise<void> => {
    if (sessionId === null || busyAssetKind !== null) {
      return;
    }
    setBusyAssetKind(kind);
    setAssetErrorMessage(null);
    try {
      await removeBrandKitAsset({ sessionId, kind });
    } catch (error: unknown) {
      setAssetErrorMessage(
        error instanceof ConvexError
          ? String(error.data)
          : "Couldn't remove that image. Try again.",
      );
    } finally {
      setBusyAssetKind(null);
    }
  };

  return (
    <>
      {/*
        The §5.2 propagation prompt — a SIBLING dialog (the panel closes
        first): opened after binding a kit here or saving the bound kit.
      */}
      <BrandApplyDialog isOpen={isApplyPromptOpen} onOpenChange={setIsApplyPromptOpen} />
      <Sheet open={isOpen} onOpenChange={handleOpenChange}>
      {/*
        Tooltip + sheet trigger on ONE element (base-ui render composition)
        — below xl the trigger is icon-only, so hover carries the label.
      */}
      {!isTriggerHidden && (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <SheetTrigger
                render={
                  <Button variant="outline" size="sm" className="gap-1.5" aria-label="Brand kit" />
                }
                data-testid="brand-kit-open-button"
              >
                <PaletteIcon className="size-4" />
                {/*
                  Narrow-width degradation: icon-only below xl (the header
                  must never crowd into the property panel).
                */}
                <span className="hidden xl:inline">Brand kit</span>
              </SheetTrigger>
            }
          />
          <TooltipContent side="bottom">Brand kit</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      )}
      {/*
        A true drawer from the right at the shared wide sheet size, with the
        shared header (title, Full brand page, close) so it matches the
        other overlays instead of reading as a cut-off dialog.
      */}
      <SheetContent
        side="right"
        size="wide"
        className="gap-0"
        data-testid="brand-kit-panel"
      >
        <SheetHeader
          actions={
            /*
              The ONE remaining path to the immersive /brand workspace from
              inside the editor. This sheet stays for in-flow tweaks; the
              full page is where the email-design.md guidance and section
              sub-nav live.
            */
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 text-muted-foreground"
              nativeButton={false}
              render={<Link href={BRAND_PATH} />}
              data-testid="brand-kit-open-full-page"
            >
              <span className="hidden sm:inline">Full brand page</span>
              <SquareArrowOutUpRightIcon className="size-3.5" />
            </Button>
          }
        >
          <SheetTitle>Brand kit</SheetTitle>
          <SheetDescription>
            Pick this kit for a canvas and everyone on it shares its themes.
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="flex flex-col gap-6 py-6">
          {/*
            The generate flow LEADS the modal (owner call): the URL scrape is
            what creates the kit, so it reads as the primary entry point,
            with its Preview directly below and the active kit after.
          */}
          <section className="flex flex-col gap-3">
            <Label htmlFor="brand-kit-url" className="text-sm leading-none font-semibold">
              Create from website URL
            </Label>
            <p className="text-xs text-muted-foreground">
              We&apos;ll scan the site for its colors and fonts, then build email-safe theme
              variations you can preview before saving.
            </p>
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void generateFromUrl();
              }}
            >
              {/*
                type=text on purpose: scheme-less addresses ("cnn.com") are
                welcome — the backend normalizes them to https://. Native
                type=url validation would reject exactly those.
              */}
              <Input
                id="brand-kit-url"
                type="text"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="your-brand.com"
                value={websiteUrl}
                onChange={(event) => setWebsiteUrl(event.target.value)}
                disabled={isGenerating}
                data-testid="brand-kit-url-input"
              />
              {/*
                Filled PRIMARY on purpose (owner call): the panel's main
                action. Default size = h-8, matching the input beside it.
              */}
              <Button
                type="submit"
                className="shrink-0"
                disabled={isGenerating || websiteUrl.trim().length === 0}
                data-testid="brand-kit-generate-button"
              >
                {isGenerating ? <Loader2Icon className="animate-spin" /> : null}
                {isGenerating ? "Starting…" : "Build in chat"}
              </Button>
            </form>
            <p className="text-xs text-muted-foreground">
              The agent keeps working in the background. You can close this window and follow the
              scan in chat.
            </p>
            {generateErrorMessage !== null && (
              <InlineError>
                <span data-testid="brand-kit-generate-error">{generateErrorMessage}</span>
              </InlineError>
            )}
          </section>

          {previewKit !== null && (
            <section className="flex flex-col gap-3 border-t pt-5" data-testid="brand-kit-preview">
              <h3 className="text-sm leading-none font-semibold">Preview</h3>
              <BrandKitSummary
                brandKit={previewKit}
                isStarterKit={false}
                onNameCommit={(name) =>
                  setPreviewKit((current) => (current === null ? null : { ...current, name }))
                }
              />
              <p className="text-xs text-muted-foreground">
                The name is a suggestion from the site — edit it freely. Saving the kit puts its
                logo and social card to use in your emails.
              </p>
              {saveErrorMessage !== null && (
                <InlineError>
                <span data-testid="brand-kit-save-error">{saveErrorMessage}</span>
              </InlineError>
              )}
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  onClick={() => void savePreviewKit()}
                  disabled={isSaving || sessionId === null}
                  data-testid="brand-kit-save-button"
                >
                  {isSaving && <Loader2Icon className="animate-spin" />}
                  Save as my brand kit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setPreviewKit(null);
                    setSaveErrorMessage(null);
                  }}
                  disabled={isSaving}
                  data-testid="brand-kit-discard-button"
                >
                  Discard
                </Button>
              </div>
            </section>
          )}

          <section className="flex flex-col gap-3 border-t pt-5">
            <h3 className="text-sm leading-none font-semibold">Active kit</h3>
            {/*
              §14.5c: the way OUT of the scrape-or-nothing dead end. Every
              editor below is gated on a saved row, so a person whose site
              can't be scraped had no path at all — this gives them one, in
              one click, with a kit that says whose brand it is.
            */}
            {!hasSavedKit && (
              <div className="flex flex-col gap-2 rounded-lg border border-dashed p-4">
                <p className="text-sm text-muted-foreground">
                  No brand kit yet. Scan your site above — or start from Flock&apos;s own kit and
                  make it yours. Rename it, recolor it or run a scan later; a scan replaces it
                  outright.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  onClick={() => void startWithDefaultKit()}
                  disabled={sessionId === null || isStartingDefaultKit}
                  data-testid="brand-kit-start-default-button"
                >
                  {isStartingDefaultKit && <Loader2Icon className="animate-spin" />}
                  Start from Flock&apos;s kit
                </Button>
              </div>
            )}
            <BrandKitSummary
              brandKit={activeBrandKit}
              /*
                The badge means "this is not your brand yet" — true both before
                a kit exists (the mock is on screen) and while the seeded
                STARTER kit is untouched. One boolean for one concept, extended
                rather than duplicated: `isStarterKit` is cleared server-side by
                a rename or a scrape, the two gestures that make the kit yours.
              */
              isStarterKit={!hasSavedKit || activeBrandKit.isStarterKit === true}
              onRename={hasSavedKit ? renameActiveKit : undefined}
              onFontsCommit={hasSavedKit ? (fonts) => void commitBrandFonts(fonts) : undefined}
              assetActions={
                hasSavedKit
                  ? {
                      busyKind: busyAssetKind,
                      rehostFailures: assetRehostFailures,
                      onRetry: retryAssetRehost,
                      onRemove: (kind) => void removeAsset(kind),
                    }
                  : undefined
              }
            />
            {reconciliationMessage !== null && (
              <p className="text-sm text-muted-foreground" data-testid="brand-kit-reconciliation">
                {reconciliationMessage}
              </p>
            )}
            {/*
              §6.2: a typed address is an IMPORT into the kit, never a
              reference to somebody else's server. It goes through the same
              automatic rehost a scanned one does, which is what the copy has
              to convey.
            */}
            {hasSavedKit && (
              <form
                className="flex flex-col gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void commitLogoUrl();
                }}
              >
                <label
                  htmlFor="brand-kit-logo-url"
                  className="text-xs font-medium tracking-wide text-muted-foreground"
                >
                  Logo from an image address
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    id="brand-kit-logo-url"
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://your-brand.com/logo.png"
                    value={logoUrlDraft}
                    onChange={(event) => setLogoUrlDraft(event.target.value)}
                    disabled={sessionId === null}
                    data-testid="brand-kit-logo-url-input"
                  />
                  <Button
                    type="submit"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    disabled={sessionId === null || logoUrlDraft.trim().length === 0}
                    data-testid="brand-kit-logo-url-submit"
                  >
                    Use this image
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Replaces the logo above. We import a copy into your kit, so it keeps working even
                  if that address stops.
                </p>
              </form>
            )}
            {assetErrorMessage !== null && (
              <InlineError>
                <span data-testid="brand-kit-asset-error">{assetErrorMessage}</span>
              </InlineError>
            )}
            {hasSavedKit && (
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => void resetToDefault()}
                disabled={isResetting}
                data-testid="brand-kit-reset-button"
              >
                {isResetting && <Loader2Icon className="animate-spin" />}
                Reset to default
              </Button>
            )}
          </section>

          {hasSavedKit && (
            <section className="flex flex-col gap-3 border-t pt-5" data-testid="brand-kit-colors-section">
              <h3 className="text-sm leading-none font-semibold">Colors</h3>
              <p className="text-xs text-muted-foreground">
                We named and grouped what we found on the site. Rename, recolor, regroup — this is
                your palette.
              </p>
              <BrandColorsEditor
                colors={activeBrandKit.colors ?? []}
                isBusy={sessionId === null}
                onCommit={(colors) => void commitBrandColors(colors)}
              />
            </section>
          )}

          {/*
            Themes (v2 §2.1, user-control §14.5b). Placed under Colors on
            purpose: a theme here IS a set of the kit's colors, so the palette
            has to be the thing the user just looked at. The list edits and
            deletes; the builder below it adds.
          */}
          {hasSavedKit && (activeBrandKit.colors ?? []).length > 0 && (
            <section
              className="flex flex-col gap-3 border-t pt-5"
              data-testid="brand-kit-themes-section"
            >
              <h3 className="text-sm leading-none font-semibold">Themes</h3>
              <p className="text-xs text-muted-foreground">
                Edit one to recolor or rename it, or delete one to take it off the theme menu.
                Neither changes how any draft looks until you choose to update it.
              </p>
              <BrandThemeList
                variations={activeBrandKit.variations}
                deletedVariations={activeBrandKit.deletedVariations ?? []}
                colors={activeBrandKit.colors ?? []}
                fonts={activeBrandKit.fonts}
                isBusy={sessionId === null || isThemeWriteBusy}
                onSaveEdit={(variation) => void commitThemeEdit(variation)}
                onSetDeleted={(input) => void commitThemeDeletion(input)}
              />
              <h4 className="mt-2 text-sm leading-none font-semibold">Add a theme</h4>
              <p className="text-xs text-muted-foreground">
                Build one from your palette, or shuffle until something looks right. New themes join
                the theme menu; the ones you already have don&apos;t change.
              </p>
              <BrandThemeBuilder
                colors={activeBrandKit.colors ?? []}
                fonts={activeBrandKit.fonts}
                buttonShape={getButtonShapeFromRadius(
                  activeBrandKit.variations[0]?.globals.buttonBorderRadius,
                )}
                /*
                  Deleted ids are still TAKEN — see BrandThemeBuilder's prop.
                */
                existingVariationIds={[
                  ...activeBrandKit.variations,
                  ...(activeBrandKit.deletedVariations ?? []),
                ].map((variation) => variation.id)}
                isBusy={sessionId === null || isAddingTheme}
                onAdd={(variation) => void commitNewTheme(variation)}
              />
              {/*
                §14.5a: the canvas-wide half of the override indicator. Sits
                in the theme section because that is where the owner asked
                for it, and renders null unless a draft actually overrides
                something — this section is usually just the builder.
              */}
              {isCanvasBoundToMyKit && (
                <BrandThemeOverridesNote drafts={brandStatus?.drafts ?? []} />
              )}
            </section>
          )}

          {/*
            §7.2: the array was extracted, displayed, handed to the agent —
            and unchangeable. This is its edit path.
          */}
          {hasSavedKit && (
            <section
              className="flex flex-col gap-3 border-t pt-5"
              data-testid="brand-kit-social-section"
            >
              <h3 className="text-sm leading-none font-semibold">Social links</h3>
              <p className="text-xs text-muted-foreground">
                What we found on your site. Fix anything wrong — these fill your email footers.
              </p>
              <BrandSocialLinksEditor
                socialLinks={activeBrandKit.socialLinks ?? []}
                isBusy={sessionId === null}
                onCommit={(drafts) => void commitSocialLinks(drafts)}
              />
            </section>
          )}

          {hasSavedKit && (
            <section className="flex flex-col gap-3 border-t pt-5" data-testid="brand-kit-voice-section">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm leading-none font-semibold">Tone of voice</h3>
                {activeBrandKit.toneOfVoice !== undefined && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs text-muted-foreground"
                    onClick={() => void commitToneOfVoice(null)}
                    data-testid="brand-kit-voice-clear"
                  >
                    Clear
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                How your brand writes, so the assistant writes the same way.
              </p>
              <BrandVoiceEditor
                brandName={activeBrandKit.name}
                toneOfVoice={activeBrandKit.toneOfVoice}
                isBusy={sessionId === null}
                onCommit={(draft) => void commitToneOfVoice(draft)}
              />
            </section>
          )}

          {contentErrorMessage !== null && (
            <InlineError>
                <span data-testid="brand-kit-content-error">{contentErrorMessage}</span>
              </InlineError>
          )}

          <section
            className="flex flex-col gap-3 border-t pt-5"
            data-testid="brand-kit-canvas-section"
          >
            <h3 className="text-sm leading-none font-semibold">This canvas</h3>
            {canvasBinding === null ? (
              <>
                <p className="text-sm text-muted-foreground">
                  No brand chosen for this canvas yet. Choosing one doesn&apos;t restyle anything —
                  you pick which drafts update.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  onClick={() => void bindKitToCanvas()}
                  disabled={!hasSavedKit || isBindingBusy || canvasId === null}
                  data-testid="brand-kit-bind-button"
                >
                  {isBindingBusy && <Loader2Icon className="animate-spin" />}
                  Use this kit for the canvas
                </Button>
                {!hasSavedKit && (
                  <p className="text-xs text-muted-foreground">
                    Save a kit first, then choose it here.
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground" data-testid="brand-kit-binding-label">
                  Uses{" "}
                  <span className="font-medium text-foreground">
                    &ldquo;{canvasBinding.name}&rdquo;
                  </span>
                  {isCanvasBoundToMyKit ? " — your kit." : " — a collaborator's kit."}
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setIsOpen(false);
                      setIsApplyPromptOpen(true);
                    }}
                    data-testid="brand-kit-update-drafts-button"
                  >
                    Update drafts…
                  </Button>
                  {!isCanvasBoundToMyKit && hasSavedKit && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void bindKitToCanvas()}
                      disabled={isBindingBusy}
                      data-testid="brand-kit-rebind-button"
                    >
                      {isBindingBusy && <Loader2Icon className="animate-spin" />}
                      Use my kit instead
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void stopUsingOnCanvas()}
                    disabled={isBindingBusy}
                    data-testid="brand-kit-unbind-button"
                  >
                    Stop using
                  </Button>
                </div>
              </>
            )}
            {bindingErrorMessage !== null && (
              <InlineError>
                <span data-testid="brand-kit-binding-error">{bindingErrorMessage}</span>
              </InlineError>
            )}
          </section>
        </SheetBody>
      </SheetContent>
      </Sheet>
    </>
  );
}

interface BrandKitAssetActions {
  busyKind: BrandKitAssetKind | null;
  /*
    Per kind, why copying the asset into our storage failed (if it did).
  */
  rehostFailures: BrandAssetRehostFailures;
  onRetry: (kind: BrandKitAssetKind) => void;
  onRemove: (kind: BrandKitAssetKind) => void;
}

/*
  Sub-label style shared by the card's inner groups (Fonts/Images/Themes).
*/
const KIT_GROUP_LABEL_CLASSNAME = "text-xs font-medium tracking-wide text-muted-foreground";

/*
  The saved kit's name, edited in place. Uncontrolled and keyed by the name
  on screen: a rename from another tab resets the field, and a failed save
  puts the old name back. Commits on blur or Enter.
*/
function BrandKitNameField({
  name,
  rename,
}: {
  name: string;
  rename: (name: string) => Promise<unknown>;
}) {
  const { displayName, status, commit } = useOptimisticRename({ name, rename });
  return (
    <>
      <Input
        key={displayName}
        type="text"
        defaultValue={displayName}
        aria-label="Brand kit name"
        className="h-9 min-w-0 text-sm font-medium"
        onBlur={(event) => {
          const input = event.currentTarget;
          commit(input.value);
          /*
            An empty name is never saved, so the field shows the kit's name again.
          */
          if (input.value.trim().length === 0) {
            input.value = displayName;
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          }
        }}
        data-testid="brand-kit-name-input"
      />
      <RenameSavedCheck status={status} />
    </>
  );
}

/*
  One kit rendered as a card: the name (editable when `onNameCommit` is
  given — the extracted name is only a suggestion), a "Default" badge for
  the mock fallback, source URL, then labeled groups — the heading/body
  fonts (email-safe dropdowns when `onFontsCommit` is given, otherwise the
  stacks shown in themselves), the logo/social-card asset squares (uniform
  1:1 tiles over a transparency checkerboard; click to enlarge in a
  lightbox), social links, and every variation as a ThemeSwatch row — the
  same Aa+circles cue the theme dropdown uses. `assetActions` present = the
  saved-kit context ("In use" status + Remove); absent = preview/default
  context (images only).
*/
function BrandKitSummary({
  brandKit,
  isStarterKit,
  onNameCommit,
  onRename,
  onFontsCommit,
  assetActions,
}: {
  brandKit: BrandKit;
  /*
    True while the kit on screen is not the user's own brand: the mock
    fallback before any row exists, or the seeded Flock STARTER kit before a
    rename or a scrape makes it theirs (§14.5c). Renamed from `isDefaultKit`
    because the concept outgrew the word — it now describes a real, saved,
    fully editable row, not only the read-only fallback.
  */
  isStarterKit: boolean;
  /*
    A local-only name edit (the unsaved scan preview).
  */
  onNameCommit?: (name: string) => void;
  /*
    A saved kit's rename: shown at once, then confirmed with a checkmark.
  */
  onRename?: (name: string) => Promise<unknown>;
  onFontsCommit?: (fonts: BrandKitFonts) => void;
  assetActions?: BrandKitAssetActions;
}) {
  /*
    ONE lightbox per card, pointed at whichever asset square was clicked.
  */
  const [enlargedAsset, setEnlargedAsset] = useState<EnlargedBrandAsset | null>(null);
  const hasAnyAsset = brandKit.logoUrl !== undefined || brandKit.socialImageUrl !== undefined;
  /*
    Source references are additive to the kit contract. This intersection
    keeps the sheet tolerant while older generated Convex types are still in
    a browser bundle; missing fields simply render no reference section.
  */
  const kitWithSourceReferences = brandKit as BrandKit & {
    sourceScreenshot?: BrandSourceScreenshotReference;
    sourceImages?: BrandSourceImageReference[];
  };

  return (
    <div className="flex flex-col gap-4 rounded-lg border p-4">
      <ImageLightbox
        isOpen={enlargedAsset !== null}
        onOpenChange={(isLightboxOpen) => {
          if (!isLightboxOpen) {
            setEnlargedAsset(null);
          }
        }}
        imageUrl={enlargedAsset?.url ?? null}
        title={enlargedAsset?.label ?? ""}
        transparencyTone={enlargedAsset?.transparencyTone}
      />
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          {onRename !== undefined ? (
            <BrandKitNameField name={brandKit.name} rename={onRename} />
          ) : onNameCommit === undefined ? (
            <span className="min-w-0 truncate text-sm font-medium" data-testid="brand-kit-name">
              {brandKit.name}
            </span>
          ) : (
            /*
              Uncontrolled + keyed by the current name: reactive updates (e.g.
              a rename from another tab) reset the field; commits happen on
              blur or Enter.
            */
            <Input
              key={brandKit.name}
              type="text"
              defaultValue={brandKit.name}
              aria-label="Brand kit name"
              className="h-9 min-w-0 text-sm font-medium"
              onBlur={(event) => onNameCommit(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.currentTarget.blur();
                }
              }}
              data-testid="brand-kit-name-input"
            />
          )}
          {isStarterKit && (
            <span
              className="shrink-0 rounded-full border bg-muted px-2 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground"
              title="Flock's own brand, so you have something to work with. Rename it or run a site scan to replace it."
              data-testid="brand-kit-starter-badge"
            >
              Flock starter
            </span>
          )}
        </div>
        {brandKit.sourceUrl !== undefined && (
          <a
            href={brandKit.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="truncate text-xs text-muted-foreground hover:underline"
          >
            {brandKit.sourceUrl}
          </a>
        )}
      </div>
      <BrandSourceReferences
        sourceUrl={brandKit.sourceUrl}
        sourceScreenshot={kitWithSourceReferences.sourceScreenshot}
        sourceImages={kitWithSourceReferences.sourceImages}
        onEnlarge={setEnlargedAsset}
      />
      <div className="flex flex-col gap-1.5">
        <span className={KIT_GROUP_LABEL_CLASSNAME}>Fonts</span>
        {onFontsCommit === undefined ? (
          <dl className="flex flex-col gap-1.5">
            <div className="flex items-baseline gap-3">
              <dt className="w-16 shrink-0 text-xs text-muted-foreground">Heading</dt>
              <dd
                className="min-w-0 truncate text-sm"
                style={{ fontFamily: brandKit.fonts.heading }}
              >
                {brandKit.fonts.heading}
              </dd>
            </div>
            <div className="flex items-baseline gap-3">
              <dt className="w-16 shrink-0 text-xs text-muted-foreground">Body</dt>
              <dd className="min-w-0 truncate text-sm" style={{ fontFamily: brandKit.fonts.body }}>
                {brandKit.fonts.body}
              </dd>
            </div>
          </dl>
        ) : (
          <>
            <BrandFontsEditor fonts={brandKit.fonts} onCommit={onFontsCommit} />
            <p className="text-xs text-muted-foreground">
              Changing a font updates every theme in this kit. Drafts keep their look until you
              choose to update them.
            </p>
          </>
        )}
      </div>
      {hasAnyAsset && (
        <div className="flex flex-col gap-1.5">
          <span className={KIT_GROUP_LABEL_CLASSNAME}>Images</span>
          <div className="grid grid-cols-2 gap-3">
            {brandKit.logoUrl !== undefined && (
              <BrandAssetCard
                kind="logo"
                label="Logo"
                url={brandKit.logoUrl}
                isSaved={isBrandAssetSaved({ brandKit, kind: "logo" })}
                isInUse={getBrandAssetUrlForDocuments({ brandKit, kind: "logo" }) !== null}
                hasCheckerboard
                assetActions={assetActions}
                onEnlarge={() =>
                  setEnlargedAsset(
                    brandKit.logoUrl === undefined
                      ? null
                      : { url: brandKit.logoUrl, label: "Logo", transparencyTone: "light" },
                  )
                }
              />
            )}
            {brandKit.socialImageUrl !== undefined && (
              <BrandAssetCard
                kind="socialCard"
                label="Social card"
                url={brandKit.socialImageUrl}
                isSaved={isBrandAssetSaved({ brandKit, kind: "socialCard" })}
                isInUse={getBrandAssetUrlForDocuments({ brandKit, kind: "socialCard" }) !== null}
                hasCheckerboard={isTransparencyPlausible({ url: brandKit.socialImageUrl })}
                assetActions={assetActions}
                onEnlarge={() =>
                  setEnlargedAsset(
                    brandKit.socialImageUrl === undefined
                      ? null
                      : {
                          url: brandKit.socialImageUrl,
                          label: "Social card",
                          ...(isTransparencyPlausible({ url: brandKit.socialImageUrl })
                            ? { transparencyTone: "light" as const }
                            : {}),
                        },
                  )
                }
              />
            )}
          </div>
          <BrandLogoVariantsRow
            variants={listExtraBrandLogoVariants(brandKit)}
            onEnlarge={setEnlargedAsset}
          />
        </div>
      )}
      {brandKit.colors !== undefined && brandKit.colors.length > 0 && (
        <div className="flex flex-col gap-1.5" data-testid="brand-kit-colors-preview">
          <span className={KIT_GROUP_LABEL_CLASSNAME}>Colors</span>
          <div className="flex flex-wrap items-center gap-2">
            {sortBrandColorsForDisplay(brandKit.colors).map((color) => (
              <span
                key={color.id}
                className="flex items-center gap-1.5 rounded-full border py-0.5 pr-2 pl-1 type-caption text-muted-foreground"
                title={`${color.name} — ${color.hex} (${BRAND_COLOR_CATEGORY_LABELS[color.category].toLowerCase()})`}
              >
                <span
                  className="size-3.5 shrink-0 rounded-full border border-input"
                  style={{ backgroundColor: color.hex }}
                />
                {color.name}
              </span>
            ))}
          </div>
        </div>
      )}
      {brandKit.toneOfVoice !== undefined && brandKit.toneOfVoice.descriptors.length > 0 && (
        <div className="flex flex-col gap-1.5" data-testid="brand-kit-voice-preview">
          <span className={KIT_GROUP_LABEL_CLASSNAME}>Tone of voice</span>
          <span className="text-sm">{brandKit.toneOfVoice.descriptors.join(", ")}</span>
        </div>
      )}
      {brandKit.socialLinks !== undefined && brandKit.socialLinks.length > 0 && (
        <div className="flex flex-col gap-1.5" data-testid="brand-kit-social-links">
          <span className={KIT_GROUP_LABEL_CLASSNAME}>Social links</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {brandKit.socialLinks.map(({ platform, url }) => (
              <a
                key={platform}
                href={url}
                target="_blank"
                rel="noreferrer"
                title={url}
                className="rounded-full border bg-muted px-2 py-0.5 type-badge text-muted-foreground hover:text-foreground"
                data-testid={`brand-kit-social-link-${platform}`}
              >
                {getSocialPlatformLabel(platform)}
              </a>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <span className={KIT_GROUP_LABEL_CLASSNAME}>Themes</span>
        <ul className="flex flex-col">
          {brandKit.variations.map((variation) => (
            <li
              key={variation.id}
              className="flex items-center gap-3 py-2.5"
              data-testid={`brand-kit-variation-${variation.id}`}
            >
              <ThemeSwatch globals={variation.globals} />
              <span className="min-w-0 truncate text-sm">{variation.name}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/*
  Where an asset suggestion points, in friendly words.
*/
function describeAssetSource({ url, isSaved }: { url: string; isSaved: boolean }): string {
  if (isSaved) {
    return "Saved to your kit";
  }
  if (url.startsWith("data:")) {
    return "From the site's HTML";
  }
  try {
    return new URL(url).hostname;
  } catch {
    return "From the site";
  }
}

/*
  The asset the kit card's lightbox shows. `transparencyTone` (the checks
  its tile uses) is set for anything that may be transparent, so the
  lightbox opens on the same checkerboard with a Background control.
*/
interface EnlargedBrandAsset {
  url: string;
  label: string;
  transparencyTone?: "light" | "dark";
}

/*
  The other logo variants the scan found (inverse, mark, footer…), as a small
  row of thumbnails under the Logo card. Evidence only: they never enter a
  document — the Logo card above is the one logo the kit uses. Each sits on
  the transparency checkerboard; a variant made for dark backgrounds gets
  the dark checks so a white logo is visible.
*/
function BrandLogoVariantsRow({
  variants,
  onEnlarge,
}: {
  variants: BrandLogoVariant[];
  onEnlarge: (asset: EnlargedBrandAsset) => void;
}) {
  if (variants.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5" data-testid="brand-kit-logo-variants">
      <span className="text-xs text-muted-foreground">Other logo versions from the site</span>
      <ul className="flex flex-wrap gap-2">
        {variants.map((variant) => {
          const label = getBrandLogoVariantLabel(variant);
          return (
            <li key={variant.url} className="flex w-16 flex-col items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  onEnlarge({
                    url: variant.url,
                    label,
                    transparencyTone: variant.background === "dark" ? "dark" : "light",
                  })
                }
                aria-label={`View ${label.toLowerCase()} larger`}
                title={label}
                className="flex size-16 cursor-zoom-in overflow-hidden rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <TransparentImagePreview
                  src={variant.url}
                  alt=""
                  tone={variant.background === "dark" ? "dark" : "light"}
                  className="size-full p-2"
                />
              </button>
              <span className="w-full truncate text-center type-caption text-muted-foreground">
                {label}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/*
  One kit asset (§8.1) as a uniform grid tile: a 1:1 square with the image
  contain-fit inside over a transparency checkerboard (the wide social card
  letterboxes, the square-ish logo fills — the tiles stay identical side by
  side), then the label, an "In use" status and the source line; in the
  saved-kit context also [Remove]. Clicking the square opens the lightbox.

  There is no confirm button (owner, 2026-12): the asset is in use as soon as
  the kit is saved. The only other states are the brief moment an inline SVG
  is still being copied into our storage ("Saving…") and a copy that failed
  ("Not in use", with the reason and Try again).
*/
function BrandAssetCard({
  kind,
  label,
  url,
  isSaved,
  isInUse,
  hasCheckerboard,
  assetActions,
  onEnlarge,
}: {
  kind: BrandKitAssetKind;
  label: string;
  url: string;
  isSaved: boolean;
  /*
    True when documents use this asset (getBrandAssetUrlForDocuments).
  */
  isInUse: boolean;
  hasCheckerboard?: boolean;
  assetActions?: BrandKitAssetActions;
  onEnlarge: () => void;
}) {
  const isBusy = assetActions?.busyKind === kind;
  const isAnotherAssetBusy =
    assetActions !== undefined && assetActions.busyKind !== null && !isBusy;
  const rehostFailure = isInUse ? undefined : assetActions?.rehostFailures[kind];
  return (
    <div
      className="flex min-w-0 flex-col overflow-hidden rounded-lg border"
      data-testid={`brand-kit-asset-${kind}`}
    >
      <button
        type="button"
        onClick={onEnlarge}
        aria-label={`View ${label.toLowerCase()} larger`}
        className="group relative flex aspect-square w-full cursor-zoom-in overflow-hidden bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <TransparentImagePreview
          src={url}
          alt=""
          hasCheckerboard={hasCheckerboard === true}
          className="size-full p-4"
          imageTestId={`brand-kit-asset-${kind}-image`}
        />
        <span className="absolute right-2 bottom-2 flex size-6 items-center justify-center rounded-md bg-background/80 text-muted-foreground opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          <ZoomInIcon className="size-3.5" />
        </span>
      </button>
      <div className="flex min-w-0 flex-col gap-1 border-t p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium">{label}</span>
          {assetActions !== undefined && (
            <span
              className={
                isInUse
                  ? "flex shrink-0 items-center gap-1 rounded-full border border-success/40 bg-success/10 px-2 py-0.5 type-badge text-success"
                  : "flex shrink-0 items-center gap-1 rounded-full border bg-muted px-2 py-0.5 type-badge text-muted-foreground"
              }
              data-testid={`brand-kit-asset-${kind}-chip`}
            >
              {isInUse && <CheckIcon className="size-3" />}
              {!isInUse && rehostFailure === undefined && (
                <Loader2Icon className="size-3 animate-spin" />
              )}
              {isInUse ? "In use" : rehostFailure === undefined ? "Saving…" : "Not in use"}
            </span>
          )}
        </div>
        <span className="truncate text-xs text-muted-foreground">
          {describeAssetSource({ url, isSaved })}
        </span>
        {rehostFailure !== undefined && (
          <span className="text-xs text-destructive" data-testid={`brand-kit-asset-${kind}-error`}>
            {rehostFailure}
          </span>
        )}
        {assetActions !== undefined && (
          <div className="mt-1 flex items-center gap-1">
            {rehostFailure !== undefined && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => assetActions.onRetry(kind)}
                disabled={isBusy || isAnotherAssetBusy}
                data-testid={`brand-kit-asset-${kind}-retry`}
              >
                Try again
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-muted-foreground"
              onClick={() => assetActions.onRemove(kind)}
              disabled={isBusy || isAnotherAssetBusy}
              data-testid={`brand-kit-asset-${kind}-remove`}
            >
              {isBusy && <Loader2Icon className="animate-spin" />}
              Remove
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
