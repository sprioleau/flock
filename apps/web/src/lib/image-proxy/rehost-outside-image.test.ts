import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearRehostCache, getIsRehostableSourceUrl, MAX_REHOST_BYTES, rehostOutsideImage } from "./rehost-outside-image";

const STORED = "https://savory-bass-839.convex.cloud/api/storage/copy-1";
const JPEG = { bytes: new Uint8Array([0xff, 0xd8, 0xff]), contentType: "image/jpeg" };

beforeEach(() => {
  clearRehostCache();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("getIsRehostableSourceUrl", () => {
  it.each([
    "http://images.example.com/photo.jpg",
    "https://localhost/photo.jpg",
    "https://127.0.0.1/photo.jpg",
    "https://10.0.0.5/photo.jpg",
    "https://192.168.1.20/photo.jpg",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/photo.jpg",
    "https://printer.local/photo.jpg",
    "https://intranet/photo.jpg",
    "https://user:pass@images.example.com/photo.jpg",
    "data:image/png;base64,AAAA",
    "not a url",
  ])("refuses %s", (url) => {
    expect(getIsRehostableSourceUrl(url)).toBe(false);
  });

  it("allows a public https image", () => {
    expect(getIsRehostableSourceUrl("https://images.unsplash.com/photo-1.jpg?w=800")).toBe(true);
  });
});

describe("rehostOutsideImage", () => {
  it("copies a public https image into storage", async () => {
    const fetchImage = vi.fn(async () => JPEG);
    const storeImage = vi.fn(async () => STORED);
    const url = await rehostOutsideImage({ sourceUrl: "https://cdn.example.com/a.jpg", fetchImage, storeImage });
    expect(url).toBe(STORED);
    expect(storeImage).toHaveBeenCalledWith(JPEG);
  });

  it.each(["http://cdn.example.com/a.jpg", "https://127.0.0.1/a.jpg", "https://localhost/a.jpg", "https://10.1.2.3/a.jpg"])(
    "never fetches a refused URL (%s)",
    async (sourceUrl) => {
      const fetchImage = vi.fn(async () => JPEG);
      expect(await rehostOutsideImage({ sourceUrl, fetchImage, storeImage: async () => STORED })).toBeNull();
      expect(fetchImage).not.toHaveBeenCalled();
    },
  );

  it("returns null when the fetch fails or throws", async () => {
    const storeImage = vi.fn(async () => STORED);
    expect(await rehostOutsideImage({ sourceUrl: "https://cdn.example.com/a.jpg", fetchImage: async () => null, storeImage })).toBeNull();
    expect(
      await rehostOutsideImage({
        sourceUrl: "https://cdn.example.com/b.jpg",
        fetchImage: async () => {
          throw new Error("socket hang up");
        },
        storeImage,
      }),
    ).toBeNull();
    expect(storeImage).not.toHaveBeenCalled();
  });

  it("refuses non-raster content and oversized bodies", async () => {
    const storeImage = vi.fn(async () => STORED);
    for (const fetched of [
      { bytes: new Uint8Array([60]), contentType: "image/svg+xml" },
      { bytes: new Uint8Array([60]), contentType: "text/html" },
      { bytes: new Uint8Array(MAX_REHOST_BYTES + 1), contentType: "image/png" },
    ]) {
      expect(
        await rehostOutsideImage({ sourceUrl: `https://cdn.example.com/${fetched.contentType}`, fetchImage: async () => fetched, storeImage }),
      ).toBeNull();
    }
    expect(storeImage).not.toHaveBeenCalled();
  });

  it("returns null when storage fails", async () => {
    const url = await rehostOutsideImage({
      sourceUrl: "https://cdn.example.com/a.jpg",
      fetchImage: async () => JPEG,
      storeImage: async () => {
        throw new Error("upload 500");
      },
    });
    expect(url).toBeNull();
  });

  it("copies each source once, but retries one that failed", async () => {
    const fetchImage = vi.fn(async () => JPEG);
    const storeImage = vi.fn(async () => STORED);
    const sourceUrl = "https://cdn.example.com/a.jpg";
    await rehostOutsideImage({ sourceUrl, fetchImage, storeImage });
    await rehostOutsideImage({ sourceUrl, fetchImage, storeImage });
    expect(fetchImage).toHaveBeenCalledTimes(1);

    const flakyFetch = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(JPEG);
    const flakySource = "https://cdn.example.com/flaky.jpg";
    expect(await rehostOutsideImage({ sourceUrl: flakySource, fetchImage: flakyFetch, storeImage })).toBeNull();
    expect(await rehostOutsideImage({ sourceUrl: flakySource, fetchImage: flakyFetch, storeImage })).toBe(STORED);
  });
});
