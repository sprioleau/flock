import { describe, expect, it, vi } from "vitest";
import type { AssetProbeMethod, AssetProbeResult } from "./fetch-page";
import {
  isImageUrlRenderable,
  keepRenderableLogoVariants,
  pickFirstRenderableImageUrl,
  rankLogoCandidateUrls,
} from "./verify-image-url";

/*
  Build a stub probe from per-method canned results (call log included).
*/
function makeProbe(results: Partial<Record<AssetProbeMethod, AssetProbeResult | Error>>) {
  const calls: { url: string; method: AssetProbeMethod }[] = [];
  const probe = vi.fn(async ({ url, method }: { url: string; method: AssetProbeMethod }) => {
    calls.push({ url, method });
    const result = results[method];
    if (result === undefined) {
      throw new Error(`unexpected ${method} probe`);
    }
    if (result instanceof Error) {
      throw result;
    }
    return result;
  });
  return { probe, calls };
}

const ok = (contentType: string, status = 200): AssetProbeResult => ({
  isOk: true,
  status,
  contentType,
});
const withLength = (contentType: string, contentLength: number): AssetProbeResult => ({
  isOk: true,
  status: 200,
  contentType,
  contentLength,
});
const timeoutFailure: AssetProbeResult = {
  isOk: false,
  reason: "timeout",
  message: "That site took too long to respond. Please try again in a moment.",
};

const URL_UNDER_TEST = "https://cdn.example.com/card.png";

describe("isImageUrlRenderable", () => {
  it("passes a 2xx image response on HEAD alone (no GET issued)", async () => {
    const { probe, calls } = makeProbe({ HEAD: ok("image/png") });
    await expect(isImageUrlRenderable({ url: URL_UNDER_TEST, probe })).resolves.toBe(true);
    expect(calls).toEqual([{ url: URL_UNDER_TEST, method: "HEAD" }]);
  });

  it("fails a 404 (HEAD and the authoritative GET both non-2xx)", async () => {
    const { probe, calls } = makeProbe({
      HEAD: ok("text/html", 404),
      GET: ok("text/html", 404),
    });
    await expect(isImageUrlRenderable({ url: URL_UNDER_TEST, probe })).resolves.toBe(false);
    expect(calls.map(({ method }) => method)).toEqual(["HEAD", "GET"]);
  });

  it("fails on probe timeout", async () => {
    const { probe } = makeProbe({ HEAD: timeoutFailure, GET: timeoutFailure });
    await expect(isImageUrlRenderable({ url: URL_UNDER_TEST, probe })).resolves.toBe(false);
  });

  it("fails a 2xx response with a non-image content-type", async () => {
    const { probe } = makeProbe({ HEAD: ok("text/html"), GET: ok("text/html") });
    await expect(isImageUrlRenderable({ url: URL_UNDER_TEST, probe })).resolves.toBe(false);
  });

  it("fails a 2xx response with a missing content-type", async () => {
    const { probe } = makeProbe({ HEAD: ok(""), GET: ok("") });
    await expect(isImageUrlRenderable({ url: URL_UNDER_TEST, probe })).resolves.toBe(false);
  });

  it("passes when the CDN rejects HEAD (405) but GET serves the image", async () => {
    const { probe, calls } = makeProbe({
      HEAD: ok("text/plain", 405),
      GET: ok("image/jpeg"),
    });
    await expect(isImageUrlRenderable({ url: URL_UNDER_TEST, probe })).resolves.toBe(true);
    expect(calls.map(({ method }) => method)).toEqual(["HEAD", "GET"]);
  });

  it("passes when HEAD throws (network error) but GET serves the image", async () => {
    const { probe } = makeProbe({ HEAD: new Error("socket hang up"), GET: ok("image/webp") });
    await expect(isImageUrlRenderable({ url: URL_UNDER_TEST, probe })).resolves.toBe(true);
  });

  it("fails when both HEAD and GET throw", async () => {
    const { probe } = makeProbe({
      HEAD: new Error("socket hang up"),
      GET: new Error("socket hang up"),
    });
    await expect(isImageUrlRenderable({ url: URL_UNDER_TEST, probe })).resolves.toBe(false);
  });

  it("passes data: image URIs without any network probe", async () => {
    const { probe, calls } = makeProbe({});
    await expect(
      isImageUrlRenderable({ url: "data:image/svg+xml;base64,PHN2Zy8+", probe }),
    ).resolves.toBe(true);
    expect(calls).toEqual([]);
  });
});

describe("pickFirstRenderableImageUrl", () => {
  const DEAD_URL = "https://cdn.example.com/dead.png";
  const LIVE_URL = "https://acme.test/logo.png";

  it("skips nullish candidates and returns the first URL that renders", async () => {
    const probe = vi.fn(async ({ url, method }: { url: string; method: AssetProbeMethod }) =>
      url === LIVE_URL && method === "HEAD" ? ok("image/png") : ok("text/html", 404),
    );
    await expect(
      pickFirstRenderableImageUrl({ candidateUrls: [null, undefined, "", LIVE_URL], probe }),
    ).resolves.toBe(LIVE_URL);
  });

  it("falls back to the next candidate when the primary is dead", async () => {
    const probe = vi.fn(async ({ url }: { url: string; method: AssetProbeMethod }) =>
      url === LIVE_URL ? ok("image/png") : ok("text/html", 404),
    );
    await expect(
      pickFirstRenderableImageUrl({ candidateUrls: [DEAD_URL, LIVE_URL], probe }),
    ).resolves.toBe(LIVE_URL);
  });

  it("returns null when every candidate fails verification", async () => {
    const { probe } = makeProbe({ HEAD: ok("text/html", 404), GET: ok("text/html", 404) });
    await expect(
      pickFirstRenderableImageUrl({ candidateUrls: [DEAD_URL, LIVE_URL], probe }),
    ).resolves.toBeNull();
  });

  it("returns null for an empty candidate list without probing", async () => {
    const { probe, calls } = makeProbe({});
    await expect(
      pickFirstRenderableImageUrl({ candidateUrls: [null, undefined], probe }),
    ).resolves.toBeNull();
    expect(calls).toEqual([]);
  });
});

describe("keepRenderableLogoVariants", () => {
  const DEAD_URL = "https://cdn.example.com/dead.png";
  /*
    Every URL renders except DEAD_URL.
  */
  const probe = vi.fn(async ({ url }: { url: string; method: AssetProbeMethod }) =>
    url === DEAD_URL ? timeoutFailure : ok("image/png"),
  );
  const SVG_PRIMARY = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";

  it("keeps every variant that renders, primary first", async () => {
    await expect(
      keepRenderableLogoVariants({
        logoUrl: SVG_PRIMARY,
        variants: [
          { url: SVG_PRIMARY, kind: "primary", background: "light", source: "header" },
          { url: DEAD_URL, kind: "inverse", background: "dark", source: "footer" },
          { url: "https://cdn.example.com/icon.png", kind: "mark", source: "icon" },
        ],
        probe,
      }),
    ).resolves.toEqual([
      { url: SVG_PRIMARY, kind: "primary", background: "light", source: "header" },
      { url: "https://cdn.example.com/icon.png", kind: "mark", source: "icon" },
    ]);
  });

  it("follows the verified logo when the scraped primary was dead", async () => {
    await expect(
      keepRenderableLogoVariants({
        logoUrl: "https://cdn.example.com/model-pick.png",
        variants: [
          { url: DEAD_URL, kind: "primary", source: "json-ld" },
          { url: "https://cdn.example.com/model-pick.png", kind: "wordmark", source: "header" },
          { url: "https://cdn.example.com/icon.png", kind: "mark", source: "icon" },
        ],
        probe,
      }),
    ).resolves.toEqual([
      { url: "https://cdn.example.com/model-pick.png", kind: "primary", source: "header" },
      { url: "https://cdn.example.com/icon.png", kind: "mark", source: "icon" },
    ]);
  });

  it("adds the verified logo as primary when no variant matched it", async () => {
    await expect(
      keepRenderableLogoVariants({
        logoUrl: "https://cdn.example.com/model-pick.png",
        variants: [],
        probe,
      }),
    ).resolves.toEqual([{ url: "https://cdn.example.com/model-pick.png", kind: "primary" }]);
  });

  it("drops the primary label when there is no logo at all", async () => {
    await expect(
      keepRenderableLogoVariants({
        logoUrl: null,
        variants: [{ url: DEAD_URL, kind: "primary", source: "header" }],
        probe,
      }),
    ).resolves.toEqual([]);
  });
});

describe("empty and stub logo files", () => {
  const EMPTY_ICO = "https://www.patagonia.test/media/outage/favicon.ico";

  it("fails a 200 image/x-icon that declares a zero-byte body on both HEAD and GET", async () => {
    const { probe } = makeProbe({
      HEAD: withLength("image/x-icon", 0),
      GET: withLength("image/x-icon", 0),
    });
    await expect(isImageUrlRenderable({ url: EMPTY_ICO, probe })).resolves.toBe(false);
  });

  it("lets GET overrule a HEAD that wrongly reports no body", async () => {
    const { probe } = makeProbe({
      HEAD: withLength("image/png", 0),
      GET: withLength("image/png", 4200),
    });
    await expect(isImageUrlRenderable({ url: URL_UNDER_TEST, probe })).resolves.toBe(true);
  });

  it("falls through an empty .ico to the next logo candidate", async () => {
    const REAL_LOGO = "https://www.patagonia.test/logo.svg";
    const probe = vi.fn(async ({ url }: { url: string; method: AssetProbeMethod }) =>
      url === EMPTY_ICO ? withLength("image/x-icon", 0) : withLength("image/svg+xml", 2400),
    );
    await expect(
      pickFirstRenderableImageUrl({ candidateUrls: rankLogoCandidateUrls([EMPTY_ICO, REAL_LOGO]), probe }),
    ).resolves.toBe(REAL_LOGO);
  });

  it("tries .ico files after every other candidate", () => {
    expect(rankLogoCandidateUrls(["https://a.test/favicon.ico", null, "https://a.test/logo.png"])).toEqual([
      null,
      "https://a.test/logo.png",
      "https://a.test/favicon.ico",
    ]);
  });
});
