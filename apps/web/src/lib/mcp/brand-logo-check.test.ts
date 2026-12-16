import { beforeEach, describe, expect, it, vi } from "vitest";
import { MOCK_BRAND_KIT, getBrandAssetUrlForDocuments, type BrandKit } from "@/lib/brand-kit";
import type { AssetProbeResult } from "@/lib/brand-kit-extraction/fetch-page";
import { clearBrandLogoCheckCache, prepareBrandKitLogo } from "./brand-logo-check";

const EMPTY_PNG = "https://www.acme.test/img/logo.png";
const GOOD_SVG = "https://www.acme.test/img/wordmark.svg";

function kitWith(overrides: Partial<BrandKit>): BrandKit {
  const kit: BrandKit = { ...MOCK_BRAND_KIT, name: "Acme", ...overrides };
  delete kit.logoConfirmedAtMs;
  delete kit.logoUrl;
  return { ...kit, ...overrides };
}

function ok(contentType: string, contentLength?: number): AssetProbeResult {
  return { isOk: true, status: 200, contentType, ...(contentLength === undefined ? {} : { contentLength }) };
}

beforeEach(() => {
  clearBrandLogoCheckCache();
});

describe("prepareBrandKitLogo", () => {
  it("drops a zero-byte logo and promotes the next variant", async () => {
    const probe = vi.fn(async (url: string) => (url === EMPTY_PNG ? ok("image/png", 0) : ok("image/svg+xml", 2000)));
    const prepared = await prepareBrandKitLogo({
      brandKit: kitWith({
        logoUrl: EMPTY_PNG,
        logoVariants: [
          { url: EMPTY_PNG, kind: "primary" },
          { url: GOOD_SVG, kind: "wordmark" },
        ],
      }),
      probe,
      fetchSvgText: async () => null,
    });
    expect(getBrandAssetUrlForDocuments({ brandKit: prepared, kind: "logo" })).toBe(GOOD_SVG);
  });

  it("leaves no logo when every candidate is empty, so documents show the brand name", async () => {
    const prepared = await prepareBrandKitLogo({
      brandKit: kitWith({ logoUrl: EMPTY_PNG }),
      probe: async () => ok("text/html", 900),
    });
    expect(getBrandAssetUrlForDocuments({ brandKit: prepared, kind: "logo" })).toBeNull();
  });

  it("never probes a logo that was already rehosted into storage", async () => {
    const probe = vi.fn(async () => ok("image/png", 0));
    const brandKit = kitWith({ logoUrl: "https://x.convex.cloud/api/storage/abc", logoConfirmedAtMs: 1 });
    const prepared = await prepareBrandKitLogo({ brandKit, probe });
    expect(probe).not.toHaveBeenCalled();
    expect(prepared.logoUrl).toBe("https://x.convex.cloud/api/storage/abc");
  });

  it("probes an address once and reuses the verdict for the next draft", async () => {
    const probe = vi.fn(async () => ok("image/png", 5000));
    const brandKit = kitWith({ logoUrl: EMPTY_PNG });
    await prepareBrandKitLogo({ brandKit, probe });
    await prepareBrandKitLogo({ brandKit, probe });
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("keeps a logo whose probe errors, since a network blip is not evidence", async () => {
    const prepared = await prepareBrandKitLogo({
      brandKit: kitWith({ logoUrl: EMPTY_PNG }),
      probe: async () => {
        throw new Error("socket hang up");
      },
    });
    expect(prepared.logoUrl).toBe(EMPTY_PNG);
  });

  it("learns a cream SVG is for dark backgrounds when the kit never said", async () => {
    const prepared = await prepareBrandKitLogo({
      brandKit: kitWith({ logoUrl: GOOD_SVG }),
      probe: async () => ok("image/svg+xml", 900),
      fetchSvgText: async () => '<svg viewBox="0 0 10 2"><path d="M0 0h10v2H0z" fill="#f1e5d5"/></svg>',
    });
    expect(prepared.logoVariants?.[0]?.background).toBe("dark");
  });
});
