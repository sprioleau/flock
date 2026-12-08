import { describe, expect, it, vi } from "vitest";
import { importImageFromUrl, parseImageUrl } from "./import-image-from-url";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
}

describe("parseImageUrl", () => {
  it("accepts a web address and trims it", () => {
    expect(parseImageUrl("  https://example.com/logo.png ")).toBe("https://example.com/logo.png");
  });

  it("refuses anything that is not an http(s) address", () => {
    expect(parseImageUrl("")).toBeNull();
    expect(parseImageUrl("example.com/logo.png")).toBeNull();
    expect(parseImageUrl("data:image/png;base64,AAAA")).toBeNull();
    expect(parseImageUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("importImageFromUrl", () => {
  it("never calls the route for an address that is not a web address", async () => {
    const fetchImpl = vi.fn<typeof fetch>();

    const result = await importImageFromUrl({ sessionId: "s1", url: "not a url", fetchImpl });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result).toEqual({ isOk: false, message: expect.stringContaining("https://") });
  });

  it("files a logo block's image on the logo shelf and returns the rehosted address", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ isOk: true, url: "https://convex.example/storage/abc" }),
    );

    const result = await importImageFromUrl({
      sessionId: "s1",
      url: "https://example.com/logo.png",
      kind: "logo",
      fetchImpl,
    });

    expect(result).toEqual({ isOk: true, url: "https://convex.example/storage/abc" });
    const [, init] = fetchImpl.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      sessionId: "s1",
      url: "https://example.com/logo.png",
      kind: "logo",
    });
  });

  it("passes the route's own message through when the import fails", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ isOk: false, message: "That address didn't give us an image." }),
    );

    const result = await importImageFromUrl({
      sessionId: "s1",
      url: "https://example.com/page.html",
      fetchImpl,
    });

    expect(result).toEqual({ isOk: false, message: "That address didn't give us an image." });
  });

  it("says something went wrong when the request itself fails", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("network down");
    });

    const result = await importImageFromUrl({
      sessionId: "s1",
      url: "https://example.com/logo.png",
      fetchImpl,
    });

    expect(result).toEqual({ isOk: false, message: "Something went wrong. Please try again." });
  });
});
