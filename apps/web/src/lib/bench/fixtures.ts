import { buildBrandContextFromKit } from "@/app/api/chat/brand-context";
import type { BrandKit } from "@/lib/brand-kit";
import { buildDemoBrandDrafts, buildDemoBrandKit, DEMO_BRANDS } from "@/lib/demo-brands";
import { createDemoDocument, type EmailDocument } from "@flock/email-sdk";

/*
  The scoreboard's inputs: ten finished documents (the nine demo drafts plus
  the SDK's demo document) and three brand kits with the brand block the chat
  pipeline would build for each.

  Everything here is deterministic and offline. The demo drafts are seeded
  from their slug and draft index, and the brand block goes through
  buildBrandContextFromKit, the same formatter resolveBrandContext uses on a
  real request, so a change to the formatting moves the scoreboard.
*/

export interface BenchDocument {
  /*
    "<brand slug>/<draft name>" for a demo draft, "sdk-demo" for the SDK's.
  */
  name: string;
  doc: EmailDocument;
}

export interface BenchBrand {
  slug: string;
  kit: BrandKit;
  /*
    The fresh-layer brand block as the pipeline would send it.
  */
  brandBlock: string;
  /*
    The image-style document, sent only on turns that use the images skill.
  */
  brandImageStyleBlock: string | null;
}

export const STARBUCKS_SLUG = "starbucks";
export const HERO_LAUNCH_DRAFT_NAME = "Hero launch";

export function buildBenchDocuments(): BenchDocument[] {
  const drafts = DEMO_BRANDS.flatMap((brand) =>
    buildDemoBrandDrafts(brand).map((draft) => ({
      name: `${brand.slug}/${draft.name}`,
      doc: draft.doc,
    })),
  );
  return [...drafts, { name: "sdk-demo", doc: createDemoDocument() }];
}

export function buildBenchBrands(): BenchBrand[] {
  return DEMO_BRANDS.map((brand) => {
    const kit = buildDemoBrandKit(brand);
    const resolved = buildBrandContextFromKit(kit);
    return { slug: brand.slug, kit, brandBlock: resolved.block, brandImageStyleBlock: resolved.imageStyleBlock };
  });
}

/*
  The document the scripted conversation starts from.
*/
export function getStarbucksHeroLaunch(): { doc: EmailDocument; brand: BenchBrand } {
  const starbucks = DEMO_BRANDS.find((brand) => brand.slug === STARBUCKS_SLUG);
  if (starbucks === undefined) {
    throw new Error("Bench fixtures: the Starbucks demo brand is gone.");
  }
  const draft = buildDemoBrandDrafts(starbucks).find((candidate) => candidate.name === HERO_LAUNCH_DRAFT_NAME);
  if (draft === undefined) {
    throw new Error(`Bench fixtures: the Starbucks "${HERO_LAUNCH_DRAFT_NAME}" draft is gone.`);
  }
  const kit = buildDemoBrandKit(starbucks);
  const resolved = buildBrandContextFromKit(kit);
  return {
    doc: draft.doc,
    brand: {
      slug: starbucks.slug,
      kit,
      brandBlock: resolved.block,
      brandImageStyleBlock: resolved.imageStyleBlock,
    },
  };
}
