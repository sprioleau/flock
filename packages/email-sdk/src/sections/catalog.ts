import { articleTemplate } from "./templates/article";
import { codeSampleTemplate } from "./templates/code-sample";
import { comparisonTemplate } from "./templates/comparison";
import { ctaTemplate } from "./templates/cta";
import { featureColumnsTemplate } from "./templates/feature-columns";
import { featureListTemplate } from "./templates/feature-list";
import { footerTemplate } from "./templates/footer";
import { footerDetailedTemplate } from "./templates/footer-detailed";
import { footerSocialTemplate } from "./templates/footer-social";
import { headerTemplate } from "./templates/header";
import { headerCenteredTemplate } from "./templates/header-centered";
import { headlineProductTemplate } from "./templates/headline-product";
import { heroTemplate } from "./templates/hero";
import { heroOverlayTemplate } from "./templates/hero-overlay";
import { heroArchTemplate } from "./templates/hero-arch";
import { heroCollageTemplate } from "./templates/hero-collage";
import { heroCornerTemplate } from "./templates/hero-corner";
import { heroInsetTemplate } from "./templates/hero-inset";
import { heroTypeTemplate } from "./templates/hero-type";
import { heroSplitTemplate } from "./templates/hero-split";
import { imageGalleryTemplate } from "./templates/image-gallery";
import { imageMosaicFlipTemplate, imageMosaicTemplate } from "./templates/image-mosaic";
import { numberedGridTemplate } from "./templates/numbered-grid";
import { statsGridTemplate } from "./templates/stats-grid";
import { deadlineCardsTemplate } from "./templates/deadline-cards";
import { imageRowsTemplate } from "./templates/image-rows";
import { imageTrioTemplate } from "./templates/image-trio";
import { circleListTemplate } from "./templates/circle-list";
import { linkIndexTemplate } from "./templates/link-index";
import { stepsTemplate } from "./templates/steps";
import { letterTemplate } from "./templates/letter";
import { offerTemplate } from "./templates/offer";
import { pricingTemplate } from "./templates/pricing";
import { productTemplate } from "./templates/product";
import { productGridTemplate } from "./templates/product-grid";
import { quoteBandTemplate } from "./templates/quote-band";
import { quotePortraitTemplate } from "./templates/quote-portrait";
import { statsTemplate } from "./templates/stats";
import { testimonialTemplate } from "./templates/testimonial";
import { testimonialColumnsTemplate } from "./templates/testimonial-columns";
import type { SectionTemplate } from "./types";

/*
  SECTION CATALOG v2 (Phase 7.2 seeded eight; §10 gallery expansion added ten
  variations) — patterns translated from the React Email components taxonomy
  (react.email/components, MIT; structural/visual reference only — every
  builder emits our own theme-native blocks). The 2026-12-09 type-led set
  (hero-overlay, headline-product, letter, quote-band) adds the display type
  scale, type on photos and shaped imagery. The 2026-12-11 commerce set
  (offer, product-grid, comparison) adds a shoppable grid, a side-by-side
  comparison and a coded offer. The 2026-12-15 picture-led set (hero-arch,
  hero-collage, hero-corner, image-trio, image-rows, quote-portrait) adds
  shaped photos, color panels and corner-anchored type. The 2026-12-15
  Email Love audit set (hero-inset, hero-type, circle-list, steps,
  link-index) adds a matted photo lead, a type-only lead, round-photo
  lists and the text structures that keep image-light emails full. Its
  second batch (image-mosaic-flip, numbered-grid, stats-grid, deadline-cards)
  adds image rhythm, a numbered photo grid, report-style numbers and
  shipping cut-offs.

  Listed in typical email composition order (header → hero → content →
  social proof → footer), variations grouped beside their base template; the
  prompt's compact catalog listing preserves this order, so keep it stable —
  it is part of the cached prompt prefix.
*/
export const SECTION_TEMPLATES: readonly SectionTemplate[] = [
  headerTemplate,
  headerCenteredTemplate,
  heroTemplate,
  heroSplitTemplate,
  heroOverlayTemplate,
  heroCornerTemplate,
  heroArchTemplate,
  heroCollageTemplate,
  heroInsetTemplate,
  heroTypeTemplate,
  headlineProductTemplate,
  featureColumnsTemplate,
  featureListTemplate,
  stepsTemplate,
  deadlineCardsTemplate,
  articleTemplate,
  letterTemplate,
  imageGalleryTemplate,
  imageMosaicTemplate,
  imageMosaicFlipTemplate,
  imageTrioTemplate,
  imageRowsTemplate,
  circleListTemplate,
  numberedGridTemplate,
  ctaTemplate,
  linkIndexTemplate,
  offerTemplate,
  productTemplate,
  productGridTemplate,
  pricingTemplate,
  comparisonTemplate,
  codeSampleTemplate,
  testimonialTemplate,
  testimonialColumnsTemplate,
  quoteBandTemplate,
  quotePortraitTemplate,
  statsTemplate,
  statsGridTemplate,
  footerTemplate,
  footerSocialTemplate,
  footerDetailedTemplate,
];

/*
  Every catalog template id, in catalog order.
*/
export const SECTION_TEMPLATE_IDS = SECTION_TEMPLATES.map(
  (template) => template.id,
) as readonly string[];

/*
  One catalog template id.
*/
export type SectionTemplateId = (typeof SECTION_TEMPLATES)[number]["id"];

const templatesById: ReadonlyMap<string, SectionTemplate> = new Map(
  SECTION_TEMPLATES.map((template) => [template.id, template]),
);

/*
  Look up one template by id; undefined for ids not in the catalog.
*/
export function getSectionTemplate(templateId: string): SectionTemplate | undefined {
  return templatesById.get(templateId);
}
