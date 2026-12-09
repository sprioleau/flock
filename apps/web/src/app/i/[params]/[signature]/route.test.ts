import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildImageProxyParams, signImageProxyUrl } from "@/lib/image-proxy/image-proxy-url";
import { GET } from "./route";

const SECRET = "test-secret-that-is-at-least-32-characters-long";
const CONVEX_URL = "https://savory-bass-839.convex.cloud";
const SOURCE = `${CONVEX_URL}/api/storage/abc-123`;

function callRoute(url: string): Promise<Response> {
  const [params = "", signature = ""] = new URL(url).pathname.replace(/^\/i\//, "").split("/");
  return GET(new Request(url), { params: Promise.resolve({ params, signature }) } as never);
}

function signedUrl(sourceUrl = SOURCE): string {
  return signImageProxyUrl({
    params: buildImageProxyParams({ sourceUrl, transform: { kind: "preset", preset: "1:1" } }),
    origin: "https://flockto.email",
    secret: SECRET,
  });
}

describe("GET /i/<params>/<signature>", () => {
  beforeEach(() => {
    vi.stubEnv("IMAGE_PROXY_SECRET", SECRET);
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", CONVEX_URL);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("serves the cropped image with a year-long immutable cache", async () => {
    const original = await sharp({ create: { width: 300, height: 100, channels: 3, background: "#336699" } })
      .png()
      .toBuffer();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(new Uint8Array(original), { headers: { "content-type": "image/png" } }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await callRoute(signedUrl());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toContain("immutable");
    const metadata = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    expect({ width: metadata.width, height: metadata.height }).toEqual({ width: 100, height: 100 });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(SOURCE);
  });

  it("refuses a tampered URL without fetching anything, and doesn't cache the refusal", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const url = signedUrl().replace(/.$/, (last) => (last === "A" ? "B" : "A"));

    const response = await callRoute(url);

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a validly signed URL whose source is outside Flock's storage", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await callRoute(signedUrl("http://169.254.169.254/latest/meta-data"));

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers an unreachable original with an uncached 502 so it heals on the next open", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("gone", { status: 404 })));

    const response = await callRoute(signedUrl());

    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
