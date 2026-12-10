import { describe, expect, it } from "vitest";
import {
  buildImageProxyParams,
  getImageProxyTransform,
  getIsAllowedProxySource,
  signImageProxyUrl,
  verifyImageProxySegments,
} from "./image-proxy-url";

const SECRET = "test-secret-that-is-at-least-32-characters-long";
const ORIGIN = "https://flockto.email";
const SOURCE = "https://savory-bass-839.convex.cloud/api/storage/abc-123";

function getSegments(url: string): { segment: string; signature: string } {
  const [segment = "", signature = ""] = new URL(url).pathname.replace(/^\/i\//, "").split("/");
  return { segment, signature };
}

describe("image proxy URLs", () => {
  it("round-trips: a URL Flock signs verifies back to the same params", () => {
    const params = buildImageProxyParams({ sourceUrl: SOURCE, transform: { kind: "preset", preset: "1:1" } });
    const url = signImageProxyUrl({ params, origin: ORIGIN, secret: SECRET });
    expect(url.startsWith(`${ORIGIN}/i/`)).toBe(true);
    expect(verifyImageProxySegments({ ...getSegments(url), secret: SECRET })).toEqual({ isOk: true, params });
  });

  it("gives the same URL for the same crop, so the CDN can serve repeats", () => {
    const first = signImageProxyUrl({
      params: buildImageProxyParams({ sourceUrl: SOURCE, transform: { kind: "crop", x: 0.1, y: 0.2, width: 0.5, height: 0.5 } }),
      origin: ORIGIN,
      secret: SECRET,
    });
    const second = signImageProxyUrl({
      params: buildImageProxyParams({
        sourceUrl: SOURCE,
        transform: { kind: "crop", x: 0.1000000001, y: 0.2, width: 0.5, height: 0.4999999999 },
      }),
      origin: ORIGIN,
      secret: SECRET,
    });
    expect(second).toBe(first);
  });

  it("refuses params edited after signing (e.g. pointing at another image)", () => {
    const url = signImageProxyUrl({
      params: buildImageProxyParams({ sourceUrl: SOURCE, transform: { kind: "preset", preset: "1:1" } }),
      origin: ORIGIN,
      secret: SECRET,
    });
    const { signature } = getSegments(url);
    const forged = Buffer.from(
      JSON.stringify({ v: 1, s: "https://evil.example/x.png", p: "1:1", w: 1200 }),
      "utf8",
    ).toString("base64url");
    expect(verifyImageProxySegments({ segment: forged, signature, secret: SECRET })).toEqual({
      isOk: false,
      reason: "signature",
    });
  });

  it("refuses a URL signed with a different secret", () => {
    const url = signImageProxyUrl({
      params: buildImageProxyParams({ sourceUrl: SOURCE, transform: { kind: "preset", preset: "16:9" } }),
      origin: ORIGIN,
      secret: "another-secret-that-is-at-least-32-characters",
    });
    expect(verifyImageProxySegments({ ...getSegments(url), secret: SECRET }).isOk).toBe(false);
  });

  it("round-trips a focal ratio crop, rounded so equal crops sign the same URL", () => {
    const sign = (ratio: number) =>
      signImageProxyUrl({
        params: buildImageProxyParams({ sourceUrl: SOURCE, transform: { kind: "ratio", ratio, focalPoint: { x: 0.25, y: 0.1 } } }),
        origin: ORIGIN,
        secret: SECRET,
      });
    expect(sign(0.71231)).toBe(sign(0.71234));
    const verified = verifyImageProxySegments({ ...getSegments(sign(0.71234)), secret: SECRET });
    expect(verified.isOk && getImageProxyTransform(verified.params)).toEqual({
      kind: "ratio",
      ratio: 0.7123,
      focalPoint: { x: 0.25, y: 0.1 },
    });
  });

  it("still reads a preset URL signed before focal points as a centred crop", () => {
    const url = signImageProxyUrl({
      params: { v: 1, s: SOURCE, p: "1:1", w: 1200 },
      origin: ORIGIN,
      secret: SECRET,
    });
    const verified = verifyImageProxySegments({ ...getSegments(url), secret: SECRET });
    expect(verified.isOk && getImageProxyTransform(verified.params)).toEqual({ kind: "preset", preset: "1:1" });
  });

  it("caps the output width so nobody can ask for a giant render", () => {
    const params = buildImageProxyParams({ sourceUrl: SOURCE, transform: { kind: "preset", preset: "1:1" }, width: 99_999 });
    expect(params.w).toBe(2400);
  });
});

describe("getIsAllowedProxySource", () => {
  const convexUrl = "https://savory-bass-839.convex.cloud";

  it("allows files in this deployment's Convex storage", () => {
    expect(getIsAllowedProxySource({ sourceUrl: SOURCE, convexUrl })).toBe(true);
  });

  it("allows the demo brands' photos served from the production site", () => {
    expect(getIsAllowedProxySource({ sourceUrl: "https://flockto.email/demo-brands/allbirds/lifestyle-cruiser.jpg", convexUrl })).toBe(true);
  });

  it.each([
    ["another host", "https://example.com/api/storage/abc"],
    ["another path on the production site", "https://flockto.email/api/render"],
    ["a demo path that climbs out of the folder", "https://flockto.email/demo-brands/../api/render"],
    ["the demo folder on another host", "https://example.com/demo-brands/allbirds/a.jpg"],
    ["another Convex deployment", "https://nautical-dove-564.convex.cloud/api/storage/abc"],
    ["a non-storage path on the Convex host", "https://savory-bass-839.convex.cloud/api/query"],
    ["plain http", "http://savory-bass-839.convex.cloud/api/storage/abc"],
    ["credentials in the URL", "https://user:pw@savory-bass-839.convex.cloud/api/storage/abc"],
  ])("refuses %s", (_label, sourceUrl) => {
    expect(getIsAllowedProxySource({ sourceUrl, convexUrl })).toBe(false);
  });
});
