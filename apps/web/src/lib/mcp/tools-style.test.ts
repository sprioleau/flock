import { ConvexError } from "convex/values";
import { describe, expect, it, vi } from "vitest";
import type { McpCaller } from "./caller";

vi.mock("server-only", () => ({}));
vi.mock("@convex/_generated/api", () => {
  const ref = (name: string) => ({ name });
  return {
    api: {
      canvases: { listMyCanvases: ref("canvases:listMyCanvases") },
      documents: { listDocumentsByCanvas: ref("documents:listDocumentsByCanvas") },
      brandKits: {
        getBrandKitById: ref("brandKits:getBrandKitById"),
        updateBrandKitStyleDocs: ref("brandKits:updateBrandKitStyleDocs"),
      },
    },
  };
});
const loadOwnedDraft = vi.fn();
const previewDoc = vi.fn(async () => ({ base64: "AAAA", mimeType: "image/jpeg", widthPx: 375, heightPx: 800, isTruncated: false }));
vi.mock("./tools", () => ({
  loadOwnedDraft: (...args: unknown[]) => loadOwnedDraft(...args),
  previewDoc: (...args: unknown[]) => previewDoc(...(args as [])),
  buildEditorUrl: ({ origin, documentId }: { origin: string; documentId: string }) => `${origin}/studio?doc=${documentId}`,
}));
vi.mock("./tool-kit", () => ({
  errorResult: (error: Error) => ({ isError: true, content: [{ type: "text", text: error.message }] }),
  screenshotBlocks: (preview: { name: string }) => [{ type: "text", text: `Draft "${preview.name}"` }, { type: "image", data: "AAAA", mimeType: "image/jpeg" }],
}));

const { analyzeCampaigns, describeCampaignAnalysis, readBrandStyleDocs, registerStyleTools, saveBrandStyleDocs } = await import("./tools-style");
type MeasuredCampaignImage = import("@/lib/image-traits/read-campaign-image-traits").MeasuredCampaignImage;
const { importHtmlEmail } = await import("@/lib/html-email-import");

const ORIGIN = "https://flock.test";

function slicedDoc() {
  const slices = Array.from({ length: 4 }, (_, index) => `<table width="600"><tr><td><img src="https://cdn.test/${index}.jpg" width="600" alt="Slice"></td></tr></table>`).join("");
  return importHtmlEmail({ html: `<html><body>${slices}</body></html>` }).document;
}

const DRAFTS: Record<string, Array<{ _id: string; name: string }>> = {
  c_campaigns: [
    { _id: "d1", name: "Holiday" },
    { _id: "d2", name: "Gift guide" },
    { _id: "d3", name: "Recipe" },
  ],
  c_one: [{ _id: "d9", name: "Only" }],
};

type StoredKit = { name: string; emailDesignDoc?: { markdown: string; origin: string }; imageStyleDoc?: { markdown: string; origin: string } };

function createCaller({ kits = {} as Record<string, StoredKit> } = {}) {
  const stored = structuredClone(kits);
  const convex = {
    query: vi.fn(async (ref: { name: string }, args: Record<string, string>) => {
      if (ref.name === "canvases:listMyCanvases") return Object.keys(DRAFTS).map((canvasId) => ({ canvasId, title: canvasId, updatedAtMs: 1 }));
      if (ref.name === "documents:listDocumentsByCanvas") return DRAFTS[args.canvasId] ?? [];
      if (ref.name === "brandKits:getBrandKitById") {
        const kit = stored[args.kitId];
        return kit === undefined ? null : { kitId: args.kitId, ...kit };
      }
      throw new Error(`unexpected query ${ref.name}`);
    }),
    mutation: vi.fn(async (ref: { name: string }, args: Record<string, string | undefined>) => {
      if (ref.name !== "brandKits:updateBrandKitStyleDocs") throw new Error(`unexpected mutation ${ref.name}`);
      const kit = stored[args.kitId!]!;
      if ((args.imageStyleMarkdown ?? "").length > 50) throw new ConvexError("Image style guidance can be up to 12000 characters.");
      if (args.emailDesignMarkdown !== undefined) kit.emailDesignDoc = { markdown: args.emailDesignMarkdown, origin: "user" };
      if (args.imageStyleMarkdown !== undefined) kit.imageStyleDoc = { markdown: args.imageStyleMarkdown, origin: "user" };
      return null;
    }),
  };
  return { caller: { convex, sessionId: "u1", userId: "u1" } as unknown as McpCaller, convex };
}

describe("analyzeCampaigns", () => {
  it("reads every draft of the email, digests them and screenshots each at mobile width", async () => {
    loadOwnedDraft.mockImplementation(async (_caller: unknown, id: string) => ({ documentId: id, canvasId: "c_campaigns", name: `Name ${id}`, doc: slicedDoc() }));
    previewDoc.mockClear();
    const { caller } = createCaller();
    const analysis = await analyzeCampaigns({ caller, origin: ORIGIN, emailId: "c_campaigns", documentIds: undefined, includeScreenshots: true, includeImageTraits: false });
    expect(analysis.documentIds).toEqual(["d1", "d2", "d3"]);
    expect(analysis.digest.campaignCount).toBe(3);
    expect(analysis.digest.patterns.map((pattern) => pattern.pattern)).toContain(
      "Built as full-width image slices: the design lives in the pictures, so read the screenshots",
    );
    expect(previewDoc).toHaveBeenCalledTimes(3);
    expect(previewDoc).toHaveBeenCalledWith(expect.objectContaining({ width: "mobile" }));
    expect(analysis.previews[0]).toMatchObject({ documentId: "d1", editorUrl: `${ORIGIN}/studio?doc=d1` });
  });

  it("skips the screenshots when asked", async () => {
    previewDoc.mockClear();
    const { caller } = createCaller();
    const analysis = await analyzeCampaigns({ caller, origin: ORIGIN, emailId: undefined, documentIds: ["d1", "d2", "d1"], includeScreenshots: false, includeImageTraits: false });
    expect(analysis.documentIds).toEqual(["d1", "d2"]);
    expect(previewDoc).not.toHaveBeenCalled();
  });

  it("needs exactly one of emailId and documentIds", async () => {
    const { caller } = createCaller();
    await expect(
      analyzeCampaigns({ caller, origin: ORIGIN, emailId: undefined, documentIds: undefined, includeScreenshots: false, includeImageTraits: false }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      analyzeCampaigns({ caller, origin: ORIGIN, emailId: "c_campaigns", documentIds: ["d1", "d2"], includeScreenshots: false, includeImageTraits: false }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("says how to get more campaigns when the email holds only one", async () => {
    const { caller } = createCaller();
    await expect(
      analyzeCampaigns({ caller, origin: ORIGIN, emailId: "c_one", documentIds: undefined, includeScreenshots: false, includeImageTraits: false }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", message: expect.stringContaining("at least 2"), next: expect.stringContaining("import_email") });
  });

  it("reads someone else's email as not found", async () => {
    const { caller } = createCaller();
    await expect(
      analyzeCampaigns({ caller, origin: ORIGIN, emailId: "c_theirs", documentIds: undefined, includeScreenshots: false, includeImageTraits: false }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

function imageDoc(srcs: string[]) {
  return Object.fromEntries(srcs.map((src, index) => [`img${index}`, { id: `img${index}`, type: "image", properties: { src }, children: [] }]));
}

function flatCutOut(documentId: string, url: string): MeasuredCampaignImage {
  return {
    documentId,
    url,
    width: 600,
    height: 600,
    colorCount: 3,
    topColorShare: 0.95,
    flatPixelShare: 0.9,
    rendering: "flat-graphic",
    framing: "cut-out-solid",
    backgroundHex: "#f4c6d0",
    subjectHex: "#1f5a3a",
    subjectCount: 1,
    subjectBackgroundRelation: "contrasting",
    textRowShare: 0,
    hasLikelyText: false,
    hasLargeType: false,
    typeSide: null,
  };
}

describe("analyzeCampaigns image build", () => {
  it("measures the campaigns' images and sums them up as an Image Build section for image-style.md", async () => {
    loadOwnedDraft.mockImplementation(async (_caller: unknown, id: string) => ({
      documentId: id,
      canvasId: "c_campaigns",
      name: `Name ${id}`,
      doc: imageDoc([`https://cdn.test/${id}-hero.png`, `https://cdn.test/${id}-tile.png`]),
    }));
    const readImageTraits = vi.fn(async ({ sources }: { sources: ReadonlyArray<{ documentId: string; url: string }> }) =>
      sources.map((source) => flatCutOut(source.documentId, source.url)),
    );
    const { caller } = createCaller();
    const analysis = await analyzeCampaigns({
      caller,
      origin: ORIGIN,
      emailId: undefined,
      documentIds: ["d1", "d2"],
      includeScreenshots: false,
      includeImageTraits: true,
      readImageTraits,
    });
    expect(readImageTraits.mock.calls[0]![0].sources.map((source) => source.url)).toEqual([
      "https://cdn.test/d1-hero.png",
      "https://cdn.test/d2-hero.png",
      "https://cdn.test/d1-tile.png",
      "https://cdn.test/d2-tile.png",
    ]);
    expect(analysis.imageTraits).toHaveLength(4);
    expect(analysis.imageBuild!.directions).toContain("cut-out single subjects on a solid #f4c6d0 background");
    const text = describeCampaignAnalysis(analysis);
    expect(text).toContain("## Image Build");
    expect(text).toContain("Directions: flat");
    expect(text).toContain("word for word");
  });

  it("reads no image when image traits are off, and says nothing about the image build", async () => {
    const readImageTraits = vi.fn();
    const { caller } = createCaller();
    const analysis = await analyzeCampaigns({
      caller,
      origin: ORIGIN,
      emailId: "c_campaigns",
      documentIds: undefined,
      includeScreenshots: false,
      includeImageTraits: false,
      readImageTraits,
    });
    expect(readImageTraits).not.toHaveBeenCalled();
    expect(analysis.imageBuild).toBeNull();
    expect(describeCampaignAnalysis(analysis)).not.toContain("Measured from the pixels");
  });
});

describe("brand style docs", () => {
  it("reads both docs with who wrote them, and empty strings when none are saved", async () => {
    const { caller } = createCaller({
      kits: { kit1: { name: "Graza", emailDesignDoc: { markdown: "## Design", origin: "scraped" } } },
    });
    expect(await readBrandStyleDocs(caller, "kit1")).toEqual({
      brandKitId: "kit1",
      brandName: "Graza",
      emailDesign: "## Design",
      emailDesignOrigin: "scraped",
      imageStyle: "",
      imageStyleOrigin: null,
    });
  });

  it("reads someone else's kit as not found", async () => {
    const { caller } = createCaller();
    await expect(readBrandStyleDocs(caller, "nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("sends only the docs passed and returns the saved and previous versions", async () => {
    const { caller, convex } = createCaller({ kits: { kit1: { name: "Graza", imageStyleDoc: { markdown: "## Old photos", origin: "scraped" } } } });
    const { saved, previous } = await saveBrandStyleDocs({ caller, brandKitId: "kit1", emailDesign: "## Learned", imageStyle: undefined });
    expect(convex.mutation).toHaveBeenCalledWith(expect.anything(), { sessionId: "u1", kitId: "kit1", emailDesignMarkdown: "## Learned" });
    expect(saved).toMatchObject({ emailDesign: "## Learned", emailDesignOrigin: "user", imageStyle: "## Old photos" });
    expect(previous.emailDesign).toBe("");
  });

  it("refuses an empty save and turns a validation error into INVALID_INPUT", async () => {
    const { caller } = createCaller({ kits: { kit1: { name: "Graza" } } });
    await expect(saveBrandStyleDocs({ caller, brandKitId: "kit1", emailDesign: undefined, imageStyle: undefined })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    await expect(
      saveBrandStyleDocs({ caller, brandKitId: "kit1", emailDesign: undefined, imageStyle: "x".repeat(60) }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", message: expect.stringContaining("12000") });
  });
});

describe("registration", () => {
  it("registers the three tools with honest annotations", () => {
    const tools = new Map<string, { annotations: Record<string, boolean> }>();
    const server = { registerTool: (name: string, config: { annotations: Record<string, boolean> }) => tools.set(name, config) };
    registerStyleTools({ server, caller: createCaller().caller, origin: ORIGIN } as never);
    expect([...tools.keys()]).toEqual(["analyze_campaigns", "get_brand_style_docs", "save_brand_style_docs"]);
    expect(tools.get("analyze_campaigns")!.annotations.readOnlyHint).toBe(true);
    expect(tools.get("get_brand_style_docs")!.annotations.readOnlyHint).toBe(true);
    expect(tools.get("save_brand_style_docs")!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });
});
