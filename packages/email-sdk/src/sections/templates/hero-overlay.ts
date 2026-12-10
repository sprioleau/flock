import { z } from "zod";
import {
  createSectionComposer,
  displayHeadlineLeaf,
  eyebrowLeaf,
  imageSrcParamSchema,
  leadLeaf,
  resolveImageSrc,
} from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `hero-overlay` — type set directly on a full-bleed photo: the section is
  painted with the image as a `cover` background under a dark scrim, and a
  tracked caps eyebrow, a display headline, one line of support copy and one
  CTA sit on top of it.

  THE ONE STRUCTURAL COLOR IN THE CATALOG. Every other template takes all of
  its colors from the theme. Here the text does not sit on the theme's
  content background but on a photo the theme never saw, so the theme's ink
  (dark on a light theme) would vanish into it. The scrim and the ink are
  therefore a fixed pair chosen for each other: black at 0.55 under white
  type. Where a client drops background images the renderer shows the solid
  scrim color instead, and white still reads on black.
*/

export const HERO_OVERLAY_SCRIM = { color: "#000000", opacity: 0.55 } as const;
export const HERO_OVERLAY_INK = "#ffffff";

export const heroOverlayParamsSchema = z
  .strictObject({
    eyebrow: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Optional short label above the headline, shown in tracked capitals (e.g. "New season"). Omit for none.',
      ),
    headline: z
      .string()
      .min(1)
      .default("Made for the long way round")
      .describe("The display headline set on the photo. Keep it short: three to seven words."),
    body: z
      .string()
      .min(1)
      .default("Our new collection is out now, built to go further.")
      .describe("One line of support copy under the headline."),
    imageAlt: z
      .string()
      .min(1)
      .default("Hero photograph")
      .describe("Describes the background photo. Pick a photo with calm space for the type."),
    imageSrc: imageSrcParamSchema,
    ctaLabel: z
      .string()
      .min(1)
      .optional()
      .describe("The call-to-action button's visible label (plain text). Omit, with ctaHref, for no button."),
    ctaHref: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The call-to-action button's destination: an absolute URL, mailto:, or merge tag. There is no default; without one there is no button.",
      ),
  })
  .describe("Overlay hero content: optional eyebrow, headline and support line on a photo, plus one CTA.");

export const heroOverlayTemplate = defineSectionTemplate({
  id: "hero-overlay",
  name: "Hero on photo",
  category: "hero",
  useWhen:
    "Occasionally lead with type set directly on a calm full-bleed photo under a dark scrim: an optional caps eyebrow, a short large headline, one support line and one CTA button, used sparingly since a strong photo above the headline (hero) is often better.",
  paramsSchema: heroOverlayParamsSchema,
  /*
    As `hero`: the headline and its support line are the substance.
  */
  contentRequirements: {
    copyParams: ["headline", "body"],
    listParams: [],
    imageCount: 1,
  },
  previewParams: { eyebrow: "New season", ctaLabel: "Shop the collection", ctaHref: "https://example.com" },
  /*
    imageSrc is for programmatic callers only — never for the model.
  */
  modelFacingParamsSchema: heroOverlayParamsSchema.omit({ imageSrc: true }),
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    composer.setBackgroundPhoto({
      url: resolveImageSrc({ src: params.imageSrc, width: 1200, height: 900 }),
      overlay: { ...HERO_OVERLAY_SCRIM },
    });
    /*
      The "spacious" spacing role gives the photo room to show above and
      below the type, scaled from the theme's base spacing.
    */
    composer.setSurface({ spacing: "spacious" });
    if (params.eyebrow !== undefined) {
      composer.addLeaf(eyebrowLeaf({ content: params.eyebrow, textAlign: "center", textColor: HERO_OVERLAY_INK }));
    }
    composer.addLeaf(displayHeadlineLeaf({ content: params.headline, textAlign: "center", textColor: HERO_OVERLAY_INK }));
    composer.addLeaf(leadLeaf({ content: params.body, textAlign: "center", textColor: HERO_OVERLAY_INK }));
    if (params.ctaLabel !== undefined && params.ctaHref !== undefined) {
      composer.addLeaf({ kind: "spacer", height: 8 });
      composer.addLeaf({ kind: "button", label: params.ctaLabel, href: params.ctaHref, align: "center" });
    }
    return composer.finish();
  },
});
