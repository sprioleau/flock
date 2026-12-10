import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import type { BrandGenerationContext } from "@/lib/brand-generation-context";
import { formatArtDirectionSection } from "./art-direction-doc";
import { createProductShot, resolveProductShotStyleId } from "./create-product-shot";

async function screenshotBytes(): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp({ create: { width: 640, height: 400, channels: 3, background: "#f7f7f9" } }).png().toBuffer(),
  );
}

function brandContext(markdown?: string): BrandGenerationContext {
  return {
    brandName: "Lumen",
    fonts: { heading: "Inter", body: "Inter" },
    colors: [{ id: "c1", hex: "#6d5efc", name: "Violet", category: "primary", orderIndex: 0, origin: "scraped" }],
    ...(markdown === undefined ? {} : { imageStyleDoc: { markdown, origin: "user" as const } }),
    assets: [],
  };
}

function stubs(bytes: Uint8Array) {
  const fetchImage = vi.fn(async (url: string) => ({
    isOk: true as const,
    url: new URL(url),
    bytes,
    contentType: "image/png",
  }));
  const storeImage = vi.fn<
    (input: { base64: string; mimeType: string; registration?: unknown }) => Promise<{ isStored: true; src: string }>
  >(async () => ({ isStored: true, src: "https://files.example/shot.jpg" }));
  return { fetchImage, storeImage };
}

describe("resolveProductShotStyleId", () => {
  it("prefers an explicit style, then the brand's art direction, then the default", () => {
    const withDoc = brandContext(formatArtDirectionSection("soft-mesh"));
    expect(resolveProductShotStyleId({ styleId: "bold-block", brandGenerationContext: withDoc })).toBe("bold-block");
    expect(resolveProductShotStyleId({ styleId: undefined, brandGenerationContext: withDoc })).toBe("soft-mesh");
    expect(resolveProductShotStyleId({ styleId: undefined, brandGenerationContext: null })).toBe("gradient-glow");
  });
});

describe("createProductShot", () => {
  it("composites in the brand's chosen style and registers a generated library image with its source", async () => {
    const { fetchImage, storeImage } = stubs(await screenshotBytes());
    const outcome = await createProductShot({
      sessionId: "session_me",
      sourceUrl: "https://files.example/screen.png",
      sizeId: "square",
      brandGenerationContext: brandContext(formatArtDirectionSection("tilted-float")),
      fetchImage,
      storeImage,
    });
    expect(outcome).toMatchObject({ isOk: true, src: "https://files.example/shot.jpg", styleId: "tilted-float", width: 1200, height: 1200 });
    const stored = storeImage.mock.calls[0]![0];
    expect(stored.mimeType).toBe("image/jpeg");
    expect(stored.registration).toMatchObject({
      sessionId: "session_me",
      prompt: "Product shot · Tilted float · Square",
      sourceUrl: "https://files.example/screen.png",
    });
    const metadata = await sharp(Buffer.from(stored.base64, "base64")).metadata();
    expect([metadata.width, metadata.height]).toEqual([1200, 1200]);
  }, 30_000);

  it("passes a fetch refusal through as a 422", async () => {
    const outcome = await createProductShot({
      sessionId: "session_me",
      sourceUrl: "https://files.example/missing.png",
      sizeId: "wide",
      brandGenerationContext: null,
      fetchImage: async () => ({ isOk: false, message: "We couldn't reach that address." }),
      storeImage: vi.fn(),
    });
    expect(outcome).toEqual({ isOk: false, status: 422, message: "We couldn't reach that address." });
  });

  it("answers 422 for bytes that are not an image and 502 when storage fails", async () => {
    const notImage = stubs(new Uint8Array([1, 2, 3]));
    expect(
      await createProductShot({
        sessionId: null,
        sourceUrl: "https://files.example/a.png",
        sizeId: "wide",
        brandGenerationContext: null,
        ...notImage,
      }),
    ).toMatchObject({ isOk: false, status: 422 });
    expect(notImage.storeImage).not.toHaveBeenCalled();

    const { fetchImage } = stubs(await screenshotBytes());
    expect(
      await createProductShot({
        sessionId: null,
        sourceUrl: "https://files.example/a.png",
        sizeId: "wide",
        brandGenerationContext: null,
        fetchImage,
        storeImage: async () => ({ isStored: false as const, message: "nope" }),
      }),
    ).toMatchObject({ isOk: false, status: 502 });
  }, 30_000);
});
