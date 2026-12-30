import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { createGraphicRecipe, parseGraphicRecipe } from "./recipe";
import { createTestBrand, loadTestFonts } from "./test-support/graphic-fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/auth-server", () => ({ fetchAuthQuery: vi.fn(), fetchAuthMutation: vi.fn() }));
vi.mock("./fonts-server", () => ({ loadGraphicFonts: async () => loadTestFonts() }));
vi.mock("./load-image", async (importOriginal) => {
  const original = await importOriginal<typeof import("./load-image")>();
  return {
    ...original,
    loadGraphicImage: async ({ url, isLogo = false }: { url: string; isLogo?: boolean }) => {
      const size = isLogo ? { width: 400, height: 100 } : { width: 1600, height: 1000 };
      const bytes = await sharp({ create: { ...size, channels: 4, background: isLogo ? "#13112b" : "#22aa66" } }).png().toBuffer();
      return { isOk: true, image: await original.measureGraphicImage({ url, bytes: new Uint8Array(bytes) }) };
    },
  };
});

const { startAgentGraphic } = await import("./agent-graphic");
const { createGraphic } = await import("./create-graphic");

const SHOT = "https://files.test/app.png";
const loadBrand = async () => createTestBrand();

describe("startAgentGraphic", () => {
  it("edits the graphic a person made instead of starting over", async () => {
    const saved = createGraphicRecipe({ brand: createTestBrand(), patch: { headline: "Spring lot", layout: "tilt", productUrl: SHOT } });
    const start = await startAgentGraphic({
      patch: { ground: "dark" },
      currentSrc: "https://files.test/graphic.png",
      savedRecipe: JSON.stringify(saved),
      loadBrand: () => Promise.reject(new Error("the saved brand is kept")),
    });
    expect(start).toEqual({ isOk: true, recipe: saved });
  });

  it("uses the block's own picture as the product", async () => {
    const start = await startAgentGraphic({ patch: { headline: "Hi" }, currentSrc: SHOT, savedRecipe: null, loadBrand });
    expect(start).toMatchObject({ isOk: true, recipe: { productUrl: SHOT, layout: "corner" } });
  });

  it("falls back to words only when the block holds a placeholder", async () => {
    const start = await startAgentGraphic({ patch: { headline: "Hi" }, currentSrc: "https://placehold.co/600x400", savedRecipe: null, loadBrand });
    expect(start).toMatchObject({ isOk: true, recipe: { productUrl: null, layout: "type" } });
  });

  it("asks for what a new graphic is missing", async () => {
    const input = { currentSrc: null, savedRecipe: null, loadBrand };
    expect(await startAgentGraphic({ ...input, patch: { ground: "dark" } })).toMatchObject({ isOk: false, message: expect.stringContaining("headline") });
    expect(await startAgentGraphic({ ...input, patch: { headline: "Hi", layout: "side" } })).toMatchObject({ isOk: false, message: expect.stringContaining("product image") });
  });
});

describe("createGraphic", () => {
  it("corrects the agent's mistakes, bakes the picture and keeps its recipe", async () => {
    const storeImage = vi.fn(async (input: { base64: string; mimeType: string; registration?: { graphicRecipe?: string } }) => {
      void input;
      return { isStored: true as const, src: "https://files.test/baked.png" };
    });
    const made = await createGraphic({
      sessionId: "me",
      recipe: createGraphicRecipe({ brand: createTestBrand(), patch: { productUrl: SHOT } }),
      patch: { headline: "Every draft, on *one canvas.*", ground: "dark", logoTone: "original", productX: -30 },
      shouldFix: true,
      storeImage: storeImage as never,
    });
    expect(made).toMatchObject({ isOk: true, alt: "Every draft, on one canvas.", findings: [], recipe: { logoTone: "auto", productX: 0 } });
    const stored = storeImage.mock.calls[0]![0];
    expect(await sharp(Buffer.from(stored.base64, "base64")).metadata()).toMatchObject({ width: 1200, height: 800 });
    expect(parseGraphicRecipe(stored.registration?.graphicRecipe)).toMatchObject({ headline: "Every draft, on *one canvas.*", ground: "dark" });
  });

  it("leaves a person's own choices alone", async () => {
    const made = await createGraphic({
      sessionId: null,
      recipe: createGraphicRecipe({ brand: createTestBrand(), patch: { productUrl: SHOT, productX: -30 } }),
      storeImage: (async () => ({ isStored: true, src: "https://files.test/b.png" })) as never,
    });
    expect(made).toMatchObject({ isOk: true, recipe: { productX: -30 } });
  });
});
