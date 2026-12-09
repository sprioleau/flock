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
  `headline-product` — headline first, then the product: a tracked caps
  eyebrow, an oversized headline on the plain ground, one large product
  image under it, then a short line and one CTA. The type leads and the
  packshot answers it, the reverse of `hero`'s photo-then-text stack.
*/

export const headlineProductParamsSchema = z
  .strictObject({
    eyebrow: z
      .string()
      .min(1)
      .optional()
      .describe('Optional short label above the headline, shown in tracked capitals (e.g. "Just landed"). Omit for none.'),
    headline: z
      .string()
      .min(1)
      .default("The everyday, rebuilt")
      .describe("The oversized headline above the product. Keep it short: two to six words."),
    body: z
      .string()
      .min(1)
      .default("Lighter, warmer and made to last. Available now in four colors.")
      .describe("One short line under the product image."),
    imageAlt: z
      .string()
      .min(1)
      .default("Product photograph")
      .describe("Describes the product image (required for accessibility)."),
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
  .describe("Headline-first product content: optional eyebrow, headline, product image, short line and one CTA.");

export const headlineProductTemplate = defineSectionTemplate({
  id: "headline-product",
  name: "Headline then product",
  category: "hero",
  useWhen:
    "Lead with an oversized headline and let one large product image answer it, followed by a short line and a single CTA button.",
  paramsSchema: headlineProductParamsSchema,
  contentRequirements: {
    copyParams: ["headline", "body"],
    listParams: [],
    imageCount: 1,
  },
  previewParams: { eyebrow: "Just landed", ctaLabel: "Shop the new runner", ctaHref: "https://example.com" },
  modelFacingParamsSchema: headlineProductParamsSchema.omit({ imageSrc: true }),
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    composer.addLeaf({ kind: "spacer", height: 24 });
    if (params.eyebrow !== undefined) {
      composer.addLeaf(eyebrowLeaf({ content: params.eyebrow, textAlign: "center" }));
    }
    composer.addLeaf(displayHeadlineLeaf({ content: params.headline, textAlign: "center" }));
    composer.addLeaf({
      kind: "image",
      src: resolveImageSrc({ src: params.imageSrc, width: 1200, height: 1000 }),
      alt: params.imageAlt,
    });
    composer.addLeaf(leadLeaf({ content: params.body, textAlign: "center" }));
    if (params.ctaLabel !== undefined && params.ctaHref !== undefined) {
      composer.addLeaf({ kind: "button", label: params.ctaLabel, href: params.ctaHref, align: "center" });
    }
    composer.addLeaf({ kind: "spacer", height: 16 });
    return composer.finish();
  },
});
