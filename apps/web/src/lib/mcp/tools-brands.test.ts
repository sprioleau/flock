import { getFunctionName } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import type { McpCaller } from "./caller";

vi.mock("./tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tools")>()),
  previewDraft: vi.fn(async ({ documentId }: { documentId: string }) => ({
    documentId,
    name: "Draft",
    editorUrl: `http://x/studio?doc=${documentId}`,
    screenshot: { base64: "AA==", mimeType: "image/png", isTruncated: false },
  })),
}));

import { applyTheme, listBrands, listThemes, resolveEmail, useBrand } from "./tools-brands";

const MIDNIGHT = { contentBackgroundColor: "#000000" };
const SAND = { contentBackgroundColor: "#f5e6c8" };

function rootDoc(globals: Record<string, unknown>) {
  return { root: { id: "root", type: "root", parentId: null, childrenIds: [], properties: { globals } } };
}

/*
  A fake Convex keyed by function name. Records every mutation so a test can
  assert what the tool actually wrote.
*/
function createFakeCaller({
  documents = { doc1: rootDoc(SAND), doc2: rootDoc(MIDNIGHT) } as Record<string, unknown>,
}: { documents?: Record<string, unknown> } = {}) {
  const mutations: Array<{ name: string; args: Record<string, unknown> }> = [];
  const kit = {
    kitId: "kitA",
    name: "Acme",
    fonts: { heading: "Inter", body: "Inter" },
    variations: [
      { id: "sand", name: "Sand", globals: SAND },
      { id: "midnight", name: "Midnight", globals: MIDNIGHT },
      { id: "gone", name: "Gone", globals: {}, deletedAtMs: 1 },
    ],
  };
  const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {
    "canvases:listMyCanvases": () => [{ canvasId: "canvasMine", title: "My email" }],
    "brandKits:listBrandKits": () => [
      { kitId: "kitA", name: "Acme", isStarterKit: false, isActive: true, sourceUrl: "https://acme.test" },
      { kitId: "kitB", name: "Other", isStarterKit: false, isActive: false },
    ],
    "brandKits:getActiveBrandKit": () => kit,
    "brandKits:getBrandKitById": (args) =>
      args.kitId === "kitA"
        ? kit
        : { ...kit, kitId: "kitB", name: "Other", variations: [{ id: "forest", name: "Forest", globals: {} }] },
    "brandKits:getBrandKitForCanvas": () => ({ kitId: "kitA", source: "binding", kit }),
    "documents:listDocumentsByCanvas": () => [
      { _id: "doc1", name: "Draft 1" },
      { _id: "doc2", name: "Draft 2" },
    ],
    "documents:getDocument": (args) => ({
      documentId: args.documentId,
      canvasId: "canvasMine",
      name: args.documentId === "doc1" ? "Draft 1" : "Draft 2",
      doc: documents[args.documentId as string],
    }),
    "documents:getDocumentByKey": (args) => ({
      documentId: args.documentKey,
      canvasId: args.documentKey === "foreignDoc" ? "canvasTheirs" : "canvasMine",
      name: "Draft 1",
      doc: documents[args.documentKey as string] ?? rootDoc(SAND),
    }),
    "brandKits:applyBrandToDocuments": (args) => ({
      results: (args.documentIds as string[]).map((documentId) => ({ documentId, outcome: "updated" })),
    }),
    "documents:applyOperations": () => ({ isOk: true }),
  };
  const convex = {
    query: async (ref: never, args: Record<string, unknown>) => handlers[getFunctionName(ref)]?.(args),
    mutation: async (ref: never, args: Record<string, unknown>) => {
      const name = getFunctionName(ref);
      mutations.push({ name, args });
      return handlers[name]?.(args) ?? null;
    },
  };
  const caller = { convex, userId: "user", sessionId: "user", email: null, name: null, isAnonymous: false };
  return { caller: caller as unknown as McpCaller, mutations };
}

describe("ownership", () => {
  it("treats an email that is not the caller's as not found", async () => {
    const { caller } = createFakeCaller();
    await expect(resolveEmail({ caller, emailId: "canvasTheirs", documentId: undefined })).rejects.toThrow(
      "No email with id canvasTheirs.",
    );
  });

  it("treats a draft on someone else's email as not found", async () => {
    const { caller } = createFakeCaller();
    await expect(resolveEmail({ caller, emailId: undefined, documentId: "foreignDoc" })).rejects.toThrow(
      "No draft with id foreignDoc.",
    );
  });
});

describe("use_brand", () => {
  it("refuses a brand kit that is not in the caller's list and writes nothing", async () => {
    const { caller, mutations } = createFakeCaller();
    await expect(
      useBrand({ caller, origin: "http://x", emailId: "canvasMine", documentId: undefined, brandKitId: "kitForeign", shouldRestyle: true }),
    ).rejects.toThrow("No brand kit with id kitForeign");
    expect(mutations).toEqual([]);
  });

  it("binds the canvas then restyles every draft the way the editor does", async () => {
    const { caller, mutations } = createFakeCaller();
    const outcome = await useBrand({
      caller, origin: "http://x", emailId: "canvasMine", documentId: undefined, brandKitId: "kitB", shouldRestyle: true,
    });
    expect(mutations.map((m) => m.name)).toEqual(["brandKits:bindKitToCanvas", "brandKits:applyBrandToDocuments"]);
    expect(mutations[0]?.args).toMatchObject({ canvasId: "canvasMine", kitId: "kitB" });
    expect(mutations[1]?.args).toMatchObject({ canvasId: "canvasMine", documentIds: ["doc1", "doc2"] });
    expect(outcome.restyledDrafts).toEqual(["Draft 1", "Draft 2"]);
  });

  it("only binds when shouldRestyle is false", async () => {
    const { caller, mutations } = createFakeCaller();
    await useBrand({
      caller, origin: "http://x", emailId: "canvasMine", documentId: undefined, brandKitId: "kitB", shouldRestyle: false,
    });
    expect(mutations.map((m) => m.name)).toEqual(["brandKits:bindKitToCanvas"]);
  });
});

describe("list_brands", () => {
  it("shows the themes of every kit, including one that is neither active nor on an email, without writing", async () => {
    const { caller, mutations } = createFakeCaller();
    const brands = await listBrands({ caller });
    expect(brands.find((brand) => brand.brandKitId === "kitA")?.themes).toEqual([
      { id: "sand", name: "Sand" },
      { id: "midnight", name: "Midnight" },
    ]);
    expect(brands.find((brand) => brand.brandKitId === "kitB")?.themes).toEqual([{ id: "forest", name: "Forest" }]);
    expect(mutations).toEqual([]);
  });
});

describe("apply_theme", () => {
  it("skips a draft already wearing the theme and applies to the rest, recording the pointer", async () => {
    const { caller, mutations } = createFakeCaller();
    const outcome = await applyTheme({
      caller, origin: "http://x", emailId: "canvasMine", documentId: undefined, theme: "sand",
    });
    expect(outcome.alreadyThemedDrafts).toEqual(["Draft 1"]);
    expect(outcome.appliedDrafts).toEqual(["Draft 2"]);
    const ops = mutations.filter((m) => m.name === "documents:applyOperations");
    expect(ops).toHaveLength(1);
    expect(ops[0]?.args).toMatchObject({ documentId: "doc2", ops: [{ name: "applyTheme", globals: SAND }] });
    expect(mutations.filter((m) => m.name === "brandKits:recordDocumentBrandPointer")).toHaveLength(2);
  });

  it("matches a theme by name and limits a documentId to that one draft", async () => {
    const { caller, mutations } = createFakeCaller();
    const outcome = await applyTheme({
      caller, origin: "http://x", emailId: undefined, documentId: "doc2", theme: "SAND",
    });
    expect(outcome.themeId).toBe("sand");
    expect(mutations.filter((m) => m.name === "documents:applyOperations")).toHaveLength(1);
  });

  it("refuses a soft-deleted or unknown theme and lists the real ones", async () => {
    const { caller, mutations } = createFakeCaller();
    await expect(
      applyTheme({ caller, origin: "http://x", emailId: "canvasMine", documentId: undefined, theme: "gone" }),
    ).rejects.toThrow("Sand (sand), Midnight (midnight)");
    expect(mutations).toEqual([]);
  });
});

describe("list_themes", () => {
  it("names the theme each draft wears", async () => {
    const { caller } = createFakeCaller();
    const result = await listThemes({ caller, emailId: "canvasMine", documentId: undefined });
    expect(result.drafts.map((draft) => draft.currentThemeName)).toEqual(["Sand", "Midnight"]);
  });
});

describe("summarizeBrandKit", () => {
  it("names the brand web font and the backup clients without web fonts show", async () => {
    const { summarizeBrandKit } = await import("./tools");
    const summary = summarizeBrandKit({
      name: "Acme",
      fonts: { heading: "Helvetica, Arial, sans-serif", body: "Helvetica, Arial, sans-serif" },
      webFonts: [{ family: "Poppins", url: "https://fonts.googleapis.com/css2?family=Poppins", roles: ["heading"] }],
      variations: [],
    });
    expect(summary).toContain("Web fonts: Poppins for headings (Apple Mail shows it; Gmail and Outlook show the email-safe font)");
  });

  it("says nothing about web fonts for a kit without them", async () => {
    const { summarizeBrandKit } = await import("./tools");
    expect(summarizeBrandKit({ name: "Acme", fonts: { heading: "Arial", body: "Arial" }, variations: [] })).not.toContain("Web fonts");
  });
});
