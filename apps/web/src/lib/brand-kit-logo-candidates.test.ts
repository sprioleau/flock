import { describe, expect, it } from "vitest";
import {
  getBrandAssetUrlForDocuments,
  listBrandLogoCandidatesForDocuments,
  type BrandLogoVariant,
} from "./brand-kit";

const EMPTY_ICO = "https://www.example.com/media/outage/favicon.ico";
const SVG = "https://cdn.example.com/logo.svg";
const PNG = "https://cdn.example.com/logo.png";

function kit({ logoUrl, logoVariants }: { logoUrl?: string; logoVariants?: BrandLogoVariant[] }) {
  return { logoUrl, logoVariants, logoConfirmedAtMs: undefined, socialImageUrl: undefined, socialImageConfirmedAtMs: undefined };
}

describe("brand logo for documents", () => {
  it("skips a favicon-class .ico primary and uses the next real logo variant", () => {
    const brandKit = kit({
      logoUrl: EMPTY_ICO,
      logoVariants: [
        { url: EMPTY_ICO, kind: "primary" },
        { url: PNG, kind: "wordmark" },
        { url: SVG, kind: "inverse" },
      ],
    });
    expect(getBrandAssetUrlForDocuments({ brandKit, kind: "logo" })).toBe(SVG);
  });

  it("returns null when the only logo is a .ico, so the brand name stands in", () => {
    expect(getBrandAssetUrlForDocuments({ brandKit: kit({ logoUrl: EMPTY_ICO }), kind: "logo" })).toBeNull();
  });

  it("keeps the kit's own logo first and orders variants vector then raster, marks last", () => {
    const brandKit = kit({
      logoUrl: PNG,
      logoVariants: [
        { url: PNG, kind: "primary" },
        { url: "https://cdn.example.com/mark.svg", kind: "mark" },
        { url: "https://cdn.example.com/b.jpg", kind: "footer" },
        { url: SVG, kind: "inverse", background: "dark" },
      ],
    });
    expect(listBrandLogoCandidatesForDocuments({ brandKit }).map((candidate) => candidate.url)).toEqual([
      PNG,
      SVG,
      "https://cdn.example.com/b.jpg",
      "https://cdn.example.com/mark.svg",
    ]);
  });

  it("carries the scan's background note through a rehost", () => {
    const brandKit = {
      ...kit({ logoUrl: "https://x.convex.cloud/api/storage/abc", logoVariants: [{ url: SVG, kind: "primary", background: "dark" }] }),
      logoConfirmedAtMs: 1,
    };
    expect(listBrandLogoCandidatesForDocuments({ brandKit })).toEqual([
      { url: "https://x.convex.cloud/api/storage/abc", background: "dark" },
    ]);
  });
});
