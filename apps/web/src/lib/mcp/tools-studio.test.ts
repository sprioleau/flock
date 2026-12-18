import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { filterAssets, listImagesOutputSchema, registerStudioTools } from "./tools-studio";

function row(id: string, fields: Record<string, unknown> = {}) {
  return { _id: id, kind: "uploaded", name: id, url: `https://x/${id}`, createdAtMs: 1, ...fields } as never;
}

describe("filterAssets", () => {
  const rows = [
    row("a", { kind: "uploaded", name: "Beach photo" }),
    row("b", { kind: "generated", prompt: "sunny beach at dawn" }),
    row("c", { kind: "logo", alt: "Acme mark" }),
  ];
  it("searches name, alt and prompt and honors kind and limit", () => {
    expect(filterAssets(rows, { kind: null, search: "beach", limit: 10 }).map((r) => r._id)).toEqual(["a", "b"]);
    expect(filterAssets(rows, { kind: null, search: "acme", limit: 10 }).map((r) => r._id)).toEqual(["c"]);
    expect(filterAssets(rows, { kind: "generated", search: null, limit: 10 }).map((r) => r._id)).toEqual(["b"]);
    expect(filterAssets(rows, { kind: null, search: null, limit: 1 })).toHaveLength(1);
  });
});

const fakeCtx = { mcpReq: { _meta: {}, notify: vi.fn() } };

interface ToolResult {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
  structuredContent: Record<string, unknown> & { summary: string; isDeleted: boolean };
}

function setup(remove: unknown, rows = [row("mine")]) {
  const tools = new Map<string, (args: unknown, ctx: unknown) => Promise<ToolResult>>();
  const mutation = vi.fn(async (_ref: unknown, args: { name?: string }) => (args.name === undefined ? remove : null));
  const query = vi.fn(async () => rows);
  registerStudioTools({
    server: { registerTool: (...args: unknown[]) => tools.set(args[0] as string, args[2] as never) } as never,
    caller: { convex: { query, mutation }, sessionId: "s", userId: "user_a" } as never,
    origin: "http://x",
  });
  return { tools, mutation };
}

async function startDelete(tools: ReturnType<typeof setup>["tools"], imageId: string) {
  const preview = await tools.get("delete_image")!({ imageId }, {});
  return preview.structuredContent.confirmationId as string;
}

describe("delete_image", () => {
  it("previews with the image name and deletes nothing without a confirmationId", async () => {
    const { tools, mutation } = setup({ isOk: true }, [row("mine", { name: "Beach photo" })]);
    const result = await tools.get("delete_image")!({ imageId: "mine" }, {});
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({ status: "confirmation_required" });
    expect(result.content[0]?.text).toContain("Beach photo");
    expect(mutation).not.toHaveBeenCalled();
  });
  it("deletes once with the id and refuses the id a second time", async () => {
    const { tools, mutation } = setup({ isOk: true });
    const confirmationId = await startDelete(tools, "mine");
    const done = await tools.get("delete_image")!({ imageId: "mine", confirmationId }, {});
    expect(done.structuredContent.isDeleted).toBe(true);
    const again = await tools.get("delete_image")!({ imageId: "mine", confirmationId }, {});
    expect(again.structuredContent).toMatchObject({ error: { code: "CONFIRMATION_EXPIRED" } });
    expect(mutation).toHaveBeenCalledTimes(1);
  });
  it("treats an id outside the caller's library as not found and issues no confirmation", async () => {
    const { tools, mutation } = setup({ isOk: true });
    const result = await tools.get("delete_image")!({ imageId: "theirs" }, {});
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(mutation).not.toHaveBeenCalled();
  });
  it("reports the drafts that block a delete", async () => {
    const { tools } = setup({ isOk: false, reason: "in_use", draftNames: ["Spring sale"], otherDraftCount: 1 });
    const confirmationId = await startDelete(tools, "mine");
    const result = await tools.get("delete_image")!({ imageId: "mine", confirmationId }, {});
    expect(result.structuredContent.isDeleted).toBe(false);
    expect(result.structuredContent.summary).toContain("Spring sale");
  });
});

describe("list_images paging", () => {
  it("pages with the cursor, ends with null and satisfies its outputSchema", async () => {
    const { tools } = setup(null, [row("a"), row("b"), row("c")]);
    const first = await tools.get("list_images")!({ limit: 2 }, fakeCtx);
    expect(listImagesOutputSchema.safeParse(first.structuredContent).success).toBe(true);
    const second = await tools.get("list_images")!({ limit: 2, cursor: first.structuredContent.nextCursor }, fakeCtx);
    const ids = [first, second].flatMap((page) => (page.structuredContent.images as Array<{ id: string }>).map((image) => image.id));
    expect(ids).toEqual(["a", "b", "c"]);
    expect(second.structuredContent.nextCursor).toBeNull();
  });
  it("refuses a tampered cursor", async () => {
    const { tools } = setup(null, [row("a")]);
    const result = await tools.get("list_images")!({ cursor: "cur_nope" }, fakeCtx);
    expect(result.structuredContent).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });
});

describe("rename_image", () => {
  it("refuses someone else's image", async () => {
    const { tools, mutation } = setup(null);
    const result = await tools.get("rename_image")!({ imageId: "theirs", name: "x" }, {});
    expect(result.isError).toBe(true);
    expect(mutation).not.toHaveBeenCalled();
  });
});

describe("list_images by what an image shows and its colors", () => {
  const rows = [
    row("blue", { name: "Pool", description: "blue pool at noon", palette: [{ hex: "#1e66d0", share: 0.8 }] }),
    row("unanalysed", { name: "Bottle upload" }),
    row("yellow", { name: "Bottles", description: "green squeeze bottles on a yellow counter", palette: [{ hex: "#ffd60a", share: 0.6 }, { hex: "#1f3d2b", share: 0.3 }] }),
    row("gif", { name: "Pour", description: "olive oil pouring", isAnimated: true, palette: [{ hex: "#d4e157", share: 0.5 }] }),
  ];

  it("ranks by how well an image goes with a color and says how well", async () => {
    const { tools } = setup(null, rows);
    const result = await tools.get("list_images")!({ color: "#FFD000" }, fakeCtx);
    expect(listImagesOutputSchema.safeParse(result.structuredContent).success).toBe(true);
    const images = result.structuredContent.images as Array<{ id: string; colorMatch?: number }>;
    expect(images[0]).toMatchObject({ id: "yellow" });
    expect(images[0]!.colorMatch).toBeGreaterThan(0.5);
    expect(images.at(-1)!.id).toBe("unanalysed");
    expect(result.content[0]!.text).toContain("shows: green squeeze bottles on a yellow counter");
    expect(result.content[0]!.text).toContain("colors: #ffd60a 60%, #1f3d2b 30%");
  });

  it("searches what the image shows, every word, and filters animated images", async () => {
    const { tools } = setup(null, rows);
    const bySubject = await tools.get("list_images")!({ search: "squeeze yellow" }, fakeCtx);
    expect((bySubject.structuredContent.images as Array<{ id: string }>).map((image) => image.id)).toEqual(["yellow"]);
    const animated = await tools.get("list_images")!({ isAnimated: true }, fakeCtx);
    expect((animated.structuredContent.images as Array<{ id: string }>).map((image) => image.id)).toEqual(["gif"]);
    expect(animated.content[0]!.text).toContain("animated");
  });
});
