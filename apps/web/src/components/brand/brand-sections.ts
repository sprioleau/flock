/*
  The /brand workspace's section registry — the sub-nav down the left of the
  immersive brand page (brand-memory-and-scrape-confidence §1/§8).

  React-free on purpose so the slug<->section resolution is unit-testable in
  apps/web's node environment (there is no DOM here; see AGENTS.md). The page
  and its layout both resolve a URL segment through {@link resolveBrandSection}.

  Only sections that actually work are listed. Assets and Image Style are
  durable brand artifacts; unfinished account-management sections remain
  hidden rather than appearing as disabled tabs.

  "Email Design" leads because it is the headline of this work — the CEILING
  (email-design.md) over the structured kit's FLOOR.
*/

export type BrandSectionId =
  | "email-design"
  | "identity"
  | "colors"
  | "fonts"
  | "voice"
  | "links"
  | "image-style"
  | "assets";

export interface BrandSection {
  id: BrandSectionId;
  /*
    URL slug under /brand (e.g. /brand/email-design). Kept identical to `id`
    so there is one string to reason about.
  */
  slug: string;
  label: string;
  /*
    One-line purpose, shown under the section heading.
  */
  description: string;
  /*
    What starting a kit lets you do HERE, shown when there is no kit yet
    (brand-workspace-08): tailored per section rather than one generic line.
  */
  emptyPrompt: string;
}

/*
  Display + navigation order.
*/
export const BRAND_SECTIONS: readonly BrandSection[] = [
  {
    id: "email-design",
    slug: "email-design",
    label: "Email Design",
    description:
      "Standing guidance the agent follows when it builds your emails.",
    emptyPrompt: "Start a brand kit to write the design guidance your emails follow.",
  },
  {
    id: "identity",
    slug: "identity",
    label: "Identity",
    description: "Your brand's name and where it was scraped from.",
    emptyPrompt: "Start a brand kit to set your brand's name.",
  },
  {
    id: "colors",
    slug: "colors",
    label: "Colors",
    description: "The palette every email and theme draws from.",
    emptyPrompt: "Start a brand kit to set your colors.",
  },
  {
    id: "fonts",
    slug: "fonts",
    label: "Fonts",
    description: "The heading and body type your emails are set in.",
    emptyPrompt: "Start a brand kit to pick your fonts.",
  },
  {
    id: "voice",
    slug: "voice",
    label: "Voice",
    description: "How the brand writes — the tone the agent adopts for copy.",
    emptyPrompt: "Start a brand kit to set how your brand writes.",
  },
  {
    id: "links",
    slug: "links",
    label: "Links",
    description: "Social profiles surfaced in email footers.",
    emptyPrompt: "Start a brand kit to add your social links.",
  },
  {
    id: "image-style",
    slug: "image-style",
    label: "Image Style",
    description: "Visual direction for imagery the agent chooses or creates.",
    emptyPrompt: "Start a brand kit to describe your image style.",
  },
  {
    id: "assets",
    slug: "assets",
    label: "Assets",
    description: "Logos and images captured for this brand.",
    emptyPrompt: "Start a brand kit to keep your logos and images.",
  },
] as const;

/*
  The section shown at bare /brand.
*/
export const DEFAULT_BRAND_SECTION: BrandSection = BRAND_SECTIONS[0];

/*
  Resolve an optional URL segment (the first element of an optional catch-all)
  to a section. Anything unknown — including undefined for bare /brand — falls
  back to the default rather than 404ing, so a stale link degrades to a usable
  page instead of an error.
*/
export function resolveBrandSection(slug: string | undefined): BrandSection {
  if (slug === undefined) {
    return DEFAULT_BRAND_SECTION;
  }
  return (
    BRAND_SECTIONS.find((section) => section.slug === slug) ??
    DEFAULT_BRAND_SECTION
  );
}

/*
  Which section a /brand pathname is showing, for the sidebar's highlight.
  Bare /brand shows the default section, matching resolveBrandSection, so
  the sidebar and the page never disagree. Null off the brand page.
*/
export function activeBrandSectionSlug(pathname: string): string | null {
  if (pathname === "/brand" || pathname === "/brand/") {
    return DEFAULT_BRAND_SECTION.slug;
  }
  if (!pathname.startsWith("/brand/")) {
    return null;
  }
  const slug = pathname.slice("/brand/".length).split("/")[0];
  return resolveBrandSection(slug).slug;
}
