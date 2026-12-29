import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/auth-server", () => ({ fetchAuthQuery: vi.fn(), fetchAuthMutation: vi.fn() }));
vi.mock("@/lib/graphics/fonts-server", async () => {
  const { readFileSync } = await import("node:fs");
  const { createRequire } = await import("node:module");
  const bytes = readFileSync(createRequire(import.meta.url).resolve("next/dist/compiled/@vercel/og/Geist-Regular.ttf"));
  return { loadGraphicFontFile: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
});
const stored = vi.hoisted(() => [] as { bytes: Uint8Array; graphicRecipe?: string; alt: string | null }[]);
vi.mock("./images", () => ({
  loadImageBlock: vi.fn(),
  setBlockImage: vi.fn(),
  storeInContentStudio: vi.fn(async (input: (typeof stored)[number]) => {
    stored.push(input);
    return `https://files.test/${stored.length}.png`;
  }),
}));

const { makeLayers } = await import("./tools-layers");

function createCaller(savedRecipe: string | null) {
  const query = vi.fn(async (_reference: unknown, args: object) => ("url" in args ? savedRecipe : null));
  return { sessionId: "s", convex: { query } } as unknown as Parameters<typeof makeLayers>[0]["caller"];
}
const BASE = { origin: "https://flock.test", block: null, alt: null };

describe("layer_picture", () => {
  it("makes a tilted sign and changes one word of it later", async () => {
    const made = await makeLayers({
      ...BASE,
      caller: createCaller(null),
      editImageUrl: null,
      patch: {
        width: 300,
        height: 120,
        layers: [
          { id: "sign", type: "shape", x: 30, y: 30, width: 240, height: 60, fill: "#b300ae", group: "sale" },
          { id: "words", type: "text", text: "30% OFF", x: 30, y: 40, width: 240, size: 32, fill: "#ffffff", group: "sale" },
        ],
        tilts: [{ group: "sale", degrees: -4 }],
      },
    });
    expect(made).toMatchObject({ alt: "30% OFF", notes: [] });
    expect(await sharp(stored[0]!.bytes).metadata()).toMatchObject({ width: 600, height: 240, hasAlpha: true });

    const changed = await makeLayers({ ...BASE, caller: createCaller(stored[0]!.graphicRecipe!), editImageUrl: made.url, patch: { layers: [{ id: "words", text: "40% OFF" }] } });
    expect(changed.alt).toBe("40% OFF");
    expect(changed.art.layers.map((layer) => layer.rotation)).toEqual([-4, -4]);
  });

  it("says what is missing instead of baking an empty picture", async () => {
    await expect(makeLayers({ ...BASE, caller: createCaller(null), editImageUrl: null, patch: { layers: [] } })).rejects.toThrow("needs width, height and layers");
  });
});
