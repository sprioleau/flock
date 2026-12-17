import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpCaller } from "./caller";

vi.mock("server-only", () => ({}));
vi.mock("@convex/_generated/api", () => ({
  api: { files: { generateUploadUrl: { name: "files:generateUploadUrl" } }, assets: { register: { name: "assets:register" } } },
}));
const fetchRemoteImage = vi.fn();
vi.mock("@/lib/remote-image-fetch", () => ({ fetchRemoteImage: (url: string) => fetchRemoteImage(url) }));

const { animateImages } = await import("./tools-animate");

function createCaller() {
  const mutations: Array<{ name: string; args: Record<string, unknown> }> = [];
  const convex = {
    mutation: vi.fn(async (ref: { name: string }, args: Record<string, unknown>) => {
      mutations.push({ name: ref.name, args });
      return ref.name === "files:generateUploadUrl" ? "https://upload.test" : { url: "https://cdn.flock.test/pour.gif" };
    }),
  };
  return { caller: { convex, sessionId: "u1", userId: "u1" } as unknown as McpCaller, mutations };
}

let uploaded: Blob | null = null;
beforeEach(async () => {
  const bytes = new Uint8Array(await sharp({ create: { width: 400, height: 300, channels: 3, background: "#ffd60a" } }).jpeg().toBuffer());
  fetchRemoteImage.mockResolvedValue({ isOk: true, url: new URL("https://cdn.test/a.jpg"), bytes, contentType: "image/jpeg" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: Blob }) => {
      uploaded = init.body;
      return new Response(JSON.stringify({ storageId: "st1" }), { status: 200 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("animateImages", () => {
  it("makes a GIF from the photos and saves it to the content studio", async () => {
    const { caller, mutations } = createCaller();
    const made = await animateImages({ caller, imageUrls: ["https://cdn.test/a.jpg", "https://cdn.test/b.jpg"], effect: "slideshow", width: 280, aspect: "1:1", holdMs: undefined, name: "Lineup", alt: "Three bottles in turn" });
    expect(made).toMatchObject({ url: "https://cdn.flock.test/pour.gif", width: 280, height: 280, frameCount: 12 });
    expect(uploaded?.type).toBe("image/gif");
    expect(mutations.at(-1)).toMatchObject({ name: "assets:register", args: { kind: "uploaded", name: "Lineup", alt: "Three bottles in turn" } });
  });

  it("explains a slideshow of one photo instead of saving anything", async () => {
    const { caller, mutations } = createCaller();
    await expect(
      animateImages({ caller, imageUrls: ["https://cdn.test/a.jpg"], effect: "slideshow", width: 280, aspect: undefined, holdMs: undefined, name: "x", alt: "x" }),
    ).rejects.toThrow(/two photos/);
    expect(mutations).toHaveLength(0);
  });
});
