import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpCaller } from "./caller";

vi.mock("server-only", () => ({}));
vi.mock("@convex/_generated/api", () => {
  const ref = (name: string) => ({ name });
  return {
    api: {
      files: { generateUploadUrl: ref("files:generateUploadUrl") },
      assets: { register: ref("assets:register") },
      documents: { applyOperations: ref("documents:applyOperations") },
    },
  };
});
const loadOwnedDraft = vi.fn();
vi.mock("./tools", () => ({
  loadOwnedDraft: (...args: unknown[]) => loadOwnedDraft(...args),
  previewDoc: async () => ({ base64: "AAAA", mimeType: "image/jpeg", widthPx: 600, heightPx: 900, isTruncated: false }),
  buildEditorUrl: ({ origin, documentId }: { origin: string; documentId: string }) => `${origin}/studio?doc=${documentId}`,
}));
vi.mock("./tool-kit", () => ({
  errorResult: (error: Error) => ({ isError: true, content: [{ type: "text", text: error.message }] }),
  screenshotBlocks: () => [],
}));
const fetchRemoteImage = vi.fn();
vi.mock("@/lib/remote-image-fetch", () => ({ fetchRemoteImage: (url: string) => fetchRemoteImage(url) }));

const { inspectSlices, rebuildSlices } = await import("./tools-slices");
const { importHtmlEmail } = await import("@/lib/html-email-import");

const SLICED = importHtmlEmail({
  html: `<html><body>${[0, 1, 2]
    .map((index) => `<table width="600"><tr><td><img src="https://cdn.test/slice-${index}.jpg" width="600" alt="Slice ${index}"></td></tr></table>`)
    .join("")}</body></html>`,
}).document;
const SECTIONS = SLICED.root?.type === "root" ? [...SLICED.root.childrenIds] : [];

async function yellowSlice(): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width: 1200, height: 600, channels: 3, background: "#ffd60a" } }).jpeg().toBuffer());
}

function createCaller() {
  const mutations: Array<{ name: string; args: Record<string, unknown> }> = [];
  const convex = {
    query: vi.fn(),
    mutation: vi.fn(async (ref: { name: string }, args: Record<string, unknown>) => {
      mutations.push({ name: ref.name, args });
      if (ref.name === "files:generateUploadUrl") return "https://upload.test/post";
      if (ref.name === "assets:register") return { url: `https://cdn.flock.test/${mutations.length}.jpg` };
      if (ref.name === "documents:applyOperations") return { isOk: true };
      throw new Error(`unexpected mutation ${ref.name}`);
    }),
  };
  return { caller: { convex, sessionId: "u1", userId: "u1" } as unknown as McpCaller, mutations };
}

beforeEach(async () => {
  const bytes = await yellowSlice();
  fetchRemoteImage.mockResolvedValue({ isOk: true, url: new URL("https://cdn.test/x.jpg"), bytes, contentType: "image/jpeg" });
  loadOwnedDraft.mockResolvedValue({ documentId: "d1", canvasId: "c1", name: "Holiday", doc: SLICED, storedDoc: SLICED });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ storageId: "st1" }), { status: 200 })));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("inspectSlices", () => {
  it("returns each slice with a grid preview and its band color", async () => {
    const { caller } = createCaller();
    const slices = await inspectSlices({ caller, documentId: "d1", sectionIds: SECTIONS.slice(0, 2) });
    expect(slices).toHaveLength(2);
    expect(slices[0]!.src).toBe("https://cdn.test/slice-0.jpg");
    expect(slices[0]!.preview).toMatchObject({ widthPx: 600, heightPx: 300, naturalWidth: 1200 });
    expect(slices[0]!.edgeColor).toMatch(/^#f/);
  });

  it("refuses sections that are not consecutive", async () => {
    const { caller } = createCaller();
    await expect(inspectSlices({ caller, documentId: "d1", sectionIds: [SECTIONS[0]!, SECTIONS[2]!] })).rejects.toThrow(/consecutive/);
  });
});

describe("rebuildSlices", () => {
  it("replaces the slices with one live section in one batch, cuts stored at display size", async () => {
    const { caller, mutations } = createCaller();
    const rebuilt = await rebuildSlices({
      caller,
      origin: "https://flock.test",
      documentId: "d1",
      sectionIds: SECTIONS.slice(1, 3),
      spec: {
        items: [
          { photos: [{ sectionId: SECTIONS[1]!, box: { x: 0, y: 0, width: 0.5, height: 1 }, alt: "Juice" }], radius: 12 },
          { heading: "Ginger shot" },
          { button: { label: "Cheers", fill: "#d4e157", textColor: "#1f3d2b" } },
        ],
      },
    });
    expect(rebuilt.background).toMatch(/^#f/);
    const register = mutations.filter((mutation) => mutation.name === "assets:register");
    expect(register).toHaveLength(1);
    expect(register[0]!.args).toMatchObject({ kind: "scraped", alt: "Juice", sourceUrl: "https://cdn.test/slice-1.jpg" });
    const apply = mutations.find((mutation) => mutation.name === "documents:applyOperations")!;
    const ops = apply.args.ops as Array<{ name: string; blockId?: string; index?: number; children?: Array<{ type: string; properties: { width?: number } }> }>;
    expect(ops.map((op) => op.name)).toEqual(["removeBlock", "removeBlock", "addSection"]);
    expect(ops.slice(0, 2).map((op) => op.blockId)).toEqual(SECTIONS.slice(1, 3));
    expect(ops[2]!.index).toBe(1);
    const image = ops[2]!.children!.find((block) => block.type === "image")!;
    expect(image.properties.width).toBe(300);
  });

  it("refuses a cut from a slice that is not being rebuilt", async () => {
    const { caller, mutations } = createCaller();
    await expect(
      rebuildSlices({
        caller,
        origin: "https://flock.test",
        documentId: "d1",
        sectionIds: [SECTIONS[0]!],
        spec: { items: [{ photos: [{ sectionId: SECTIONS[2]!, box: { x: 0, y: 0, width: 1, height: 1 }, alt: "x" }] }] },
      }),
    ).rejects.toThrow(/not being rebuilt/);
    expect(mutations).toHaveLength(0);
  });
});
