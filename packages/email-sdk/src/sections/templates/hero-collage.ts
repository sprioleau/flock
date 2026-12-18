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
  `hero-collage` — two photos set as an offset collage, then the type: a
  tall soft-cornered portrait on the left and a round photo on the right,
  dropped lower so the pair reads as arranged rather than gridded. Under
  them a left-aligned eyebrow, display headline, one line and one CTA.

  The offset is a spacer above the round photo, so it survives every client;
  the shapes are the image block's own (border-radius), so Word-engine
  Outlook shows two rectangles in the same places.
*/

/*
  How far the round photo drops below the top of the portrait.
*/
const COLLAGE_OFFSET_PX = 72;

export const heroCollageParamsSchema = z
  .strictObject({
    eyebrow: z
      .string()
      .min(1)
      .optional()
      .describe('Optional short label above the headline, in tracked capitals (e.g. "Just landed"). Omit for none.'),
    headline: z
      .string()
      .min(1)
      .default("Two ways to wear it")
      .describe("The headline under the collage. Keep it short: two to six words."),
    body: z
      .string()
      .min(1)
      .default("Same easy fit, now in a warmer weave and two new colors.")
      .describe("One or two short sentences under the headline."),
    imageAlt: z
      .string()
      .min(1)
      .default("Lifestyle photograph")
      .describe("Describes the larger, portrait photo (required for accessibility)."),
    imageSrc: imageSrcParamSchema,
    secondImageAlt: z
      .string()
      .min(1)
      .default("Product photograph")
      .describe("Describes the smaller, round photo: ideally a different subject or angle from the first."),
    secondImageSrc: imageSrcParamSchema,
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
  .describe("Collage hero content: two photos, optional eyebrow, headline, one line and one CTA.");

export const heroCollageTemplate = defineSectionTemplate({
  id: "hero-collage",
  name: "Two-photo collage hero",
  category: "hero",
  useWhen: "Lead with two photos in an offset collage, then a short headline and CTA.",
  paramsSchema: heroCollageParamsSchema,
  contentRequirements: {
    copyParams: ["headline", "body"],
    listParams: [],
    imageCount: 2,
  },
  previewParams: { eyebrow: "Just landed", ctaLabel: "Shop the collection", ctaHref: "https://example.com" },
  modelFacingParamsSchema: heroCollageParamsSchema.omit({ imageSrc: true, secondImageSrc: true }),
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    composer.addLeaf({ kind: "spacer", height: 8 });
    composer.addColumns([
      {
        widthPercent: 58,
        verticalAlign: "top",
        leaves: [
          {
            kind: "image",
            src: resolveImageSrc({ src: params.imageSrc, width: 800, height: 1000 }),
            alt: params.imageAlt,
            shape: "soft",
            aspect: "4:5",
          },
        ],
      },
      {
        widthPercent: 42,
        verticalAlign: "top",
        leaves: [
          { kind: "spacer", height: COLLAGE_OFFSET_PX },
          {
            kind: "image",
            src: resolveImageSrc({ src: params.secondImageSrc, width: 600, height: 600 }),
            alt: params.secondImageAlt,
            shape: "circle",
          },
        ],
      },
    ]);
    composer.addLeaf({ kind: "spacer", height: 16 });
    if (params.eyebrow !== undefined) {
      composer.addLeaf(eyebrowLeaf({ content: params.eyebrow, textAlign: "left" }));
    }
    composer.addLeaf(displayHeadlineLeaf({ content: params.headline, textAlign: "left" }));
    composer.addLeaf(leadLeaf({ content: params.body, textAlign: "left" }));
    if (params.ctaLabel !== undefined && params.ctaHref !== undefined) {
      composer.addLeaf({ kind: "button", label: params.ctaLabel, href: params.ctaHref, align: "left" });
    }
    return composer.finish();
  },
});
