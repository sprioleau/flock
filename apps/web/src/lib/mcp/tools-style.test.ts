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

const { analyzeCampaigns, readBrandStyleDocs, registerStyleTools, saveBrandStyleDocs } = await import("./tools-style");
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
    const analysis = await analyzeCampaigns({ caller, origin: ORIGIN, emailId: "c_campaigns", documentIds: undefined, includeScreenshots: true });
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
    const analysis = await analyzeCampaigns({ caller, origin: ORIGIN, emailId: undefined, documentIds: ["d1", "d2", "d1"], includeScreenshots: false });
    expect(analysis.documentIds).toEqual(["d1", "d2"]);
    expect(previewDoc).not.toHaveBeenCalled();
  });

  it("needs exactly one of emailId and documentIds", async () => {
    const { caller } = createCaller();
    await expect(
      analyzeCampaigns({ caller, origin: ORIGIN, emailId: undefined, documentIds: undefined, includeScreenshots: false }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      analyzeCampaigns({ caller, origin: ORIGIN, emailId: "c_campaigns", documentIds: ["d1", "d2"], includeScreenshots: false }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("says how to get more campaigns when the email holds only one", async () => {
    const { caller } = createCaller();
    await expect(
      analyzeCampaigns({ caller, origin: ORIGIN, emailId: "c_one", documentIds: undefined, includeScreenshots: false }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", message: expect.stringContaining("at least 2"), next: expect.stringContaining("import_email") });
  });

  it("reads someone else's email as not found", async () => {
    const { caller } = createCaller();
    await expect(
      analyzeCampaigns({ caller, origin: ORIGIN, emailId: "c_theirs", documentIds: undefined, includeScreenshots: false }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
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
