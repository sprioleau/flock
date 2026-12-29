import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { McpCaller } from "./caller";

vi.mock("server-only", () => ({}));
vi.mock("@convex/_generated/api", () => {
  const ref = (name: string) => ({ name });
  return {
    api: {
      canvases: { listMyCanvases: ref("canvases:listMyCanvases"), deleteCanvas: ref("canvases:deleteCanvas") },
      documents: {
        createDocument: ref("documents:createDocument"),
        createImportedDocument: ref("documents:createImportedDocument"),
        renameDocument: ref("documents:renameDocument"),
        deleteDocument: ref("documents:deleteDocument"),
      },
      files: { generateUploadUrl: ref("files:generateUploadUrl"), getFileUrl: ref("files:getFileUrl") },
      brandKits: { listBrandKits: ref("brandKits:listBrandKits"), bindKitToCanvas: ref("brandKits:bindKitToCanvas") },
    },
  };
});
vi.mock("./tools", () => ({
  buildEditorUrl: ({ origin, documentId }: { origin: string; documentId: string }) => `${origin}/studio?doc=${documentId}`,
  loadOwnedDraft: vi.fn(async () => ({ doc: {} })),
  previewDoc: vi.fn(async () => ({ base64: "AAAA", mimeType: "image/png", isTruncated: false })),
}));
const fetchOverride = vi.hoisted(() => ({ html: null as string | null }));
vi.mock("@/lib/brand-kit-extraction/fetch-page", async () => {
  const actual = await vi.importActual<typeof import("@/lib/brand-kit-extraction/fetch-page")>("@/lib/brand-kit-extraction/fetch-page");
  return {
    ...actual,
    fetchPage: vi.fn(async (url: string) =>
      fetchOverride.html === null
        ? actual.fetchPage(url)
        : { isOk: true, html: fetchOverride.html, finalUrl: url },
    ),
  };
});

const remoteImage = vi.hoisted(() => ({ bytes: null as Uint8Array | null }));
vi.mock("@/lib/remote-image-fetch", () => ({
  fetchRemoteImage: vi.fn(async () => (remoteImage.bytes === null ? { isOk: false, message: "That link isn't an image." } : { isOk: true, bytes: remoteImage.bytes })),
}));

const { registerImportTools } = await import("./tools-import");

const EMAIL_HTML = `<html><body><table width="600"><tr><td><h1>Spring sale</h1><p>Save 20% this week.</p></td></tr></table><script>alert(1)</script></body></html>`;

interface ToolResult {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
  structuredContent: { error: { code: string }; documentId?: string; isReplay?: boolean; [key: string]: unknown };
}

function setup() {
  const calls: Array<{ name: string; args: Record<string, unknown> & { doc?: object } }> = [];
  let importCount = 0;
  const convex = {
    query: vi.fn(async (ref: { name: string }) => {
      if (ref.name.endsWith("listMyCanvases")) return [{ canvasId: "c_mine", title: "Mine", updatedAtMs: 1 }];
      if (ref.name.endsWith("listBrandKits")) return [];
      if (ref.name.endsWith("getFileUrl")) return "https://cdn.test/cut.jpg";
      throw new Error(`unexpected query ${ref.name}`);
    }),
    mutation: vi.fn(async (ref: { name: string }, args: Record<string, unknown>) => {
      const name = ref.name.split(":").at(-1) ?? ref.name;
      if (name === "generateUploadUrl") return "https://upload.test/";
      calls.push({ name, args });
      if (name === "createDocument") return { canvasId: "c_new", documentId: "d_seed" };
      if (name === "createImportedDocument") {
        importCount += 1;
        return { documentId: `d_import_${importCount}` };
      }
      return name === "renameDocument" ? true : { isOk: true };
    }),
  };
  const handlers = new Map<string, (args: unknown, ctx: unknown) => Promise<ToolResult>>();
  registerImportTools({
    server: { registerTool: (...args: unknown[]) => handlers.set(args[0] as string, args[2] as never) } as never,
    caller: { convex, userId: `user_${Math.random()}`, sessionId: "s" } as unknown as McpCaller,
    origin: "https://x.test",
  });
  const call = (args: Record<string, unknown>) => handlers.get("import_email")!(args, { mcpReq: { _meta: {}, notify: vi.fn() } });
  return { call, calls };
}

beforeEach(() => {
  fetchOverride.html = null;
});

describe("import_email from html", () => {
  it("saves a new email through createImportedDocument, drops the seed draft and reports what was removed", async () => {
    const { call, calls } = setup();
    const result = await call({ html: EMAIL_HTML, emailName: "Spring sale", draftName: "Original" });
    expect(result.isError).toBeUndefined();
    const imported = calls.find((entry) => entry.name === "createImportedDocument");
    expect(imported?.args).toMatchObject({ canvasId: "c_new", sourceDocumentId: "d_seed", unsupportedFeatures: ["script"] });
    expect(Object.keys(imported?.args.doc ?? {})).toContain("root");
    expect(calls.map((entry) => entry.name)).toEqual(["createDocument", "createImportedDocument", "renameDocument", "deleteDocument"]);
    expect(result.structuredContent).toMatchObject({
      emailId: "c_new",
      documentId: "d_import_1",
      name: "Original",
      editorUrl: "https://x.test/studio?doc=d_import_1",
    });
    expect(result.content[0]?.text).toContain("<script> was removed");
    expect(result.content.some((block) => block.type === "image")).toBe(true);
  });

  it("adds to an existing email without creating a canvas", async () => {
    const { call, calls } = setup();
    const result = await call({ html: EMAIL_HTML, emailId: "c_mine" });
    expect(result.isError).toBeUndefined();
    expect(calls.map((entry) => entry.name)).toEqual(["createImportedDocument"]);
    expect(calls[0]?.args).toMatchObject({ canvasId: "c_mine" });
    expect(calls[0]?.args.sourceDocumentId).toBeUndefined();
  });
});

describe("import_email ownership and input", () => {
  it("treats someone else's emailId as not found and writes nothing", async () => {
    const { call, calls } = setup();
    const result = await call({ html: EMAIL_HTML, emailId: "c_theirs" });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.error.code).toBe("NOT_FOUND");
    expect(calls).toEqual([]);
  });

  it("requires exactly one of html or url", async () => {
    const { call, calls } = setup();
    const neither = await call({});
    const both = await call({ html: EMAIL_HTML, url: "https://example.com/e" });
    expect(neither.structuredContent.error.code).toBe("INVALID_INPUT");
    expect(both.structuredContent.error.code).toBe("INVALID_INPUT");
    expect(calls).toEqual([]);
  });

  it("refuses html over the importer's 512 KB limit", async () => {
    const { call, calls } = setup();
    const result = await call({ html: `<p>${"a".repeat(600_000)}</p>` });
    expect(result.structuredContent.error.code).toBe("INVALID_INPUT");
    expect(result.content[0]?.text).toContain("512 KB");
    expect(calls).toEqual([]);
  });
});

describe("import_email from url", () => {
  it("refuses private and non-https addresses before fetching", async () => {
    const { call, calls } = setup();
    for (const url of ["https://localhost/email", "https://169.254.169.254/latest", "https://10.0.0.5/e", "http://example.com/e"]) {
      const result = await call({ url });
      expect(result.isError, url).toBe(true);
      expect(result.structuredContent.error.code, url).toBe("INVALID_INPUT");
    }
    expect(calls).toEqual([]);
  });

  it("refuses a fetched page larger than 512 KB", async () => {
    fetchOverride.html = `<p>${"a".repeat(600_000)}</p>`;
    const { call, calls } = setup();
    const result = await call({ url: "https://example.com/e" });
    expect(result.structuredContent.error.code).toBe("INVALID_INPUT");
    expect(calls).toEqual([]);
  });

  it("imports a fetched page", async () => {
    fetchOverride.html = EMAIL_HTML;
    const { call, calls } = setup();
    const result = await call({ url: "https://example.com/e", emailId: "c_mine" });
    expect(result.isError).toBeUndefined();
    expect(calls.map((entry) => entry.name)).toEqual(["createImportedDocument"]);
  });
});

describe("import_email idempotency", () => {
  it("creates one draft when the same idempotencyKey is replayed", async () => {
    const { call, calls } = setup();
    const key = `import-${Math.random()}`;
    const first = await call({ html: EMAIL_HTML, emailId: "c_mine", idempotencyKey: key });
    const second = await call({ html: EMAIL_HTML, emailId: "c_mine", idempotencyKey: key });
    expect(calls.filter((entry) => entry.name === "createImportedDocument")).toHaveLength(1);
    expect(second.structuredContent.documentId).toBe(first.structuredContent.documentId);
    expect(second.structuredContent.isReplay).toBe(true);
  });
});

describe("import_email from a picture", () => {
  it("imports the bands as pictures when no model can read them, and says why", async () => {
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ storageId: "st_1" })));
    remoteImage.bytes = new Uint8Array(await sharp({ create: { width: 600, height: 400, channels: 3, background: "#71b563" } }).png().toBuffer());
    const { call, calls } = setup();
    const result = await call({ imageUrl: "https://example.com/email.png", emailName: "From a picture" });
    expect(result.isError).toBeUndefined();
    expect(calls.find((entry) => entry.name === "createImportedDocument")?.args).toMatchObject({ warnings: [{ code: "picture-unread" }] });
    expect(result.content[0]?.text).toContain("Compare the draft with the picture");
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("refuses a link that isn't an image, and more than one source", async () => {
    remoteImage.bytes = null;
    const { call, calls } = setup();
    expect((await call({ imageUrl: "https://example.com/email.png" })).structuredContent.error.code).toBe("INVALID_INPUT");
    expect((await call({ imageUrl: "https://example.com/email.png", html: EMAIL_HTML })).structuredContent.error.code).toBe("INVALID_INPUT");
    expect(calls).toEqual([]);
  });
});
