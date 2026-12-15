import { z } from "zod";
import {
  createSectionComposer,
  displayHeadlineLeaf,
  eyebrowLeaf,
  imageSrcParamSchema,
  leadLeaf,
  resolveImageSrc,
  type LeafSpec,
} from "../build-helpers";
import { defineSectionTemplate } from "../types";

/*
  `hero-arch` — the lead on a block of brand color: an arch-topped photo on
  the left, and beside it an optional eyebrow, a display headline, one line
  and one CTA, all left aligned. The section sits on the theme's "inverse"
  surface, so the panel is the deep brand color and the renderer picks the
  readable ink for it; the template names no color of its own.

  The arch is the image block's own one-click shape (plain border-radius),
  so Word-engine Outlook shows a rectangle and every other client the arch.
*/

/*
  The headline column's measure: 55% of the 552px content width, less half
  the 24px column gutter.
*/
const HERO_ARCH_HEADLINE_MEASURE = 291;
const HERO_ARCH_HEADLINE_FONT_SIZE = 44;

export const heroArchParamsSchema = z
  .strictObject({
    eyebrow: z
      .string()
      .min(1)
      .optional()
      .describe('Optional short label above the headline, in tracked capitals (e.g. "New season"). Omit for none.'),
    headline: z
      .string()
      .min(1)
      .default("Made for slow mornings")
      .describe("The headline beside the photo. Keep it short: two to six words."),
    body: z
      .string()
      .min(1)
      .default("Small-batch, roasted every Tuesday and at your door by Friday.")
      .describe("One or two short sentences under the headline."),
    imageAlt: z
      .string()
      .min(1)
      .default("Lifestyle photograph")
      .describe("Describes the arch-shaped photo (required for accessibility)."),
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
  .describe("Arch hero content: optional eyebrow, headline, one line, one photo and one CTA.");

export const heroArchTemplate = defineSectionTemplate({
  id: "hero-arch",
  name: "Arch hero on color",
  category: "hero",
  useWhen: "Lead on a brand-color panel: an arch photo beside a short headline and CTA.",
  paramsSchema: heroArchParamsSchema,
  contentRequirements: {
    copyParams: ["headline", "body"],
    listParams: [],
    imageCount: 1,
  },
  previewParams: { eyebrow: "New season", ctaLabel: "Shop the roast", ctaHref: "https://example.com" },
  modelFacingParamsSchema: heroArchParamsSchema.omit({ imageSrc: true }),
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    composer.setSurface({ surface: "inverse", spacing: "roomy" });
    const copyLeaves: LeafSpec[] = [
      ...(params.eyebrow !== undefined ? [eyebrowLeaf({ content: params.eyebrow, textAlign: "left" })] : []),
      displayHeadlineLeaf({
        content: params.headline,
        textAlign: "left",
        fontSize: HERO_ARCH_HEADLINE_FONT_SIZE,
        measure: HERO_ARCH_HEADLINE_MEASURE,
      }),
      leadLeaf({ content: params.body, textAlign: "left" }),
      ...(params.ctaLabel !== undefined && params.ctaHref !== undefined
        ? [{ kind: "button" as const, label: params.ctaLabel, href: params.ctaHref, align: "left" as const }]
        : []),
    ];
    composer.addColumns([
      {
        widthPercent: 45,
        verticalAlign: "middle",
        leaves: [
          {
            kind: "image",
            src: resolveImageSrc({ src: params.imageSrc, width: 800, height: 1000 }),
            alt: params.imageAlt,
            shape: "arch-top",
          },
        ],
      },
      { widthPercent: 55, verticalAlign: "middle", leaves: copyLeaves },
    ]);
    return composer.finish();
  },
});
