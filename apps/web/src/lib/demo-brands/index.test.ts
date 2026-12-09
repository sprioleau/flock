import type { EmailDocument } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { buildDemoBrandDrafts, buildDemoBrandKit, DEMO_BRAND_ASSET_ORIGIN, DEMO_BRANDS } from "./index";

/*
  Every image URL a stored draft carries: image blocks and photo backgrounds.
*/
function imageUrlsOf(doc: EmailDocument): string[] {
  return Object.values(doc).flatMap((block) => {
    const properties = block.properties as { src?: unknown; backgroundImageUrl?: unknown };
    return [properties.src, properties.backgroundImageUrl].filter(
      (url): url is string => typeof url === "string",
    );
  });
}

/*
  The seeded documents are stored and reopened from any host, so their image
  URLs must not depend on the origin of the tab that seeded them.
*/
describe.each(DEMO_BRANDS)("seeding demo brand $slug", (brand) => {
  it("stores every draft image under the stable asset origin", () => {
    const urls = buildDemoBrandDrafts(brand).flatMap((draft) => imageUrlsOf(draft.doc));
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url.startsWith(`${DEMO_BRAND_ASSET_ORIGIN}/demo-brands/${brand.slug}/`), url).toBe(true);
    }
  });

  it("stores every kit asset under the stable asset origin", () => {
    const kit = buildDemoBrandKit(brand);
    const urls = [
      kit.logoUrl,
      kit.faviconUrl,
      kit.socialImageUrl,
      ...(kit.sourceImages ?? []).map((image) => image.url),
    ];
    for (const url of urls) {
      expect(url?.startsWith(`${DEMO_BRAND_ASSET_ORIGIN}/demo-brands/${brand.slug}/`), url).toBe(true);
    }
  });
});
