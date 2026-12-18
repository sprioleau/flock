import { describe, expect, it, vi } from "vitest";
import type { Operation } from "@flock/email-sdk";
import type { McpCaller } from "./caller";

vi.mock("server-only", () => ({}));
vi.mock("@convex/_generated/api", () => {
  const ref = (name: string) => ({ name });
  return {
    api: {
      canvases: { listMyCanvases: ref("canvases:listMyCanvases") },
      documents: {
        listDocumentsByCanvas: ref("documents:listDocumentsByCanvas"),
        createDocument: ref("documents:createDocument"),
        getDocument: ref("documents:getDocument"),
      },
      brandKits: { getBrandKitById: ref("brandKits:getBrandKitById"), bindKitToCanvas: ref("brandKits:bindKitToCanvas") },
      savedSections: { listBrandComponents: ref("savedSections:listBrandComponents"), saveBrandComponent: ref("savedSections:saveBrandComponent") },
    },
  };
});
const loadOwnedDraft = vi.fn();
const applyOperations = vi.fn<(args: { documentId: string; ops: Operation[] }) => Promise<{ isOk: boolean }>>(async () => ({ isOk: true }));
vi.mock("./tools", () => ({
  loadOwnedDraft: (...args: unknown[]) => loadOwnedDraft(...args),
  previewDoc: async () => ({ base64: "AAAA", mimeType: "image/jpeg", widthPx: 600, heightPx: 900, isTruncated: false }),
  buildEditorUrl: ({ origin, documentId }: { origin: string; documentId: string }) => `${origin}/studio?doc=${documentId}`,
  createConvexBackend: () => ({ applyOperations }),
}));
vi.mock("./tool-kit", () => ({
  errorResult: (error: Error) => ({ isError: true, content: [{ type: "text", text: error.message }] }),
  screenshotBlocks: () => [],
}));

const { createBrandDraft, saveComponent } = await import("./tools-components");
const { describeSlots, liftComponent } = await import("@/lib/brand-components/brand-component");
const { importHtmlEmail } = await import("@/lib/html-email-import");
const { createEmptyDocument, applyOperations: applyOpsResult } = await import("@flock/email-sdk");

function applyOps(doc: ReturnType<typeof createEmptyDocument>, ops: Operation[]) {
  const result = applyOpsResult(doc, ops);
  if (!result.isOk) throw new Error(JSON.stringify(result).slice(0, 400));
  return result.doc;
}

const REFERENCE = importHtmlEmail({
  html: `<html><body>
    <table width="600" style="background-color:#f4efe6"><tr><td><img src="https://cdn.test/bottle.jpg" width="600" alt="Bottle"></td></tr></table>
    <table width="600" style="background-color:#f4efe6"><tr><td><h2>Meet Sizzle</h2></td></tr></table>
    <table width="600" style="background-color:#f4efe6"><tr><td><a href="https://x.test" style="background-color:#1f3d2b;color:#ffffff;padding:12px 24px;display:inline-block">Shop Sizzle</a></td></tr></table>
  </body></html>`,
}).document;
const REFERENCE_SECTIONS = REFERENCE.root?.type === "root" ? [...REFERENCE.root.childrenIds] : [];
const SPOTLIGHT = liftComponent({ doc: REFERENCE, sectionIds: REFERENCE_SECTIONS });

function createCaller({ kit = { kitId: "kit1", name: "Graza", variations: [] }, blocks = SPOTLIGHT }: { kit?: Record<string, unknown>; blocks?: unknown[] } = {}) {
  const mutations: Array<{ name: string; args: Record<string, unknown> }> = [];
  const convex = {
    query: vi.fn(async (ref: { name: string }, args: Record<string, string>) => {
      if (ref.name === "brandKits:getBrandKitById") return args.kitId === "kit1" ? kit : null;
      if (ref.name === "savedSections:listBrandComponents") return [{ _id: "comp1", name: "Product spotlight", useWhen: "One product", blocks }];
      if (ref.name === "canvases:listMyCanvases") return [{ canvasId: "canvas1", title: "Graza references", updatedAtMs: 1 }];
      if (ref.name === "documents:listDocumentsByCanvas") return [{ _id: "d1", name: "Holiday" }];
      if (ref.name === "documents:getDocument") return { doc: createEmptyDocument() };
      throw new Error(`unexpected query ${ref.name}`);
    }),
    mutation: vi.fn(async (ref: { name: string }, args: Record<string, unknown>) => {
      mutations.push({ name: ref.name, args });
      if (ref.name === "documents:createDocument") return { documentId: "d_new", canvasId: "canvas_new" };
      if (ref.name === "savedSections:saveBrandComponent") return { savedSectionId: "comp_saved" };
      return null;
    }),
  };
  return { caller: { convex, sessionId: "u1", userId: "u1" } as unknown as McpCaller, mutations };
}

const slots = describeSlots(SPOTLIGHT);
const FILLS = {
  [slots[0]!.slotId]: { src: "https://cdn.test/drizzle.jpg", alt: "Drizzle over greens" },
  [slots[1]!.slotId]: { text: "Drizzle is back" },
  [slots[2]!.slotId]: { label: "Shop Drizzle" },
};

describe("saveComponent", () => {
  it("lifts the sections from the owned draft and saves them on the kit", async () => {
    loadOwnedDraft.mockResolvedValue({ documentId: "d1", name: "Holiday", doc: REFERENCE });
    const { caller, mutations } = createCaller();
    const saved = await saveComponent({ caller, brandKitId: "kit1", documentId: "d1", sectionIds: REFERENCE_SECTIONS, name: "Spotlight", useWhen: undefined });
    expect(saved.componentId).toBe("comp_saved");
    expect(saved.slots.map((slot) => slot.kind)).toEqual(["image", "text", "button"]);
    expect(mutations[0]).toMatchObject({ name: "savedSections:saveBrandComponent", args: { kitId: "kit1", sourceDocumentId: "d1" } });
  });

  it("explains a module that spans backgrounds instead of saving it", async () => {
    const mixed = importHtmlEmail({
      html: `<html><body><table width="600" style="background-color:#000000"><tr><td><p>Dark</p></td></tr></table><table width="600" style="background-color:#ffffff"><tr><td><p>Light</p></td></tr></table></body></html>`,
    }).document;
    loadOwnedDraft.mockResolvedValue({ documentId: "d2", name: "Mixed", doc: mixed });
    const { caller, mutations } = createCaller();
    const ids = mixed.root?.type === "root" ? [...mixed.root.childrenIds] : [];
    await expect(saveComponent({ caller, brandKitId: "kit1", documentId: "d2", sectionIds: ids, name: "Both", useWhen: undefined })).rejects.toThrow(/different backgrounds/);
    expect(mutations).toHaveLength(0);
  });
});

describe("createBrandDraft", () => {
  it("adds a draft beside the references on the same email, built from the filled component", async () => {
    applyOperations.mockClear();
    const { caller, mutations } = createCaller();
    const created = await createBrandDraft({
      caller,
      origin: "https://flock.test",
      brandKitId: "kit1",
      emailId: "canvas1",
      emailName: undefined,
      draftName: "New: Drizzle",
      sections: [{ componentId: "comp1", fills: FILLS }],
    });
    expect(created).toMatchObject({ emailId: "canvas1", documentId: "d_new", name: "New: Drizzle", editorUrl: "https://flock.test/studio?doc=d_new" });
    expect(mutations[0]).toMatchObject({ name: "documents:createDocument", args: { canvasId: "canvas1", name: "New: Drizzle" } });
    const ops = applyOperations.mock.calls[0]![0].ops;
    const added = ops.filter((op) => op.name === "addSection");
    expect(added).toHaveLength(1);
    const blocks = added[0]!.name === "addSection" ? [added[0]!.section, ...(added[0]!.children ?? [])] : [];
    expect(describeSlots(blocks).map((slot) => slot.sample)).toEqual(["Drizzle over greens", "Drizzle is back", "Shop Drizzle"]);
  });

  it("creates nothing and names every broken section", async () => {
    applyOperations.mockClear();
    const { caller, mutations } = createCaller();
    await expect(
      createBrandDraft({
        caller,
        origin: "https://flock.test",
        brandKitId: "kit1",
        emailId: "canvas1",
        emailName: undefined,
        draftName: "Broken",
        sections: [{ componentId: "comp1", fills: {} }, { componentId: "missing", fills: {} }, { templateId: "no-such-template", params: {} }],
      }),
    ).rejects.toThrow(/Section 1 \(Product spotlight\)[^]*Section 2: no component missing[^]*Section 3: no section template/);
    expect(mutations).toHaveLength(0);
    expect(applyOperations).not.toHaveBeenCalled();
  });

  it("refuses an email the person does not have", async () => {
    const { caller } = createCaller();
    await expect(
      createBrandDraft({ caller, origin: "https://flock.test", brandKitId: "kit1", emailId: "nope", emailName: undefined, draftName: "X", sections: [{ componentId: "comp1", fills: FILLS }] }),
    ).rejects.toThrow(/No email with id nope/);
  });
});

describe("createBrandDraft with a brand web font", () => {
  const FALLBACK = "Helvetica, Arial, sans-serif";
  const SET_IN_FALLBACK = importHtmlEmail({
    html: `<html><body><table width="600" style="background-color:#f4efe6"><tr><td>
      <h2 style="font-family:helvetica,arial,sans-serif">Meet Sizzle</h2>
      <p style="font-family:'Courier New', Courier, monospace">Hot oil, slow fried</p>
      <a href="https://x.test" style="font-family:${FALLBACK};background-color:#1f3d2b;color:#ffffff;padding:12px 24px;display:inline-block">Shop Sizzle</a>
    </td></tr></table></body></html>`,
  }).document;
  const COMPONENT = liftComponent({ doc: SET_IN_FALLBACK, sectionIds: SET_IN_FALLBACK.root?.type === "root" ? [...SET_IN_FALLBACK.root.childrenIds] : [] });
  const KIT = {
    kitId: "kit1",
    name: "Graza",
    fonts: { heading: FALLBACK, body: FALLBACK },
    webFonts: [{ family: "Poppins", url: "https://fonts.googleapis.com/css2?family=Poppins:wght@600&display=swap", roles: ["heading", "body"] }],
    variations: [],
  };

  it("moves runs and buttons set in the kit's fallback stack onto the web stack and loads the font, leaving a deliberate font alone", async () => {
    applyOperations.mockClear();
    const { caller } = createCaller({ kit: KIT, blocks: COMPONENT });
    const componentSlots = describeSlots(COMPONENT);
    await createBrandDraft({
      caller,
      origin: "https://flock.test",
      brandKitId: "kit1",
      emailId: "canvas1",
      emailName: undefined,
      draftName: "New: Drizzle",
      sections: [{ componentId: "comp1", fills: Object.fromEntries(componentSlots.map((slot) => [slot.slotId, { keep: true as const }])) }],
    });
    const ops = applyOperations.mock.calls[0]![0].ops;
    const doc = applyOps(createEmptyDocument(), ops);
    const fontsInRuns = Object.values(doc).flatMap((block) =>
      block.type === "text" ? JSON.stringify(block.properties.text).match(/"fontFamily":"[^"]*"/g) ?? [] : [],
    );
    expect(fontsInRuns).toEqual([`"fontFamily":"Poppins, ${FALLBACK}"`, `"fontFamily":"'Courier New', Courier, monospace"`]);
    const button = Object.values(doc).find((block) => block.type === "button");
    expect(button?.type === "button" ? button.properties.fontFamily : null).toBe(`Poppins, ${FALLBACK}`);
    const root = doc.root;
    expect(root?.type === "root" ? root.properties.webFonts : null).toEqual([{ family: "Poppins", url: KIT.webFonts[0]!.url }]);
  });
});

