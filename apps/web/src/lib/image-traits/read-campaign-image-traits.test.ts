import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import type { EmailDocument } from "@flock/email-sdk";
import type { UrlGuardResult } from "@/lib/brand-kit-extraction/url-guard";
import { collectCampaignImageSources, fetchGuardedImageBytes, readCampaignImageTraits } from "./read-campaign-image-traits";

function docWithImages(srcs: string[]): EmailDocument {
  return Object.fromEntries(
    srcs.map((src, index) => [`img${index}`, { id: `img${index}`, type: "image", properties: { src }, children: [] }]),
  ) as unknown as EmailDocument;
}

function allowAll(raw: string): Promise<UrlGuardResult> {
  return Promise.resolve({ isAllowed: true, url: new URL(raw) });
}

function blockHost(host: string) {
  return (raw: string): Promise<UrlGuardResult> =>
    Promise.resolve(new URL(raw).hostname === host ? { isAllowed: false, reason: "private" } : { isAllowed: true, url: new URL(raw) });
}

async function cutOutPng(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#f4c6d0"/><circle cx="150" cy="150" r="80" fill="#1f5a3a"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function imageResponse(bytes: Buffer, contentType = "image/png"): Response {
  return new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": contentType } });
}

describe("collectCampaignImageSources", () => {
  it("takes https images from each campaign in turn, once per address, up to the cap", () => {
    const sources = collectCampaignImageSources({
      drafts: [
        { documentId: "d1", doc: docWithImages(["https://cdn.test/a.png", "https://cdn.test/b.png", "https://cdn.test/c.png"]) },
        { documentId: "d2", doc: docWithImages(["https://cdn.test/a.png", "http://cdn.test/insecure.png", "https://placehold.co/600x400", "https://cdn.test/d.png"]) },
      ],
      maxImages: 3,
    });
    expect(sources).toEqual([
      { documentId: "d1", url: "https://cdn.test/a.png" },
      { documentId: "d2", url: "https://cdn.test/d.png" },
      { documentId: "d1", url: "https://cdn.test/b.png" },
    ]);
  });
});

describe("fetchGuardedImageBytes", () => {
  it("never fetches an address the guard refuses", async () => {
    const fetchImpl = vi.fn();
    const bytes = await fetchGuardedImageBytes({ url: "https://internal.test/a.png", fetchImpl, guard: blockHost("internal.test") });
    expect(bytes).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a redirect to an address the guard refuses", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://internal.test/secret" } }));
    const bytes = await fetchGuardedImageBytes({ url: "https://cdn.test/a.png", fetchImpl, guard: blockHost("internal.test") });
    expect(bytes).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("follows a safe redirect and refuses a response that is not an image", async () => {
    const png = await cutOutPng();
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("/a.png") ? new Response(null, { status: 301, headers: { location: "/b.png" } }) : imageResponse(png),
    );
    expect(await fetchGuardedImageBytes({ url: "https://cdn.test/a.png", fetchImpl, guard: allowAll })).toEqual(png);
    const htmlFetch = vi.fn(async () => imageResponse(Buffer.from("<html></html>"), "text/html"));
    expect(await fetchGuardedImageBytes({ url: "https://cdn.test/a.png", fetchImpl: htmlFetch, guard: allowAll })).toBeNull();
  });
});

describe("readCampaignImageTraits", () => {
  it("measures every image it can read and drops the rest", async () => {
    const png = await cutOutPng();
    const fetchImpl = vi.fn(async (url: string | URL | Request) => (String(url).endsWith("good.png") ? imageResponse(png) : imageResponse(Buffer.from("broken"))));
    const measured = await readCampaignImageTraits({
      sources: [
        { documentId: "d1", url: "https://cdn.test/good.png" },
        { documentId: "d2", url: "https://cdn.test/broken.png" },
      ],
      fetchImpl,
      guard: allowAll,
    });
    expect(measured).toHaveLength(1);
    expect(measured[0]).toMatchObject({ documentId: "d1", url: "https://cdn.test/good.png", framing: "cut-out-solid", rendering: "flat-graphic" });
  });

  it("leaves out icons and other small images, which say nothing about how the imagery is built", async () => {
    const icon = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#1f5a3a" } }).png().toBuffer();
    const measured = await readCampaignImageTraits({
      sources: [{ documentId: "d1", url: "https://cdn.test/icon.png" }],
      fetchImpl: vi.fn(async () => imageResponse(icon)),
      guard: allowAll,
    });
    expect(measured).toEqual([]);
  });
});
