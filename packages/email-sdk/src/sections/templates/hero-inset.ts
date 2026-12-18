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
  `hero-inset` — an editorial lead: on the theme's tinted "band" surface, a
  left-aligned eyebrow and display headline come first, then the photo inset
  inside the band's margins with softly rounded corners, then one line and
  one CTA. The band shows around the photo like a mat around a print, which
  is how 11 of the 55 emails in the 2026-12-15 Email Love audit framed their
  lead, against Flock's edge-to-edge `hero`.

  Its params are hero-overlay's, word for word, so a lead moves between them
  without losing copy.
*/

const HERO_INSET_HEADLINE_FONT_SIZE = 48;

export const heroInsetParamsSchema = z
  .strictObject({
    eyebrow: z
      .string()
      .min(1)
      .optional()
      .describe('Optional short label above the headline, in tracked capitals (e.g. "New season"). Omit for none.'),
    headline: z
      .string()
      .min(1)
      .default("Made for the long way round")
      .describe("The display headline above the photo. Keep it short: three to seven words."),
    body: z
      .string()
      .min(1)
      .default("Our new collection is out now, built to go further.")
      .describe("One or two short sentences under the photo."),
    imageAlt: z
      .string()
      .min(1)
      .default("Hero photograph")
      .describe("Describes the inset photo (required for accessibility)."),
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
  .describe("Inset hero content: optional eyebrow, headline, one photo, one line and one CTA.");

export const heroInsetTemplate = defineSectionTemplate({
  id: "hero-inset",
  name: "Inset hero",
  category: "hero",
  useWhen: "Headline above a matted photo.",
  paramsSchema: heroInsetParamsSchema,
  contentRequirements: {
    copyParams: ["headline", "body"],
    listParams: [],
    imageCount: 1,
  },
  previewParams: { eyebrow: "New season", ctaLabel: "Shop the collection", ctaHref: "https://example.com" },
  modelFacingParamsSchema: heroInsetParamsSchema.omit({ imageSrc: true }),
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    composer.setSurface({ surface: "band", spacing: "roomy" });
    if (params.eyebrow !== undefined) {
      composer.addLeaf(eyebrowLeaf({ content: params.eyebrow, textAlign: "left" }));
    }
    composer.addLeaf(
      displayHeadlineLeaf({ content: params.headline, textAlign: "left", fontSize: HERO_INSET_HEADLINE_FONT_SIZE }),
    );
    composer.addLeaf({
      kind: "image",
      src: resolveImageSrc({ src: params.imageSrc, width: 1200, height: 800 }),
      alt: params.imageAlt,
      /*
        As wide as the band's copy (600 less the 24px margins), so a small
        source still fills the mat instead of sitting as a thumbnail under
        a full-width headline. A fixed width also keeps Outlook, which
        ignores max-width, inside the band.
      */
      width: 552,
      aspect: "3:2",
      shape: "soft",
    });
    composer.addLeaf(leadLeaf({ content: params.body, textAlign: "left" }));
    if (params.ctaLabel !== undefined && params.ctaHref !== undefined) {
      composer.addLeaf({ kind: "button", label: params.ctaLabel, href: params.ctaHref, align: "left" });
    }
    return composer.finish();
  },
});
