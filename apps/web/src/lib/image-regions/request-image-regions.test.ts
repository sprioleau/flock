import { beforeEach, describe, expect, it, vi } from "vitest";
import { IMAGE_REGIONS_ENDPOINT, requestImageRegions, resetRequestedImageRegions } from "./request-image-regions";

beforeEach(() => {
  resetRequestedImageRegions();
});

describe("requestImageRegions", () => {
  it("asks for each https image once per page load, four per request", () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 202 })) as unknown as typeof fetch;
    const urls = Array.from({ length: 6 }, (_, index) => `https://cdn.test/${index}.jpg`);
    expect(requestImageRegions([...urls, "data:image/png;base64,AAAA"], { fetchImpl })).toEqual(urls);
    const bodies = vi.mocked(fetchImpl).mock.calls.map(([endpoint, init]) => {
      expect(endpoint).toBe(IMAGE_REGIONS_ENDPOINT);
      return JSON.parse(String((init as RequestInit).body)) as { urls: string[] };
    });
    expect(bodies.map((body) => body.urls.length)).toEqual([4, 2]);
    expect(requestImageRegions(urls, { fetchImpl })).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("never throws when the request fails", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(() => requestImageRegions(["https://cdn.test/a.jpg"], { fetchImpl })).not.toThrow();
    await Promise.resolve();
  });
});
