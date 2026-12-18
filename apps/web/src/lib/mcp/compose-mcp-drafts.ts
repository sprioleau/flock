import {
  buildComposedDrafts,
  chooseOverlayLeads,
  cropPlainBackdropsToSubject,
  getShouldLeadOnPanel,
  guardOperationImageCrops,
  keepLeadImageProportion,
  resolveCreateDraftCommand,
  settleImageMasks,
  type ComposedDraft,
  type CreateDraftInput,
  type EmailDocument,
  type Operation,
} from "@flock/email-sdk";
import type { BrandKit } from "@/lib/brand-kit";
import { applyBrandWebFontsToOps } from "@/lib/brand-kit-web-fonts";
import { deriveBrandCompositionTreatment } from "@/components/studio/drafts/brand-composition-treatment";
import { readDefaultBrandThemeGlobals } from "@/components/studio/drafts/theme-candidates";
import { buildMcpImagePool, fillBrandImagesInOps, type DescribedLibraryImage } from "./brand-images";
import {
  buildImageAspects,
  collectCallerPhotoUrls,
  listPlainBackdropPhotos,
  measureBrandPhotos,
  type MeasureImageHeader,
} from "./brand-photo-facts";

/*
  The drafts create_email_drafts writes, composed and filled, without the
  Convex round trips around them (tools.ts creates the documents and applies
  these ops). Kept apart so the whole composition can be run and checked
  locally on real inputs.

  Order matters:
  1. Measure the photos with no stored size (brand-photo-facts.ts).
  2. Decide whether there are photos at all: the kit's real photos (logos,
     icons and specks left out), the caller's library and every photo the
     caller set in any of the drafts. Only then does composition give a
     text-only draft a photo slot (rule 7). Batch 03's Patagonia and PERC
     kits have no scanned photos, so PERC C and Patagonia C stayed text
     only although their sibling drafts carried the caller's photos.
  3. Compose, then fill each draft from that pool, with the caller's photos
     from sibling drafts offered after the kit's.
  3b. A lone draft whose filled lead photo asks for no treatment of its own
     is composed again on the color panel lead (sdk image-masks,
     getShouldLeadOnPanel). A set's first draft is on the panel already.
  4. With the real photos in place, set the lead's type on its photo where
     the photo's safe zone allows it (one draft of the set at most).
  5. Crop a banner-shaped lead photo to a hero proportion, now that the
     caller's lead photo has a known size too.
  6. Keep a mask only where it suits its photos, in one section at most,
     offering it first to the templates whose shape is the template
     (hero-arch, circle-list, quote-portrait: sdk actions/image-masks).
  7. Show a product shot on a plain backdrop cropped in to the product
     (sdk actions/subject-crop), then guard every crop.
  8. Load the kit's web fonts and put them first in the stacks.
*/
export interface McpDraftPlan {
  plan: ComposedDraft;
  ops: Operation[];
}

export async function composeMcpDrafts({
  seedDoc,
  drafts,
  brandKit,
  libraryImages,
  measure,
  safeZones,
}: {
  seedDoc: EmailDocument;
  drafts: NonNullable<CreateDraftInput["drafts"]>;
  brandKit: BrandKit | null;
  libraryImages: readonly DescribedLibraryImage[];
  measure?: MeasureImageHeader;
  safeZones?: Parameters<typeof guardOperationImageCrops>[0]["safeZones"];
}): Promise<McpDraftPlan[]> {
  const command = resolveCreateDraftCommand({ drafts });
  const callerPhotos = collectCallerPhotoUrls(drafts);
  const imageFacts = await measureBrandPhotos({
    brandKit,
    callerPhotoUrls: callerPhotos,
    ...(measure === undefined ? {} : { measure }),
  });
  const availablePhotos = buildMcpImagePool({
    ops: [],
    brandKit,
    libraryImages,
    imageFacts,
    siblingPhotos: callerPhotos,
  }).photos;
  const themeGlobals =
    brandKit === null ? undefined : (readDefaultBrandThemeGlobals({ brandKit, sourceGlobals: null }) ?? undefined);
  const brandTreatment = brandKit === null ? null : deriveBrandCompositionTreatment(brandKit);
  /*
    The kit's palette, so a panel that would paint white on a page that is
    itself a color takes a brand color instead (sdk composition-color).
  */
  const paletteColors = (brandKit?.colors ?? []).map((color) => color.hex);
  const imageAspects = buildImageAspects({ brandKit, imageFacts });
  const zones = safeZones ?? new Map();
  const plainBackdropSrcs = listPlainBackdropPhotos({ imageFacts, safeZones: zones });
  function composeAndFill(shouldPreferSinglePanelLead: boolean) {
    const composedDrafts = buildComposedDrafts({
      sourceDoc: seedDoc,
      command,
      shouldCarryOverSourceCopy: false,
      hasBrandPhotos: availablePhotos.length > 0,
      photoCount: availablePhotos.length,
      paletteColors,
      shouldPreferSinglePanelLead,
      ...(themeGlobals === undefined ? {} : { themeGlobals }),
      ...(brandTreatment === null ? {} : { brandTreatment }),
    });
    const filledDrafts = composedDrafts.map((plan) =>
      fillBrandImagesInOps({
        ops: plan.ops,
        brandKit,
        libraryImages,
        imageFacts,
        siblingPhotos: callerPhotos,
        addedPhotoSectionIds: plan.addedPhotoSectionIds,
        ...(themeGlobals?.contentBackgroundColor === undefined
          ? {}
          : { contentBackgroundColor: themeGlobals.contentBackgroundColor }),
      }),
    );
    return { composedDrafts, filledDrafts };
  }
  /*
    A lone draft opens on the color panel when its filled photo asks for no
    treatment of its own (type on a calm photo, a banner crop, a subject
    crop): composed once as planned, then again with the panel (step 3b).
  */
  let attempt = composeAndFill(false);
  if (
    attempt.filledDrafts.length === 1 &&
    getShouldLeadOnPanel({ ops: attempt.filledDrafts[0]!, safeZones: zones, imageAspects, plainBackdropSrcs })
  ) {
    attempt = composeAndFill(true);
  }
  const composed = attempt.composedDrafts;
  const filled = chooseOverlayLeads({ drafts: attempt.filledDrafts, safeZones: zones });
  return composed.map((plan, index) => {
    const proportioned = keepLeadImageProportion({
      ops: filled[index]!,
      imageAspects,
      ...(safeZones === undefined ? {} : { safeZones }),
    });
    const masked = settleImageMasks({
      /*
        No brand kit field records the brand's own picture treatment yet:
        when one does, pass it here as `treatment` (BrandImageTreatment).
      */
      safeZones: zones,
      sectionTemplateIds: plan.sectionTemplateIds,
      ops: proportioned,
    });
    const cropped = cropPlainBackdropsToSubject({ ops: masked, safeZones: zones, plainBackdropSrcs });
    const guarded = guardOperationImageCrops({ safeZones: zones, ops: cropped });
    /*
      8. The kit's web fonts: root web fonts loaded, the brand font first in
         the theme's stacks (lib/brand-kit-web-fonts.ts). Unchanged for a kit
         without them.
    */
    return {
      plan,
      ops:
        brandKit === null
          ? guarded
          : applyBrandWebFontsToOps({ ops: guarded, fonts: brandKit.fonts, webFonts: brandKit.webFonts }),
    };
  });
}
