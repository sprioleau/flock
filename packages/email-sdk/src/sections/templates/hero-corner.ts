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
import { HERO_OVERLAY_INK, HERO_OVERLAY_SCRIM } from "./hero-overlay";

/*
  `hero-corner` — a full-bleed photo with the type anchored in its lower-left
  corner: left aligned, in a column about three-fifths wide, below a tall
  stretch of open photo. Where `hero-overlay` centres the words over the
  middle of the picture (and over whatever face is there), this keeps the
  upper part and the right side of the photo clear.

  Like `hero-overlay` it paints the photo behind a scrim, so its ink is the
  one color it may set; the scrim decides what reads, not the theme.
*/

/*
  Open photo above the type.
*/
const CORNER_PHOTO_HEADROOM_PX = 180;
/*
  The type column's measure: 62% of the 552px content width, less half the
  24px column gutter.
*/
const CORNER_HEADLINE_MEASURE = 330;
const CORNER_HEADLINE_FONT_SIZE = 44;

export const heroCornerParamsSchema = z
  .strictObject({
    eyebrow: z
      .string()
      .min(1)
      .optional()
      .describe('Optional short label above the headline, in tracked capitals (e.g. "New season"). Omit for none.'),
    headline: z
      .string()
      .min(1)
      .default("Out past the trailhead")
      .describe("A short headline set on the photo: two to six words, under about 40 characters."),
    body: z
      .string()
      .min(1)
      .default("Layers that pack small and keep up all day.")
      .describe("One short line under the headline."),
    imageAlt: z
      .string()
      .min(1)
      .default("Hero photograph")
      .describe("Describes the background photo. Pick one whose subject sits up and to the right, clear of the type."),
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
  .describe("Corner hero content: optional eyebrow, short headline and line on a photo, plus one CTA.");

export const heroCornerTemplate = defineSectionTemplate({
  id: "hero-corner",
  name: "Photo hero, corner type",
  category: "hero",
  useWhen: "Lead with a full-bleed photo and short type anchored bottom-left, clear of faces.",
  paramsSchema: heroCornerParamsSchema,
  contentRequirements: {
    copyParams: ["headline", "body"],
    listParams: [],
    imageCount: 1,
  },
  previewParams: { eyebrow: "New season", ctaLabel: "Shop the layers", ctaHref: "https://example.com" },
  modelFacingParamsSchema: heroCornerParamsSchema.omit({ imageSrc: true }),
  build: ({ params, random }) => {
    const composer = createSectionComposer(random);
    composer.setBackgroundPhoto({
      url: resolveImageSrc({ src: params.imageSrc, width: 1200, height: 900 }),
      overlay: { ...HERO_OVERLAY_SCRIM },
    });
    composer.setSurface({ spacing: "spacious" });
    composer.addLeaf({ kind: "spacer", height: CORNER_PHOTO_HEADROOM_PX });
    const copyLeaves: LeafSpec[] = [
      ...(params.eyebrow !== undefined
        ? [eyebrowLeaf({ content: params.eyebrow, textAlign: "left", textColor: HERO_OVERLAY_INK })]
        : []),
      displayHeadlineLeaf({
        content: params.headline,
        textAlign: "left",
        textColor: HERO_OVERLAY_INK,
        fontSize: CORNER_HEADLINE_FONT_SIZE,
        measure: CORNER_HEADLINE_MEASURE,
      }),
      leadLeaf({ content: params.body, textAlign: "left", textColor: HERO_OVERLAY_INK }),
      ...(params.ctaLabel !== undefined && params.ctaHref !== undefined
        ? [{ kind: "button" as const, label: params.ctaLabel, href: params.ctaHref, align: "left" as const }]
        : []),
    ];
    composer.addColumns([
      { widthPercent: 62, verticalAlign: "bottom", leaves: copyLeaves },
      { widthPercent: 38, verticalAlign: "bottom", leaves: [{ kind: "spacer", height: 1 }] },
    ]);
    return composer.finish();
  },
});
