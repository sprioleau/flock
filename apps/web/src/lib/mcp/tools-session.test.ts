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
        updateBrandKitNotes: ref("brandKits:updateBrandKitNotes"),
      },
    },
  };
});
const loadOwnedDraft = vi.fn();
vi.mock("./tools", () => ({
  loadOwnedDraft: (...args: unknown[]) => loadOwnedDraft(...args),
  buildEditorUrl: ({ origin, documentId }: { origin: string; documentId: string }) => `${origin}/studio?doc=${documentId}`,
}));
const buildPreviewUrl = vi.fn(
  ({ origin, documentId }: { origin: string; documentId: string }): string | null => `${origin}/p/token-for-${documentId}`,
);
vi.mock("./preview-link", () => ({ buildPreviewUrl: (input: never) => buildPreviewUrl(input) }));

const { describeLiveView, readBrandNotes, registerSessionTools, resolveLiveView, saveBrandNotes } = await import("./tools-session");

const ORIGIN = "https://flock.test";

const CANVASES = [
  { canvasId: "c_old", title: "Old email", updatedAtMs: 1000 },
  { canvasId: "c_new", title: "New email", updatedAtMs: 9000 },
  { canvasId: "c_mid", title: "Mid email", updatedAtMs: 5000 },
];

const DRAFTS: Record<string, Array<{ _id: string; name: string }>> = {
  c_old: [{ _id: "d_old", name: "Draft old" }],
  c_new: [
    { _id: "d_new_1", name: "Bold" },
    { _id: "d_new_2", name: "Quiet" },
  ],
  c_mid: [],
};

function createCaller({ kits = {} as Record<string, { name: string; notes?: string }> } = {}) {
  const stored = { ...kits };
  const convex = {
    query: vi.fn(async (ref: { name: string }, args: Record<string, string>) => {
      if (ref.name === "canvases:listMyCanvases") return CANVASES;
      if (ref.name === "documents:listDocumentsByCanvas") return DRAFTS[args.canvasId] ?? [];
      if (ref.name === "brandKits:getBrandKitById") {
        const kit = stored[args.kitId];
        return kit === undefined ? null : { kitId: args.kitId, name: kit.name, ...(kit.notes === undefined ? {} : { notes: kit.notes }) };
      }
      throw new Error(`unexpected query ${ref.name}`);
    }),
    mutation: vi.fn(async (ref: { name: string }, args: Record<string, string>) => {
      if (ref.name !== "brandKits:updateBrandKitNotes") throw new Error(`unexpected mutation ${ref.name}`);
      const kit = stored[args.kitId]!;
      if (args.notes.length > 20) throw new ConvexError("Brand notes can be at most 4000 characters and these would be 4001.");
      kit.notes = args.mode === "append" && kit.notes ? `${kit.notes}\n\n${args.notes}` : args.notes;
      return kit.notes;
    }),
  };
  return { caller: { convex, sessionId: "u1", userId: "u1" } as unknown as McpCaller, convex };
}

describe("resolveLiveView", () => {
  it("opens the draft named by documentId, with its preview link", async () => {
    loadOwnedDraft.mockResolvedValueOnce({ documentId: "d_new_2", canvasId: "c_new", name: "Quiet" });
    const { caller } = createCaller();
    const view = await resolveLiveView({ caller, origin: ORIGIN, emailId: undefined, documentId: "d_new_2" });
    expect(view).toMatchObject({
      emailId: "c_new",
      emailName: "New email",
      documentId: "d_new_2",
      editorUrl: `${ORIGIN}/studio?doc=d_new_2`,
      previewUrl: `${ORIGIN}/p/token-for-d_new_2`,
    });
  });

  it("opens an email's first draft by emailId", async () => {
    const { caller } = createCaller();
    const view = await resolveLiveView({ caller, origin: ORIGIN, emailId: "c_new", documentId: undefined });
    expect(view.documentId).toBe("d_new_1");
    expect(view.draftName).toBe("Bold");
  });

  it("with neither id opens the most recently updated email", async () => {
    const { caller } = createCaller();
    const view = await resolveLiveView({ caller, origin: ORIGIN, emailId: undefined, documentId: undefined });
    expect(view.emailId).toBe("c_new");
    expect(view.documentId).toBe("d_new_1");
  });

  it("refuses an email id that is not the caller's", async () => {
    const { caller } = createCaller();
    await expect(resolveLiveView({ caller, origin: ORIGIN, emailId: "c_stranger", documentId: undefined })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("refuses a draft id the ownership check rejects", async () => {
    loadOwnedDraft.mockRejectedValueOnce(Object.assign(new Error("No draft with id d_x."), { code: "NOT_FOUND" }));
    const { caller } = createCaller();
    await expect(resolveLiveView({ caller, origin: ORIGIN, emailId: undefined, documentId: "d_x" })).rejects.toThrow("No draft with id d_x.");
  });

  it("refuses a draft that belongs to a different email than the one named", async () => {
    loadOwnedDraft.mockResolvedValueOnce({ documentId: "d_old", canvasId: "c_old", name: "Draft old" });
    const { caller } = createCaller();
    await expect(resolveLiveView({ caller, origin: ORIGIN, emailId: "c_new", documentId: "d_old" })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("explains an email with no drafts instead of returning a dead link", async () => {
    const { caller } = createCaller();
    await expect(resolveLiveView({ caller, origin: ORIGIN, emailId: "c_mid", documentId: undefined })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("describeLiveView", () => {
  const view = {
    emailId: "c",
    emailName: "Spring",
    documentId: "d",
    draftName: "Bold",
    editorUrl: `${ORIGIN}/studio?doc=d`,
    previewUrl: `${ORIGIN}/p/t`,
  };

  it("tells the agent to open the editor beside the chat and how to open it on each OS", () => {
    const text = describeLiveView(view);
    expect(text).toContain(view.editorUrl);
    expect(text).toContain("beside this chat");
    expect(text).toContain("built-in browser");
    expect(text).toMatch(/open <url>.*xdg-open <url>.*start <url>/);
    expect(text).toContain(view.previewUrl);
  });

  it("leaves out the preview line when there is no signing secret", () => {
    expect(describeLiveView({ ...view, previewUrl: null })).not.toContain("Read-only preview");
  });
});

describe("brand notes", () => {
  it("reads notes for an owned kit and treats anyone else's as not found", async () => {
    const { caller } = createCaller({ kits: { kit1: { name: "Acme", notes: "No exclamation marks." } } });
    expect(await readBrandNotes(caller, "kit1")).toEqual({ brandKitId: "kit1", brandName: "Acme", notes: "No exclamation marks." });
    await expect(readBrandNotes(caller, "kit_other")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("does not write when the kit is not the caller's", async () => {
    const { caller, convex } = createCaller();
    await expect(saveBrandNotes({ caller, brandKitId: "kit_other", notes: "x", mode: "replace" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("passes the mode to Convex and hands back the saved text and the previous text", async () => {
    const { caller, convex } = createCaller({ kits: { kit1: { name: "Acme", notes: "Rule A" } } });
    const result = await saveBrandNotes({ caller, brandKitId: "kit1", notes: "Rule B", mode: "append" });
    expect(result).toMatchObject({ notes: "Rule A\n\nRule B", previousNotes: "Rule A" });
    expect(convex.mutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ mode: "append", notes: "Rule B" }));
  });

  it("turns the over-cap error into a clear INVALID_INPUT with a next step", async () => {
    const { caller } = createCaller({ kits: { kit1: { name: "Acme" } } });
    await expect(
      saveBrandNotes({ caller, brandKitId: "kit1", notes: "x".repeat(30), mode: "replace" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", message: expect.stringContaining("4000") });
  });
});

describe("registration", () => {
  it("registers the three tools with honest annotations", () => {
    const tools = new Map<string, { annotations: Record<string, boolean> }>();
    const server = { registerTool: (name: string, config: { annotations: Record<string, boolean> }) => tools.set(name, config) };
    registerSessionTools({ server, caller: createCaller().caller, origin: ORIGIN } as never);
    expect(tools.get("open_live_view")!.annotations.readOnlyHint).toBe(true);
    expect(tools.get("get_brand_notes")!.annotations.readOnlyHint).toBe(true);
    expect(tools.get("save_brand_notes")!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });
});
