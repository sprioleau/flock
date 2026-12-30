import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { layeredArtPatchSchema, type LayeredArtPatch } from "@flock/email-sdk";
import { loadTestFonts } from "../test-support/graphic-fixtures";
import { getCenter } from "./geometry";
import { createStarterArt } from "@/components/content/layers/layer-edits";
import { describeLayeredArt, parseLayeredArt, type LayeredArt } from "./recipe";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/auth-server", () => ({ fetchAuthQuery: vi.fn(), fetchAuthMutation: vi.fn() }));
vi.mock("../fonts-server", async () => {
  const { readFileSync } = await import("node:fs");
  const { createRequire } = await import("node:module");
  const bytes = readFileSync(createRequire(import.meta.url).resolve("next/dist/compiled/@vercel/og/Geist-Regular.ttf"));
  return { loadGraphicFontFile: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), loadGraphicFonts: async () => loadTestFonts() };
});
vi.mock("../load-image", async (importOriginal) => {
  const original = await importOriginal<typeof import("../load-image")>();
  return {
    ...original,
    loadGraphicImage: async ({ url }: { url: string }) => {
      const bytes = await sharp({ create: { width: 400, height: 200, channels: 3, background: "#22aa66" } }).png().toBuffer();
      return { isOk: true, image: await original.measureGraphicImage({ url, bytes: new Uint8Array(bytes) }) };
    },
  };
});

const { createLayeredPicture, startAgentLayers } = await import("./create-layered-art");
const loadFont = async () => ({ family: "Geist" });

const SIGN: LayeredArtPatch = {
  width: 400,
  height: 200,
  layers: [
    { id: "sign", type: "shape", x: 50, y: 60, width: 300, height: 80, fill: "#b300ae", radius: 8, group: "sale" },
    { id: "sign-text", type: "text", text: "30% OFF", x: 50, y: 75, width: 300, size: 40, fill: "#ffffff", group: "sale" },
  ],
  tilts: [{ group: "sale", degrees: -6 }],
};

async function start(patch: LayeredArtPatch, saved: LayeredArt | null = null) {
  const result = await startAgentLayers({ patch: layeredArtPatchSchema.parse(patch), savedRecipe: saved === null ? null : JSON.stringify(saved), loadFont });
  if (!result.isOk) {
    throw new Error(result.message);
  }
  return result.art;
}

describe("layered art", () => {
  it("tilts a sign and its words as one", async () => {
    const art = await start(SIGN);
    expect(art.layers.map((layer) => layer.rotation)).toEqual([-6, -6]);
    const [sign, words] = art.layers.map(getCenter);
    expect(Math.abs(sign!.x - 200)).toBeLessThan(1);
    expect(Math.abs(words!.x - sign!.x)).toBeLessThan(2);
  });

  it("changes one word and keeps everything else", async () => {
    const before = await start(SIGN);
    const after = await start({ layers: [{ id: "sign-text", text: "40% OFF" }] }, before);
    expect(after.layers[0]).toEqual(before.layers[0]);
    expect(after.layers[1]).toEqual({ ...before.layers[1], text: "40% OFF" });
  });

  it("names the layers it has when an id is unknown", async () => {
    const saved = await start(SIGN);
    const result = await startAgentLayers({ patch: { layers: [{ id: "headline", text: "Hi" }] }, savedRecipe: JSON.stringify(saved), loadFont });
    expect(result).toMatchObject({ isOk: false, message: expect.stringContaining('sign-text ("30% OFF")') });
  });

  it("needs a size and layers to start a new picture", async () => {
    expect(await startAgentLayers({ patch: { layers: [] }, savedRecipe: null, loadFont })).toMatchObject({ isOk: false });
  });

  it("keeps a photo's proportions", async () => {
    const art = await start({ width: 300, height: 300, layers: [{ id: "photo", type: "image", src: "https://files.test/a.png", width: 300 }] });
    expect(art.layers[0]).toMatchObject({ width: 300, height: 150 });
  });

  it("bakes at twice the size with clear corners, words as alt text and layers that reopen", async () => {
    const storeImage = vi.fn<typeof import("@/app/api/generate-image/generation").storeImageInConvex>(async () => ({ isStored: true, src: "https://files.test/art.png" }));
    const made = await createLayeredPicture({ sessionId: "s", art: await start(SIGN), storeImage });
    expect(made).toMatchObject({ isOk: true, alt: "30% OFF", findings: [] });
    const stored = storeImage.mock.calls[0]![0];
    const { data, info } = await sharp(Buffer.from(stored.base64, "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height, data[3]]).toEqual([800, 400, 0]);
    const saved = parseLayeredArt(stored.registration?.graphicRecipe);
    expect(saved?.layers[1]).toMatchObject({ type: "text", text: "30% OFF", rotation: -6 });
  });

  it("reads the words from top to bottom, and left to right on one line", async () => {
    const art = await start({
      width: 400,
      height: 200,
      layers: [
        { id: "c", type: "text", text: "last", x: 0, y: 120, size: 20 },
        { id: "b", type: "text", text: "second", x: 200, y: 22, size: 20 },
        { id: "a", type: "text", text: "first", x: 0, y: 20, size: 20 },
      ],
    });
    expect(describeLayeredArt(art)).toBe("first second last");
  });

  it("keeps what the photo showed when words are added on top", async () => {
    const art = createStarterArt({ photo: { src: "https://files.test/a.png", width: 400, height: 200, alt: "20% OFF" }, font: { family: "Geist" }, color: "#111111", onColor: "#ffffff" });
    const result = await startAgentLayers({ patch: { layers: [{ id: "badge", type: "text", text: "today only", x: 0, y: 0, size: 20 }] }, savedRecipe: JSON.stringify(art), loadFont });
    expect(result.isOk && describeLayeredArt(result.art)).toBe("20% OFF, today only");
    const swapped = await startAgentLayers({ patch: { layers: [{ id: art.layers[0]!.id, src: "https://files.test/b.png" }] }, savedRecipe: JSON.stringify(art), loadFont });
    expect(swapped.isOk && describeLayeredArt(swapped.art)).toBe("");
  });

  it("says when words run off the picture", async () => {
    const made = await createLayeredPicture({
      sessionId: null,
      art: await start({ width: 200, height: 60, layers: [{ id: "low", type: "text", text: "Too low", x: 0, y: 50, size: 20 }] }),
      storeImage: async () => ({ isStored: true, src: "https://files.test/art.png" }),
    });
    expect(made).toMatchObject({ findings: [{ layerId: "low", message: '"Too low" runs off the picture' }] });
  });
});
